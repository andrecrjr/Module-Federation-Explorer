import * as os from 'node:os';
import * as path from 'node:path';
import type { UnifiedRootConfig } from '../../features/roots/types';
import { migrateLegacyRootConfig, parseRootConfig } from '../../features/roots/rootConfigSchema';
import { JsonRootConfigRepository, type RootConfigRepository } from './rootConfigRepository';

export interface MfxUserConfig {
  schemaVersion: 1;
  workspaces: Record<string, UnifiedRootConfig>;
}

/** Read-only access: the CLI never writes configuration. */
export type MfxConfigReader = Pick<RootConfigRepository, 'exists' | 'read'>;

interface ConfigPathOptions {
  platform: string;
  homeDirectory: string;
  environment: Record<string, string | undefined>;
}

export function resolveMfxConfigPath(
  options: ConfigPathOptions = {
    platform: process.platform,
    homeDirectory: os.homedir(),
    environment: process.env
  }
): string {
  if (options.platform === 'win32') {
    const base = options.environment.APPDATA || path.win32.join(options.homeDirectory, 'AppData', 'Roaming');
    return path.win32.join(base, 'mfx', 'mfx.json');
  }
  if (options.platform === 'darwin') {
    return path.posix.join(options.homeDirectory, 'Library', 'Application Support', 'mfx', 'mfx.json');
  }
  const configured = options.environment.XDG_CONFIG_HOME;
  const base =
    configured && path.posix.isAbsolute(configured) ? configured : path.posix.join(options.homeDirectory, '.config');
  return path.posix.join(base, 'mfx', 'mfx.json');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function workspaceKey(workspaceRoot: string): string {
  return path.normalize(path.resolve(workspaceRoot));
}

export function parseMfxUserConfig(value: unknown): MfxUserConfig {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.workspaces)) {
    throw new Error('Unsupported mfx.json format; expected schemaVersion 1 and a workspaces object.');
  }
  const workspaces: Record<string, UnifiedRootConfig> = {};
  for (const [workspace, rawConfig] of Object.entries(value.workspaces)) {
    const config = parseRootConfig(rawConfig);
    if (!config) throw new Error(`Invalid workspace configuration for ${workspace}.`);
    workspaces[workspaceKey(workspace)] = config;
  }
  return { schemaVersion: 1, workspaces };
}

/** Selects either a workspace entry from mfx.json or an extension-style roots file. */
export function parseWorkspaceConfigFile(value: unknown, workspaceRoot: string): UnifiedRootConfig | null {
  if (isRecord(value) && ('schemaVersion' in value || 'workspaces' in value)) {
    return parseMfxUserConfig(value).workspaces[workspaceKey(workspaceRoot)] || null;
  }
  const current = parseRootConfig(value);
  if (current) return current;
  const migrated = migrateLegacyRootConfig(value);
  if (migrated) return migrated;
  throw new Error('Unsupported workspace configuration format.');
}

export interface WorkspaceSettings {
  config: UnifiedRootConfig;
  /** File the settings were read from. */
  filePath: string;
}

/** Resolves workspace settings from the user's mfx.json, falling back to the live extension settings. */
export class MfxConfigStore {
  constructor(
    private readonly configPath = resolveMfxConfigPath(),
    private readonly repository: MfxConfigReader = new JsonRootConfigRepository()
  ) {}

  async loadWorkspace(workspaceRoot: string): Promise<WorkspaceSettings | null> {
    const key = workspaceKey(workspaceRoot);
    const current = await this.readUserConfig();
    if (Object.prototype.hasOwnProperty.call(current.workspaces, key)) {
      return { config: current.workspaces[key]!, filePath: this.configPath };
    }
    return this.readExtensionWorkspace(workspaceRoot);
  }

  private async readUserConfig(): Promise<MfxUserConfig> {
    if (!(await this.repository.exists(this.configPath))) return { schemaVersion: 1, workspaces: {} };
    return parseMfxUserConfig(await this.repository.read(this.configPath));
  }

  private async readExtensionWorkspace(workspaceRoot: string): Promise<WorkspaceSettings | null> {
    const configDirectory = path.join(workspaceRoot, '.vscode');
    const paths = [
      path.join(configDirectory, 'mf-explorer.json'),
      path.join(configDirectory, 'mf-explorer.roots.json')
    ];
    for (const filePath of paths) {
      if (!(await this.repository.exists(filePath))) continue;
      const value = await this.repository.read(filePath);
      const config = parseRootConfig(value) || migrateLegacyRootConfig(value);
      if (!config) throw new Error(`Unsupported extension configuration format in ${filePath}.`);
      return { config, filePath };
    }
    return null;
  }
}
