import * as fs from 'node:fs';
import * as path from 'node:path';
import type { ConfigurationSnapshot } from '../configurationService';
import { ConfigurationService } from '../configurationService';
import type { ModuleFederationConfig } from '../federation/types';
import type { ManifestRecord, ManifestSourceConfig } from '../federation/manifestTypes';
import { ManifestDiscoveryService } from '../federation/manifestDiscoveryService';
import { GraphGenerator } from '../features/graph/generator';
import type { DependencyGraph, GraphDiagnostic } from '../features/graph/types';
import type { UnifiedRootConfig } from '../features/roots/types';
import { NodeManifestSourceLoader } from '../infrastructure/node/manifestSourceLoader';
import { NodeWorkspaceFileDiscovery } from '../infrastructure/node/workspaceFileDiscovery';
import { normalizePath } from '../infrastructure/node/pathUtils';
import { parseConfigFile } from '../parser/parseConfigFile';
import { detectPackageManagerAndStartCommand } from '../infrastructure/node/packageManager';
import { scanModuleUsages } from './moduleUsageScanner';
import type { ModuleUsage, ModuleUsageDiagnostic } from './moduleUsageScanner';
import { RemoteConfigurationService } from '../features/remotes/remoteConfigurationService';

export interface InspectionDiagnostic {
  category: 'configuration' | 'manifest' | 'graph' | 'workspace' | 'usage';
  code: string;
  severity: 'error' | 'warning';
  message: string;
  path?: string;
}

export interface WorkspaceInspectionReport {
  schemaVersion: 1;
  workspace: string;
  roots: string[];
  configurations: Array<{
    rootPath: string;
    filePath: string;
    type: ModuleFederationConfig['configType'];
    config: ModuleFederationConfig;
  }>;
  manifests: ManifestRecord[];
  graph: DependencyGraph;
  /** Places in application source that load a remote module. */
  moduleUsages: ModuleUsage[];
  diagnostics: InspectionDiagnostic[];
}

