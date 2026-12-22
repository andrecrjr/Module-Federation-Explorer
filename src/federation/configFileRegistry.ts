import type { FederationConfigType, ModuleFederationConfig, Remote } from './types';
import { mergeFederationConfig } from './mergeConfigurations';
import {
  createsFederationPlugin,
  isFederationCandidatePath,
  mayDeclareFederation,
  SOURCE_PATTERN
} from './federationSourceFilter';
import { extractFederationConfig } from '../extractors/anyConfig';
import type { ConfigExtractor, ParseDiagnostic } from '../parser/parseConfigFile';
import { extractConfigFromModuleFederationFile } from '../extractors/modernjs';
import { extractConfigFromRSBuild } from '../extractors/rsbuild';
import { extractConfigFromVite } from '../extractors/vite';
import { extractConfigFromWebpack } from '../extractors/webpack';

export type ConfigFileType = FederationConfigType;

export interface ConfigFileDefinition {
  readonly type: ConfigFileType;
  readonly pattern: string;
  readonly extractor: ConfigExtractor<ModuleFederationConfig>;
}

export const CONFIG_FILE_EXTENSIONS = ['js', 'ts', 'mjs', 'mts', 'cjs', 'cts'] as const;

/** Lists file names in full because `{a.js,a.ts}` is the one glob form every discovery adapter supports. */
function filePattern(...baseNames: string[]): string {
  const names = baseNames.flatMap(baseName => CONFIG_FILE_EXTENSIONS.map(extension => `${baseName}.${extension}`));
  return `**/{${names.join(',')}}`;
}

export const CONFIG_FILE_DEFINITIONS: readonly ConfigFileDefinition[] = [
  { type: 'webpack', pattern: filePattern('webpack.config'), extractor: extractConfigFromWebpack },
  { type: 'vite', pattern: filePattern('vite.config'), extractor: extractConfigFromVite },
  {
    type: 'modernjs',
    pattern: filePattern('module-federation.config', 'modulefederation.config', 'modern.config'),
    extractor: extractConfigFromModuleFederationFile
  },
  { type: 'rsbuild', pattern: filePattern('rsbuild.config'), extractor: extractConfigFromRSBuild },
  {
    type: 'rspack',
    pattern: filePattern('rspack.config'),
    extractor: (ast, workspaceRoot) => extractConfigFromWebpack(ast, workspaceRoot, 'rspack')
  },
  { type: 'other', pattern: filePattern('federation.config'), extractor: extractFederationConfig }
];

/** One brace group, because VS Code file watchers do not support nested groups. */
export const FEDERATION_WATCH_PATTERN = `**/{${[
  ...CONFIG_FILE_DEFINITIONS.map(definition => definition.pattern.slice('**/{'.length, -1)),
  'mf-manifest.json'
].join(',')}}`;

const MODULE_FEDERATION_FILE = /^module-?federation\.config\.[a-z]+$/;
/** Angular and Nx hosts load a map of remote names to addresses from these files. */
const REMOTE_MAP_PATTERN = '**/{federation.manifest.json,mf.manifest.json,module-federation.manifest.json}';
const PROJECT_PATTERN = '**/{package.json,project.json}';
const EXCLUDE_PATTERN = '**/node_modules/**';
const SECONDARY_FILE = /(?:prod|server|ssr|node)[^/\\]*$/i;
const READ_BATCH = 64;
const SIBLING_BUNDLERS = ['rspack', 'rsbuild', 'vite'] as const;

function splitPath(filePath: string): { directory: string; name: string } {
  const separator = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return { directory: filePath.slice(0, separator + 1), name: filePath.slice(separator + 1) };
}

/** Finds the bundler of a plain `module-federation.config.*` from the bundler config beside it. */
function siblingBundler(filePath: string, allFiles: ReadonlySet<string>): ConfigFileType | undefined {
  const { directory, name } = splitPath(filePath);
  if (!MODULE_FEDERATION_FILE.test(name)) return undefined;
  return SIBLING_BUNDLERS.find(bundler =>
    CONFIG_FILE_EXTENSIONS.some(extension => allFiles.has(`${directory}${bundler}.config.${extension}`))
  );
}

/**
 * A bundler config and the discovered file it imports describe the same application, so only the file with the
 * options is kept, with the bundler of the config that uses it.
 */
function mergeImportedConfigurations(configurations: readonly DiscoveredConfiguration[]): DiscoveredConfiguration[] {
  const byPath = new Map(configurations.map(item => [item.filePath, item]));
  const completed = new Set(configurations.flatMap(({ config }) => (config.name ? (config.importedPaths ?? []) : [])));
  return configurations.filter(item => {
    const imports = item.config.importedPaths ?? [];
    delete item.config.importedPaths;
    // Shared options without a name do not describe an application by themselves.
    if (!item.config.name && completed.has(item.filePath)) return false;
    const source =
      (item.config.optionsPath ? byPath.get(item.config.optionsPath) : undefined) ??
      imports.map(filePath => byPath.get(filePath)).find(other => other && other.config.name === item.config.name);
    if (!source || source === item) return true;
    // Options extended by the importer, for example with a name, are only complete there.
    if (source.config.name !== item.config.name) return true;
    if (source.config.configType === 'webpack') {
      source.type = item.type;
      source.config.configType = item.type;
      for (const remote of source.config.remotes) remote.configType = item.type;
    }
    return false;
  });
}

