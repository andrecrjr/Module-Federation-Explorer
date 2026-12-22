import * as path from 'path';
import { FederationDiscoveryService, type FederationDiscoveryDependencies } from '../../federation/configFileRegistry';
import type { DetectedProject } from './types';

/** Onboarding projection over the shared discovery pipeline. */
export async function detectModuleFederationProjects(
  rootPaths: readonly string[],
  dependencies: FederationDiscoveryDependencies
): Promise<DetectedProject[]> {
  const result = await new FederationDiscoveryService(dependencies).discover(rootPaths);

  return result.configurations.map(({ filePath, type, config }) => ({
    path: path.dirname(filePath),
    name: config.name || path.basename(path.dirname(filePath)) || 'Module Federation project',
    configType: type,
    configPath: filePath,
    remotes: config.remotes.map(remote => ({ name: remote.name, url: remote.url }))
  }));
}
