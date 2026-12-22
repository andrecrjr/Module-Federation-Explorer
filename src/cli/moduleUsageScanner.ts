import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import type { Remote, ModuleFederationConfig } from '../federation/types';
import {
  exposedModuleName,
  extractModuleReferences,
  matchRemoteName,
  remoteImportNames
} from '../federation/remoteModuleUsage';
import type { ModuleReference, ModuleReferenceKind } from '../federation/remoteModuleUsage';

export interface ApplicationReference {
  name: string;
  configPath: string;
}

/** Why a reference may not be a remote module. */
export type UnconfirmedReason = 'undeclared-remote' | 'module-not-exposed' | 'same-name-package';

/** One place in application source that loads a module from a remote. */
export interface ModuleUsage {
  /** Omitted for source outside every application, such as a shared library in a monorepo. */
  consumer?: ApplicationReference;
  /** Remote name declared in the federation config. */
  remote: string;
  /** Exposed module, such as `./Button`; `.` means the remote itself. */
  module: string;
  /** Scanned application that provides the remote. */
  provider?: ApplicationReference;
  filePath: string;
  line: number;
  kind: ModuleReferenceKind;
  typeOnly?: boolean;
  unconfirmed?: UnconfirmedReason;
}

export interface ModuleUsageDiagnostic {
  code: 'DYNAMIC_REMOTE_MODULE' | 'SOURCE_UNREADABLE';
  message: string;
  path: string;
}

interface SourceScope {
  directory: string;
  configs: ModuleFederationConfig[];
  isApplication: boolean;
  packages: Set<string>;
}

const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx|vue|svelte)$/;
const IGNORED_FILE = /(?:\.d\.[cm]?ts|\.min\.js)$/;
const IGNORED_DIRECTORIES = new Set(['node_modules', 'dist', 'build', 'out', 'coverage']);

/** Finds where applications load remote modules by parsing their source; nothing is executed. */
export async function scanModuleUsages(
  configsByRoot: ReadonlyMap<string, ModuleFederationConfig[]>
): Promise<{ usages: ModuleUsage[]; diagnostics: ModuleUsageDiagnostic[] }> {
  const usages: ModuleUsage[] = [];
  const diagnostics: ModuleUsageDiagnostic[] = [];
  const visited = new Set<string>();
  const allConfigs = [...configsByRoot.values()].flat();
  const applications = await applicationScopes(configsByRoot);

  for (const [root, configs] of configsByRoot) {
    if (!configs.length) continue;
    const shared: SourceScope = { directory: root, configs, isApplication: false, packages: new Set() };
    for (const filePath of await sourceFiles(root)) {
      if (visited.has(filePath)) continue;
      visited.add(filePath);
      const scope = applications.find(({ directory }) => isInside(filePath, directory)) ?? shared;
      await scanFile(filePath, scope, allConfigs, usages, diagnostics);
    }
  }
  return { usages, diagnostics };
}

async function scanFile(
  filePath: string,
  scope: SourceScope,
  allConfigs: readonly ModuleFederationConfig[],
  usages: ModuleUsage[],
  diagnostics: ModuleUsageDiagnostic[]
): Promise<void> {
  const remotes = new Map<string, { remote: Remote; config: ModuleFederationConfig }>();
  for (const config of scope.configs) {
    for (const remote of config.remotes) {
      for (const name of remoteImportNames(remote)) if (!remotes.has(name)) remotes.set(name, { remote, config });
    }
  }

  let references: ModuleReference[];
  try {
    const content = await fs.readFile(filePath, 'utf8');
    if (!mayReferenceRemote(content, remotes.keys())) return;
    references = extractModuleReferences(content, filePath);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    diagnostics.push({
      code: 'SOURCE_UNREADABLE',
      message: `Remote modules used by this file are unknown: ${reason}`,
      path: filePath
    });
    return;
  }

  for (const { kind, line, specifier, dynamic, typeOnly } of references) {
    const declaredName = matchRemoteName(specifier, remotes.keys());
    // Only the federation runtime can load a remote that the config does not declare.
    if (!declaredName && kind !== 'load-remote') continue;
    if (dynamic) {
      diagnostics.push({
        code: 'DYNAMIC_REMOTE_MODULE',
        message: `Line ${line} loads a module${declaredName ? ` of remote '${declaredName}'` : ''} chosen at runtime, so its consumers are incomplete.`,
        path: filePath
      });
      continue;
    }
    const importName = declaredName ?? undeclaredRemoteName(specifier);
    if (!importName) continue;
    const declared = remotes.get(importName);
    const remote = declared?.remote.name ?? importName;
    const module = exposedModuleName(specifier, importName);
    const provider = findProvider(remote, module, filePath, allConfigs);
    const consumer = scope.isApplication ? (declared?.config ?? scope.configs[0]) : undefined;
    const unconfirmed = unconfirmedReason(module, provider, {
      isDeclared: !!declared && scope.isApplication,
      isPackage: scope.packages.has(importName) && kind !== 'load-remote'
    });
    usages.push({
      ...(consumer ? { consumer: applicationReference(consumer) } : {}),
      remote,
      module,
      ...(provider ? { provider: applicationReference(provider) } : {}),
      filePath,
      line,
      kind,
      ...(typeOnly ? { typeOnly } : {}),
      ...(unconfirmed ? { unconfirmed } : {})
    });
  }
}