export interface FederationFileDiscovery {
  findFiles(rootPath: string, pattern: string, excludePattern: string): Promise<string[]>;
}

export interface FederationDiscoveryDependencies extends FederationFileDiscovery {
  /** Reads candidate files with other names; without it only the well-known names are searched. */
  readText?: (filePath: string) => Promise<string>;
  parseConfigFile: (
    filePath: string,
    extractor: ConfigExtractor<ModuleFederationConfig>
  ) => Promise<ModuleFederationConfig>;
}

export interface DiscoveredConfiguration {
  rootPath: string;
  filePath: string;
  type: ConfigFileType;
  config: ModuleFederationConfig;
}

export interface FederationDiscoveryResult {
  configurations: DiscoveredConfiguration[];
  errors: Array<{ filePath: string; error: unknown; diagnostics?: readonly ParseDiagnostic[] }>;
  /** Files that use a federation plugin whose options could not be read from source. */
  unresolved: Array<{ filePath: string; line: number; /** Its application was found elsewhere. */ partial?: boolean }>;
}

function discoveryError(filePath: string, error: unknown): FederationDiscoveryResult['errors'][number] {
  const diagnostics =
    error && typeof error === 'object' && 'diagnostics' in error
      ? (error as { diagnostics?: readonly ParseDiagnostic[] }).diagnostics
      : undefined;
  return { filePath, error, diagnostics };
}