export interface InspectWorkspaceOptions {
  workspaceRoot: string;
  roots: readonly string[];
  config?: UnifiedRootConfig | null;
  allowNetwork?: boolean;
  /** Skips reading application source, leaving `moduleUsages` empty. */
  skipSource?: boolean;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isDirectory(directory: string): boolean {
  return fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

function workspaceDiagnostics(
  roots: readonly string[],
  availableRoots: readonly string[],
  unreadableDirectories: ReadonlyMap<string, unknown>
): InspectionDiagnostic[] {
  return [
    ...roots
      .filter(root => !availableRoots.includes(root))
      .map(root => ({
        category: 'workspace' as const,
        code: 'ROOT_NOT_FOUND',
        severity: 'error' as const,
        message: 'Workspace root is missing or is not a directory.',
        path: root
      })),
    ...[...unreadableDirectories].map(([directory, error]) => ({
      category: 'workspace' as const,
      code: 'DIRECTORY_UNREADABLE',
      severity: availableRoots.includes(directory) ? ('error' as const) : ('warning' as const),
      message: `Directory was skipped: ${errorMessage(error)}`,
      path: directory
    }))
  ];
}

/** A folder without any federation file usually means a wrong path. */
function emptyRootDiagnostics(
  roots: readonly string[],
  { configs, errors, unresolved = [] }: ConfigurationSnapshot,
  manifests: readonly ManifestRecord[]
): InspectionDiagnostic[] {
  const found = [
    ...[...configs.values()].flat().map(config => config.configPath),
    ...errors.map(error => error.filePath),
    ...unresolved.map(item => item.filePath),
    ...manifests.map(manifest => manifest.source.location)
  ];
  return roots
    .filter(root => !found.some(filePath => normalizePath(filePath).startsWith(`${root}/`)))
    .map(root => ({
      category: 'workspace',
      code: 'NO_FEDERATION_FOUND',
      severity: 'warning',
      message: 'No Module Federation configuration or manifest was recognized in this folder.',
      path: root
    }));
}

function configurationDiagnostics(snapshot: ConfigurationSnapshot): InspectionDiagnostic[] {
  return [
    ...snapshot.errors.map(error => ({
      category: 'configuration' as const,
      code: 'CONFIG_PARSE_FAILED',
      severity: 'error' as const,
      message: errorMessage(error.error),
      path: error.filePath
    })),
    ...(snapshot.unresolved ?? []).map(({ filePath, line, partial }) => ({
      category: 'configuration' as const,
      code: 'CONFIG_OPTIONS_UNRESOLVED',
      severity: 'warning' as const,
      message: `Line ${line} uses a federation plugin whose options could not be read from source, so ${partial ? 'the report may not list everything this application declares' : 'this application is missing from the report'}.`,
      path: filePath
    }))
  ];
}

function manifestDiagnostics(
  errors: Awaited<ReturnType<ManifestDiscoveryService['discover']>>['errors']
): InspectionDiagnostic[] {
  const diagnostics: InspectionDiagnostic[] = [];
  for (const error of errors) {
    if (error.diagnostics.length) {
      diagnostics.push(
        ...error.diagnostics.map(diagnostic => ({
          category: 'manifest' as const,
          code: diagnostic.code,
          severity: diagnostic.severity,
          message: diagnostic.message,
          path: error.source.location
        }))
      );
    } else {
      diagnostics.push({
        category: 'manifest' as const,
        code: 'MANIFEST_LOAD_FAILED',
        severity: 'error' as const,
        message: errorMessage(error.error),
        path: error.source.location
      });
    }
  }
  return diagnostics;
}

function graphDiagnostics(diagnostics: readonly GraphDiagnostic[]): InspectionDiagnostic[] {
  return diagnostics.map(diagnostic => ({
    category: 'graph',
    code: diagnostic.code,
    severity: diagnostic.severity,
    message: diagnostic.message,
    ...(diagnostic.configPath || diagnostic.rootPath ? { path: diagnostic.configPath || diagnostic.rootPath } : {})
  }));
}

function usageDiagnostics(diagnostics: readonly ModuleUsageDiagnostic[]): InspectionDiagnostic[] {
  return diagnostics.map(diagnostic => ({ category: 'usage', severity: 'warning', ...diagnostic }));
}

function packageManagerEnrichment(remote: ModuleFederationConfig['remotes'][number], configPath: string) {
  const configType = remote.configType === 'vite' || remote.configType === 'rsbuild' ? remote.configType : 'webpack';
  return detectPackageManagerAndStartCommand(path.resolve(path.dirname(configPath), remote.folder), configType);
}

/** Composes the shared read-only parser, manifest, remote, and graph services. */
export async function inspectWorkspace(options: InspectWorkspaceOptions): Promise<WorkspaceInspectionReport> {
  const roots = [...new Set(options.roots.map(root => normalizePath(root)))];
  const availableRoots = roots.filter(isDirectory);

  const discovery = new NodeWorkspaceFileDiscovery();
  const configurationService = new ConfigurationService({
    findFiles: (root, pattern, exclude) => discovery.findFiles(root, pattern, exclude),
    parseConfigFile,
    readText: filePath => fs.promises.readFile(filePath, 'utf8'),
    enrichRemote: packageManagerEnrichment
  });
  const discovered = await configurationService.load(availableRoots);
  const remoteConfigurationService = new RemoteConfigurationService({
    rootConfigurationStore: {
      loadRootConfig: async () => options.config || null,
      saveRootConfig: async () => undefined
    },
    getRootConfigs: () => discovered.configs,
    workspaceRoot: options.workspaceRoot,
    fileSystem: { existsSync: fs.existsSync, statSync: fs.statSync },
    path,
    log: () => undefined,
    logError: () => undefined
  });
  const hydrated = await remoteConfigurationService.hydrateRemoteConfigurations(discovered.configs, options.config);
  const skippedNetworkSources = (options.config?.manifestSources || []).filter(
    source => source.kind === 'url' && !options.allowNetwork
  );
  const sources = (options.config?.manifestSources || []).filter(
    (source): source is ManifestSourceConfig => source.kind === 'local' || !!options.allowNetwork
  );
  const manifestSourceLoader = new NodeManifestSourceLoader();
  const manifestService = new ManifestDiscoveryService({
    workspaceRoot: options.workspaceRoot,
    findFiles: (root, pattern, exclude) => discovery.findFiles(root, pattern, exclude),
    loadSource: source => manifestSourceLoader.load(source)
  });
  const manifestResult = await manifestService.discover(availableRoots, { sources, staticConfigs: hydrated });
  const graphResult = new GraphGenerator().generate(hydrated);
  const moduleUsage = options.skipSource ? { usages: [], diagnostics: [] } : await scanModuleUsages(hydrated);
  const diagnostics = [
    ...workspaceDiagnostics(roots, availableRoots, discovery.unreadableDirectories),
    ...emptyRootDiagnostics(availableRoots, discovered, manifestResult.manifests),
    ...configurationDiagnostics(discovered),
    ...manifestDiagnostics(manifestResult.errors),
    ...graphDiagnostics(graphResult.diagnostics),
    ...usageDiagnostics(moduleUsage.diagnostics),
    ...skippedNetworkSources.map(source => ({
      category: 'manifest' as const,
      code: 'NETWORK_DISABLED',
      severity: 'warning' as const,
      message: 'Configured URL manifest was skipped; pass --allow-network to fetch it.',
      path: source.location
    }))
  ];
  const configurations = [...hydrated].flatMap(([rootPath, configs]) =>
    configs.map(config => ({
      rootPath,
      filePath: config.configPath,
      type: config.configType,
      config
    }))
  );
  return {
    schemaVersion: 1,
    workspace: normalizePath(options.workspaceRoot),
    roots,
    configurations,
    manifests: manifestResult.manifests,
    graph: graphResult.graph,
    moduleUsages: moduleUsage.usages,
    diagnostics
  };
}