/** Several applications may share a name, so prefer the one closest to the file, then one that exposes the module. */
function findProvider(
  remote: string,
  module: string,
  filePath: string,
  configs: readonly ModuleFederationConfig[]
): ModuleFederationConfig | undefined {
  const exact = configs.filter(({ name }) => name === remote);
  const candidates = exact.length
    ? exact
    : configs.filter(({ name }) => name && name.toLowerCase() === remote.toLowerCase());
  const score = (config: ModuleFederationConfig): number =>
    sharedFolders(config.configPath, filePath) * 2 + Number(exposesModule(config, module));
  return candidates.reduce<ModuleFederationConfig | undefined>(
    (best, config) => (!best || score(config) > score(best) ? config : best),
    undefined
  );
}

function sharedFolders(first: string, second: string): number {
  const other = second.split(path.sep);
  const difference = first.split(path.sep).findIndex((segment, index) => segment !== other[index]);
  return difference === -1 ? other.length : difference;
}

function exposesModule(config: ModuleFederationConfig, module: string): boolean {
  return config.exposes.some(({ name }) => normalizeExpose(name) === module);
}

function unconfirmedReason(
  module: string,
  provider: ModuleFederationConfig | undefined,
  { isDeclared, isPackage }: { isDeclared: boolean; isPackage: boolean }
): UnconfirmedReason | undefined {
  if (provider && exposesModule(provider, module)) return undefined;
  if (!isDeclared) return 'undeclared-remote';
  if (isPackage) return 'same-name-package';
  return provider?.exposes.length ? 'module-not-exposed' : undefined;
}

/** Exposed names may be written as `./Button` or `Button`. */
export function normalizeExpose(name: string): string {
  return exposedModuleName(`remote/${name}`, 'remote');
}

export function applicationReference({ name, configPath }: ModuleFederationConfig): ApplicationReference {
  return { name, configPath };
}

/** Avoids parsing files that cannot contain a remote reference. */
function mayReferenceRemote(content: string, names: Iterable<string>): boolean {
  if (/\b(?:loadRemote|loadRemoteModule|importRemote)\b/.test(content)) return true;
  for (const name of names) {
    if (['"', "'", '`'].some(quote => content.includes(quote + name))) return true;
  }
  return false;
}

function undeclaredRemoteName(specifier: string): string | undefined {
  return specifier.match(/^(?:@[^/]+\/)?[^/]+/)?.[0];
}

/** Lists application folders, deepest first, so nested applications own their files. */
async function applicationScopes(configs: ReadonlyMap<string, ModuleFederationConfig[]>): Promise<SourceScope[]> {
  const entries = [...configs].flatMap(([root, items]) => items.map(config => ({ root, config })));
  const configDirectories = new Set(entries.map(({ config }) => path.dirname(config.configPath)));
  const scopes = new Map<string, SourceScope>();
  for (const { root, config } of entries) {
    const configDirectory = path.dirname(config.configPath);
    let directory = await projectDirectory(configDirectory, root);
    // A parent project that also holds other applications is a workspace, not this application.
    if ([...configDirectories].some(other => other !== configDirectory && isInside(other, directory))) {
      directory = configDirectory;
    }
    const scope = scopes.get(directory);
    if (scope) scope.configs.push(config);
    else {
      const packages = await packageDependencies(directory);
      scopes.set(directory, { directory, configs: [config], isApplication: true, packages });
    }
  }
  return [...scopes.values()].sort((a, b) => b.directory.length - a.directory.length);
}

/** Configs may live in a subfolder such as `config/`, so look for the project that contains them. */
async function projectDirectory(configDirectory: string, root: string): Promise<string> {
  for (let directory = configDirectory; isInside(directory, root); directory = path.dirname(directory)) {
    const names = await fs.readdir(directory).catch((): string[] => []);
    if (names.includes('package.json') || names.includes('project.json')) return directory;
    if (directory === path.dirname(directory)) break;
  }
  return configDirectory;
}

async function packageDependencies(directory: string): Promise<Set<string>> {
  try {
    const manifest = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8')) as Record<
      string,
      unknown
    >;
    return new Set(
      ['dependencies', 'devDependencies', 'peerDependencies'].flatMap(field => Object.keys(manifest[field] ?? {}))
    );
  } catch {
    // The manifest only refines confidence; a missing or invalid one adds no information.
    return new Set();
  }
}

async function sourceFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    // Unreadable folders are already reported by configuration discovery.
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !IGNORED_DIRECTORIES.has(entry.name)) await visit(entryPath);
      } else if (entry.isFile() && SOURCE_FILE.test(entry.name) && !IGNORED_FILE.test(entry.name)) {
        files.push(entryPath);
      }
    }
  };
  await visit(root);
  return files.sort();
}

function isInside(candidate: string, directory: string): boolean {
  const relative = path.relative(directory, candidate);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
}