function relativeTo(rootPath: string, filePath: string): string {
  return filePath.slice(rootPath.length).replace(/\\/g, '/').replace(/^\//, '');
}

function splitApplications(
  rootPath: string,
  filePath: string,
  config: ModuleFederationConfig,
  type: ConfigFileType
): DiscoveredConfiguration[] {
  const others = config.otherApplications ?? [];
  delete config.otherApplications;
  return [config, ...others].map(item => ({ rootPath, filePath, type: item.configType ?? type, config: item }));
}

/** Adds what another file of the same application declares, keeping where each value came from. */
function mergeFrom(target: DiscoveredConfiguration, source: ModuleFederationConfig, filePath: string): void {
  for (const item of [...source.remotes, ...source.exposes]) item.configSource = filePath;
  mergeFederationConfig(target.config, source);
  target.config.importedPaths = [...(target.config.importedPaths ?? []), ...(source.importedPaths ?? [])];
}

/** The application with the same name, or else the closest configuration of the project that contains the file. */
function runtimeOwner(
  filePath: string,
  name: string,
  candidates: readonly DiscoveredConfiguration[]
): DiscoveredConfiguration | undefined {
  const named = name ? candidates.find(({ config }) => config.name === name) : undefined;
  if (named || candidates.length < 2) return named ?? candidates[0];
  const containing = candidates
    .filter(item => filePath.startsWith(splitPath(item.filePath).directory))
    .sort((a, b) => splitPath(b.filePath).directory.length - splitPath(a.filePath).directory.length);
  return containing[0] ?? (name ? undefined : candidates[0]);
}

/** Reads `{ "remote": "https://..." }`; other JSON shapes are ignored. */
function remoteMapConfig(content: string): ModuleFederationConfig | undefined {
  let entries: Array<[string, unknown]>;
  try {
    entries = Object.entries(JSON.parse(content) as Record<string, unknown>);
  } catch {
    return undefined;
  }
  const remotes = entries.flatMap(([name, value]): Remote[] => {
    const url = typeof value === 'string' ? value : (value as { remoteEntry?: unknown } | null)?.remoteEntry;
    if (typeof url !== 'string') return [];
    return [{ name, url, remoteEntry: url, folder: name, packageManager: '', configType: 'other' }];
  });
  if (!remotes.length) return undefined;
  return {
    name: '',
    remotes,
    exposes: [],
    shared: [],
    provenance: 'static',
    detected: true,
    configType: 'other',
    configPath: '',
    runtime: true
  };
}

export class FederationDiscoveryService {
  constructor(private readonly dependencies: FederationDiscoveryDependencies) {}

  async discover(rootPaths: readonly string[]): Promise<FederationDiscoveryResult> {
    const configurations: DiscoveredConfiguration[] = [];
    const errors: FederationDiscoveryResult['errors'] = [];
    const unresolved: FederationDiscoveryResult['unresolved'] = [];
    const seenFiles = new Set<string>();

    for (const rootPath of rootPaths) {
      const matches = await Promise.all(
        CONFIG_FILE_DEFINITIONS.map(async definition => ({
          definition,
          files: await this.dependencies.findFiles(rootPath, definition.pattern, EXCLUDE_PATTERN)
        }))
      );

      const allFiles = new Set(matches.flatMap(({ files }) => files));
      for (const { definition, files } of matches) {
        for (const filePath of files) {
          if (seenFiles.has(filePath)) continue;
          seenFiles.add(filePath);
          try {
            const config = await this.dependencies.parseConfigFile(filePath, definition.extractor);
            if (!config.detected) {
              if (config.unresolvedLine) unresolved.push({ filePath, line: config.unresolvedLine });
              continue;
            }
            if (config.unresolvedLine) unresolved.push({ filePath, line: config.unresolvedLine, partial: true });
            delete config.unresolvedLine;
            if (config.configType === 'webpack') {
              const bundler = siblingBundler(filePath, allFiles);
              if (bundler) {
                config.configType = bundler;
                for (const remote of config.remotes) remote.configType = bundler;
              }
            }
            configurations.push(...splitApplications(rootPath, filePath, config, definition.type));
          } catch (error) {
            errors.push(discoveryError(filePath, error));
          }
        }
      }
      await this.discoverOtherFiles(rootPath, seenFiles, { configurations, errors, unresolved });
    }

    const imported = new Set(configurations.flatMap(({ config }) => config.importedPaths ?? []));
    return {
      configurations: mergeImportedConfigurations(configurations),
      errors,
      // A shared helper cannot be read by itself, but the configurations that call it were.
      unresolved: unresolved.filter(({ filePath }) => !imported.has(filePath))
    };
  }

  /** Finds federation declared in files with any other name, and remotes registered at runtime. */
  private async discoverOtherFiles(
    rootPath: string,
    seenFiles: Set<string>,
    { configurations, errors, unresolved }: FederationDiscoveryResult
  ): Promise<void> {
    const { findFiles, readText, parseConfigFile } = this.dependencies;
    if (!readText) return;
    const [sources, maps, manifests] = await Promise.all(
      [SOURCE_PATTERN, REMOTE_MAP_PATTERN, PROJECT_PATTERN].map(pattern =>
        findFiles(rootPath, pattern, EXCLUDE_PATTERN)
      )
    );
    const projects = [...new Set(manifests.map(filePath => splitPath(filePath).directory))].sort(
      (a, b) => b.length - a.length
    );
    const projectByFile = new Map<string, string>();
    const projectOf = (filePath: string): string => {
      let project = projectByFile.get(filePath);
      if (project === undefined) {
        const { directory } = splitPath(filePath);
        project = projects.find(candidate => directory.startsWith(candidate)) ?? directory;
        projectByFile.set(filePath, project);
      }
      return project;
    };
    const inProject = (filePath: string): DiscoveredConfiguration[] =>
      configurations.filter(item => projectOf(item.filePath) === projectOf(filePath));
    const isCandidate = (filePath: string): boolean =>
      !seenFiles.has(filePath) && isFederationCandidatePath(relativeTo(rootPath, filePath));

    const found: Array<{ filePath: string; config: ModuleFederationConfig }> = [];
    const candidates = sources
      .filter(isCandidate)
      .sort((a, b) => Number(SECONDARY_FILE.test(a)) - Number(SECONDARY_FILE.test(b)));
    for (let index = 0; index < candidates.length; index += READ_BATCH) {
      const batch = candidates.slice(index, index + READ_BATCH);
      const contents = await Promise.all(batch.map(filePath => readText(filePath).catch(() => '')));
      for (const [position, filePath] of batch.entries()) {
        if (!mayDeclareFederation(filePath, contents[position])) continue;
        seenFiles.add(filePath);
        try {
          const config = await parseConfigFile(filePath, extractFederationConfig);
          if (config.detected || config.unresolvedLine) found.push({ filePath, config });
        } catch (error) {
          if (createsFederationPlugin(contents[position])) errors.push(discoveryError(filePath, error));
        }
      }
    }
    for (const filePath of maps.filter(isCandidate)) {
      const config = remoteMapConfig(await readText(filePath).catch(() => ''));
      if (config) found.push({ filePath, config });
    }

    // Build plugins come first, so runtime remotes can join the application they belong to.
    for (const { filePath, config } of found.filter(item => item.config.detected && !item.config.runtime)) {
      for (const item of splitApplications(rootPath, filePath, config, config.configType)) {
        const existing = inProject(filePath);
        const only = existing.length === 1 ? existing[0] : undefined;
        // Browser and server files of one application may leave the name out of one of them.
        const isPair =
          only && !only.config.name && splitPath(only.filePath).directory === splitPath(filePath).directory;
        const same = item.config.name
          ? (existing.find(({ config: { name } }) => name === item.config.name) ?? (isPair ? only : undefined))
          : only;
        if (same) mergeFrom(same, item.config, filePath);
        else configurations.push(item);
      }
    }
    for (const { filePath, config } of found.filter(item => item.config.runtime)) {
      const owner = runtimeOwner(filePath, config.name, inProject(filePath));
      delete config.runtime;
      if (owner) mergeFrom(owner, config, filePath);
      else if (config.name || config.remotes.length) configurations.push({ rootPath, filePath, type: 'other', config });
    }
    for (const { filePath, config } of found) {
      const line = config.unresolvedLine;
      if (!line) continue;
      delete config.unresolvedLine;
      const partial = inProject(filePath).length > 0;
      unresolved.push({ filePath, line, ...(partial ? { partial } : {}) });
    }
  }
}
