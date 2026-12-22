import type { ModuleFederationConfig } from './federation/types';
import { FederationDiscoveryService, type FederationFileDiscovery } from './federation/configFileRegistry';
import type { ConfigExtractor, ParseDiagnostic } from './parser/parseConfigFile';
import type { WorkspaceFileDiscovery } from './app/ports';

export type { ConfigFileType } from './federation/configFileRegistry';

export interface ConfigurationLoadError {
  filePath: string;
  error: unknown;
  diagnostics?: readonly ParseDiagnostic[];
}

export interface ConfigurationSnapshot {
  configs: Map<string, ModuleFederationConfig[]>;
  errors: ConfigurationLoadError[];
  /** Files that use a federation plugin whose options could not be read from source. */
  unresolved?: Array<{ filePath: string; line: number; partial?: boolean }>;
}

export interface ConfigurationServiceDependencies extends WorkspaceFileDiscovery {
  readText?: (filePath: string) => Promise<string>;
  parseConfigFile: (
    filePath: string,
    extractor: ConfigExtractor<ModuleFederationConfig>
  ) => Promise<ModuleFederationConfig>;
  enrichRemote?: (
    remote: ModuleFederationConfig['remotes'][number],
    configPath: string
  ) => Promise<Partial<ModuleFederationConfig['remotes'][number]>>;
}

/** Loads federation configuration through shared registry/discovery pipeline. */
export class ConfigurationService {
  constructor(private readonly dependencies: ConfigurationServiceDependencies) {}

  async load(rootPaths: readonly string[]): Promise<ConfigurationSnapshot> {
    const discoveryDependencies: FederationFileDiscovery &
      Pick<ConfigurationServiceDependencies, 'parseConfigFile' | 'readText'> = {
      findFiles: this.dependencies.findFiles,
      readText: this.dependencies.readText,
      parseConfigFile: this.dependencies.parseConfigFile
    };
    const result = await new FederationDiscoveryService(discoveryDependencies).discover(rootPaths);
    const configs = new Map<string, ModuleFederationConfig[]>();

    for (const discovered of result.configurations) {
      const remotes = await Promise.all(
        discovered.config.remotes.map(async remote => ({
          ...remote,
          ...(this.dependencies.enrichRemote ? await this.dependencies.enrichRemote(remote, discovered.filePath) : {}),
          configSource: remote.configSource ?? discovered.filePath
        }))
      );
      const config = {
        ...discovered.config,
        configPath: discovered.filePath,
        remotes,
        exposes: discovered.config.exposes.map(expose => ({
          ...expose,
          configSource: expose.configSource ?? discovered.filePath
        }))
      };
      const rootConfigs = configs.get(discovered.rootPath) ?? [];
      rootConfigs.push(config);
      configs.set(discovered.rootPath, rootConfigs);
    }

    return { configs, errors: result.errors, unresolved: result.unresolved };
  }
}
