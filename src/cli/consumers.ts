import * as path from 'node:path';
import { exposedModuleName, matchRemoteName, remoteImportNames } from '../federation/remoteModuleUsage';
import type { ModuleFederationConfig } from '../federation/types';
import { applicationReference, normalizeExpose } from './moduleUsageScanner';
import type { ApplicationReference, ModuleUsage } from './moduleUsageScanner';
import { renderDiagnostics } from './render';
import type { InspectionDiagnostic, WorkspaceInspectionReport } from './workspaceInspector';

export interface ConsumersReport {
  schemaVersion: 1;
  remote: string;
  /** Present when the query names one exposed module. */
  module?: string;
  /** Scanned applications with this name; empty when the provider was not scanned. */
  providers: Array<ApplicationReference & { exposes: string[] }>;
  /** Applications whose source loads the remote or module. */
  consumers: Array<ApplicationReference & { usages: ModuleUsage[] }>;
  /** Usages in source outside every application, such as shared libraries. */
  sharedUsages: ModuleUsage[];
  /** Applications that declare the remote, but where no matching usage was found. */
  declaredOnly: ApplicationReference[];
  diagnostics: InspectionDiagnostic[];
}

/** Answers who uses a remote, or one of its modules, from a complete inspection report. */
export function findConsumers(report: WorkspaceInspectionReport, target: string): ConsumersReport {
  const configs = report.configurations.map(item => item.config);
  // Aliases resolve to the federation name, so both spellings give the same answer.
  const names = new Map<string, string>();
  for (const usage of report.moduleUsages) names.set(usage.remote, usage.remote);
  for (const { remotes } of configs) {
    for (const remote of remotes) for (const name of remoteImportNames(remote)) names.set(name, remote.name);
  }
  for (const { remotes } of configs) for (const { name } of remotes) names.set(name, name);
  for (const { name, exposes } of configs) {
    if (name && (exposes.length || !names.has(name))) names.set(name, name);
  }

  const matched = matchRemoteName(target, names.keys());
  if (!matched) {
    const known = [...new Set(names.values())].sort().join(', ');
    throw new Error(`No remote or application matches '${target}'. Known names: ${known || 'none'}.`);
  }
  const remote = names.get(matched)!;
  const module = target.length > matched.length + 1 ? exposedModuleName(target, matched) : undefined;
  const sameName = (name: string): boolean => name.toLowerCase() === remote.toLowerCase();

  const usages = report.moduleUsages.filter(
    usage =>
      (sameName(usage.remote) || (usage.provider && sameName(usage.provider.name))) &&
      (!module || usage.module === module)
  );
  const consumers = new Map<string, ConsumersReport['consumers'][number]>();
  for (const usage of usages) {
    if (!usage.consumer) continue;
    const key = applicationKey(usage.consumer);
    const consumer = consumers.get(key) ?? { ...usage.consumer, usages: [] };
    consumer.usages.push(usage);
    consumers.set(key, consumer);
  }

  return {
    schemaVersion: 1,
    remote,
    ...(module ? { module } : {}),
    providers: configs
      .filter(config => sameName(config.name))
      .map(config => ({
        ...applicationReference(config),
        exposes: config.exposes.map(({ name }) => normalizeExpose(name))
      })),
    consumers: [...consumers.values()],
    sharedUsages: usages.filter(usage => !usage.consumer),
    declaredOnly: configs
      .filter(config => config.remotes.some(({ name }) => sameName(name)) && !consumers.has(applicationKey(config)))
      .map(applicationReference),
    diagnostics: report.diagnostics
  };
}

function applicationKey({ name, configPath }: Pick<ModuleFederationConfig, 'name' | 'configPath'>): string {
  return `${configPath}\0${name}`;
}

export function renderConsumersText(report: ConsumersReport, workspace: string): string {
  const relative = (filePath: string): string => path.relative(workspace, filePath) || '.';
  const usageLines = (usages: readonly ModuleUsage[]): string[] =>
    usages.map(
      ({ filePath, line, module, kind, typeOnly, unconfirmed }) =>
        `    ${relative(filePath)}:${line} ${module} (${kind}${typeOnly ? ', types only' : ''}${unconfirmed ? `, unconfirmed: ${unconfirmed}` : ''})`
    );
  const label = (name: string): string => name || '(no static name)';
  const lines = [`${report.remote}${report.module ? ` ${report.module}` : ''}`];
  if (!report.providers.length) lines.push('Provider: not found in the scanned folders');
  for (const { name, configPath, exposes } of report.providers) {
    const missing = report.module && !exposes.includes(report.module) ? ' · does not declare this module' : '';
    lines.push(`Provider: ${name} (${relative(configPath)})${missing}`);
  }
  lines.push(`Consumers: ${report.consumers.length}`);
  for (const { name, configPath, usages } of report.consumers) {
    lines.push(`  ${label(name)} (${relative(configPath)})`, ...usageLines(usages));
  }
  if (report.sharedUsages.length) lines.push('Used outside applications:', ...usageLines(report.sharedUsages));
  if (report.declaredOnly.length) {
    lines.push('Declare the remote, no matching usage found:');
    lines.push(...report.declaredOnly.map(({ name, configPath }) => `  ${label(name)} (${relative(configPath)})`));
  }
  lines.push(...renderDiagnostics(report.diagnostics));
  return `${lines.join('\n')}\n`;
}
