import type { FederationConfigType } from '../federation/types';
import { findConsumers } from './consumers';
import type { MfxArguments } from './arguments';
import { renderDiagnostics } from './render';
import type { InspectionDiagnostic, WorkspaceInspectionReport } from './workspaceInspector';

/** Where the scanned folders and settings came from. */
export interface SettingsOrigin {
  source: 'paths' | 'config-file' | 'saved-settings' | 'current-directory';
  filePath?: string;
}

export interface DryRunReport {
  schemaVersion: 1;
  dryRun: true;
  /** False when the command would fail or no application was found. */
  ok: boolean;
  command: MfxArguments['command'];
  workspace: string;
  settings: SettingsOrigin;
  roots: Array<{
    path: string;
    applications: Array<{
      name: string;
      type: FederationConfigType;
      configPath: string;
      remotes: string[];
      exposes: string[];
    }>;
  }>;
  /** Remotes whose application is not in the scanned folders. */
  unlinkedRemotes: Array<{ remote: string; url?: string; consumers: string[] }>;
  /** URL manifests that the command fetches only with --allow-network; a dry run never fetches them. */
  networkSources: string[];
  problems: InspectionDiagnostic[];
  next: string;
}

/** Summarizes what a command would read, so mistakes are found before its report is trusted. */
export function createDryRunReport(
  report: WorkspaceInspectionReport,
  options: MfxArguments,
  settings: SettingsOrigin,
  networkSources: string[]
): DryRunReport {
  const problems = report.diagnostics.filter(item => !(options.allowNetwork && item.code === 'NETWORK_DISABLED'));
  if (settings.source === 'config-file' && !settings.filePath) {
    problems.push({
      category: 'workspace',
      code: 'SETTINGS_NOT_APPLIED',
      severity: 'error',
      message: `The file passed to --config has no entry for ${report.workspace}, so its roots are ignored.`
    });
  }
  if (options.target) {
    try {
      findConsumers(report, options.target);
    } catch (error) {
      problems.push({
        category: 'usage',
        code: 'UNKNOWN_TARGET',
        severity: 'warning',
        message: `${(error as Error).message} It can still be found if source loads it at runtime.`
      });
    }
  }

  const labels = new Map(report.graph.nodes.map(node => [node.id, node.label]));
  const unlinkedRemotes = report.graph.nodes
    .filter(node => node.type === 'remote' && !node.configPath)
    .map(node => ({
      remote: node.label,
      ...(node.url ? { url: node.url } : {}),
      consumers: report.graph.edges
        .filter(edge => edge.type === 'consumes' && edge.to === node.id)
        .map(edge => labels.get(edge.from) ?? edge.from)
    }));
  const ok = report.configurations.length > 0 && !problems.some(item => item.severity === 'error');

  return {
    schemaVersion: 1,
    dryRun: true,
    ok,
    command: options.command,
    workspace: report.workspace,
    settings,
    roots: report.roots.map(root => ({
      path: root,
      applications: report.configurations
        .filter(item => item.rootPath === root)
        .map(({ type, config }) => ({
          name: config.name,
          type,
          configPath: config.configPath,
          remotes: config.remotes.map(({ name }) => name),
          exposes: config.exposes.map(({ name }) => name)
        }))
    })),
    unlinkedRemotes,
    networkSources,
    problems,
    next: ok
      ? `Run the same command without --dry-run.${unlinkedRemotes.length ? ' To link the remotes listed as not found, also pass the folders of their repositories.' : ''}`
      : 'Fix the problems above, then run the dry run again.'
  };
}

const SETTINGS_LABELS: Record<SettingsOrigin['source'], string> = {
  paths: 'folders passed in the command',
  'config-file': 'file passed to --config',
  'saved-settings': 'saved workspace settings',
  'current-directory': 'current folder, because no path or saved settings were found'
};

export function renderDryRunText(report: DryRunReport): string {
  const lines = [
    `Dry run of mfx ${report.command}: ${report.ok ? 'ready' : 'needs attention'}`,
    `Settings: ${SETTINGS_LABELS[report.settings.source]}${report.settings.filePath ? ` (${report.settings.filePath})` : ''}`
  ];
  for (const { path, applications } of report.roots) {
    lines.push(`Folder: ${path} · ${applications.length} application${applications.length === 1 ? '' : 's'}`);
    for (const { name, type, remotes, exposes } of applications) {
      lines.push(
        `  ${name || '(no static name)'} (${type}) · consumes: ${remotes.join(', ') || 'none'} · exposes: ${exposes.join(', ') || 'none'}`
      );
    }
  }
  if (report.unlinkedRemotes.length) {
    lines.push('Remotes not found in these folders:');
    for (const { remote, url, consumers } of report.unlinkedRemotes) {
      lines.push(`  ${remote}${url ? ` (${url})` : ''} · used by ${consumers.join(', ')}`);
    }
  }
  if (report.networkSources.length) {
    lines.push(`URL manifests, not fetched in a dry run: ${report.networkSources.join(', ')}`);
  }
  lines.push(...renderDiagnostics(report.problems), `Next: ${report.next}`);
  return `${lines.join('\n')}\n`;
}
