import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { parseCliArguments } from './arguments';
import type { MfxArguments } from './arguments';
import { createDryRunReport, renderDryRunText } from './dryRun';
import type { SettingsOrigin } from './dryRun';
import { findConsumers, renderConsumersText } from './consumers';
import { renderDiagnostics, renderMermaidGraph, renderScanText } from './render';
import { redactDeep, redactUrlCredentials } from './redact';
import { DEFAULT_SERVER_PORT, startGraphServer } from './server';
import type { GraphServer, GraphServerOptions } from './server';
import { inspectWorkspace } from './workspaceInspector';
import type { InspectWorkspaceOptions, WorkspaceInspectionReport } from './workspaceInspector';
import { MfxConfigStore, parseWorkspaceConfigFile } from '../infrastructure/node/mfxConfigStore';
import { openUrl } from '../infrastructure/node/openUrl';
import { normalizePath } from '../infrastructure/node/pathUtils';
import type { WorkspaceSettings } from '../infrastructure/node/mfxConfigStore';
import type { UnifiedRootConfig } from '../features/roots/types';

export interface CliRuntime {
  cwd(): string;
  writeStdout(value: string): void;
  writeStderr(value: string): void;
  inspect(options: InspectWorkspaceOptions): Promise<WorkspaceInspectionReport>;
  readConfig(filePath: string): Promise<unknown>;
  loadWorkspaceConfig(workspaceRoot: string): Promise<WorkspaceSettings | null>;
  readSkill(): Promise<string>;
  readD3(): Promise<string>;
  startServer(options: GraphServerOptions): Promise<GraphServer>;
  /** Resolves when the user asks the process to stop. */
  waitForShutdown(): Promise<void>;
  /** Opens a page in the default browser; false when none could be started. */
  openUrl(url: string): Promise<boolean>;
  nodeVersion: string;
}

const AUTHOR_URL = 'https://ac-jr.com';
const REPOSITORY_URL = 'https://github.com/andrecrjr/module-federation-explorer';

const USAGE = `mfx — inspect Module Federation workspaces

Usage:
  mfx [scan] [path...] [--config FILE] [--allow-network] [--json]
  mfx graph [path...] [--config FILE] [--allow-network] [--format json|mermaid]
  mfx consumers <remote[/module]> [path...] [--config FILE] [--allow-network] [--json]
  mfx serve [path...] [--config FILE] [--allow-network] [--port N]
  mfx agent-skill
  mfx problem
  mfx about-acjr
  mfx --help | --version

Commands:
  scan          Discover configs and manifests, then report the static topology (default)
  graph         Print the static dependency graph as JSON or Mermaid
  consumers     List the applications and source lines that use a remote or one of its modules
  serve         Show the graph in a browser and expose JSON at /api/report and /api/graph
  agent-skill   Print the installable AI agent skill
  problem       Show where to report a problem or get help
  about-acjr    Open the author's website, ac-jr.com

Start with --dry-run on any of these commands: it shows which settings, folders, and applications would be
used and what is misconfigured, without running the command. Example: mfx scan ../shell ../cart --dry-run

Pass several paths to link applications across repositories: mfx scan ../shell ../cart

Options:
  --dry-run           Check settings and folders first; works with scan, graph, consumers, and serve
  --config FILE       Use an extension-style roots file or an mfx.json file; paths still select the roots
  --allow-network     Fetch configured URL manifests (off by default)
  --json              Print JSON output (complete report for scan, answer only for consumers)
  --format FORMAT     Graph output: json or mermaid (default: json)
  --port N            Local port for serve; 0 picks a free one (default: ${DEFAULT_SERVER_PORT})

serve listens on 127.0.0.1 only and scans again on every request.
`;

/** Printed to stderr after every failure so agents and people can find the correct usage. */
const HELP_HINT = `Help: add --dry-run to check settings and folders, run "mfx agent-skill" for the AI agent guide (commands, report format, error fixes) or "mfx --help" for all options.\n`;

function supportsNode(version: string): boolean {
  const [major = '0', minor = '0'] = version.split('.');
  const parsedMajor = Number(major.replace(/^v/, ''));
  const parsedMinor = Number(minor);
  return parsedMajor > 18 || (parsedMajor === 18 && parsedMinor >= 18);
}

function runtimeError(error: unknown): string {
  return redactUrlCredentials(error instanceof Error ? error.message : String(error));
}

function hasErrors(report: WorkspaceInspectionReport): boolean {
  return report.diagnostics.some(item => item.severity === 'error');
}

async function inspectionRequest(
  options: MfxArguments,
  runtime: CliRuntime
): Promise<{ request: InspectWorkspaceOptions; settings: SettingsOrigin }> {
  const workspaceRoot = normalizePath(runtime.cwd());
  const requestedRoots = options.paths?.map(root => path.resolve(workspaceRoot, root));
  let config: UnifiedRootConfig | null = null;
  let settings: SettingsOrigin = { source: requestedRoots ? 'paths' : 'current-directory' };
  if (options.configPath) {
    const filePath = path.resolve(workspaceRoot, options.configPath);
    config = parseWorkspaceConfigFile(await runtime.readConfig(filePath), workspaceRoot);
    settings = { source: 'config-file', ...(config ? { filePath } : {}) };
  } else if (!requestedRoots) {
    const saved = await runtime.loadWorkspaceConfig(workspaceRoot);
    if (saved) {
      config = saved.config;
      settings = { source: 'saved-settings', filePath: saved.filePath };
    }
  }
  const savedRoots = config?.roots.length ? config.roots : [workspaceRoot];
  const roots = requestedRoots ?? savedRoots;
  return { request: { workspaceRoot, roots, config, allowNetwork: options.allowNetwork }, settings };
}

/** Only prints links; nothing is sent or opened. */
function renderProblemHelp(version: string, nodeVersion: string): string {
  return `Found a problem with mfx?

  Check your setup:  add --dry-run to the command that failed
  Troubleshooting:   ${REPOSITORY_URL}#troubleshooting
  Known issues:      ${REPOSITORY_URL}/issues
  Open an issue:     ${REPOSITORY_URL}/issues/new
  Author:            ${AUTHOR_URL}

Include in the issue: the command, its output, and these versions:
  mfx ${version} · Node.js ${nodeVersion} · ${process.platform} ${process.arch}

Issues are public. Remove private URLs, folder names, and application names first.
`;
}

function renderGraph(report: WorkspaceInspectionReport, format: MfxArguments['format']): string {
  return format === 'mermaid' ? renderMermaidGraph(report.graph) : `${JSON.stringify(report.graph, null, 2)}\n`;
}

export function createCliRuntime(): CliRuntime {
  const configStore = new MfxConfigStore();
  return {
    cwd: () => process.cwd(),
    writeStdout: value => process.stdout.write(value),
    writeStderr: value => process.stderr.write(value),
    inspect: inspectWorkspace,
    readConfig: async filePath => JSON.parse(await fs.readFile(filePath, 'utf8')) as unknown,
    loadWorkspaceConfig: workspaceRoot => configStore.loadWorkspace(workspaceRoot),
    readSkill: () =>
      fs.readFile(path.resolve(__dirname, '../.agents/skills/module-federation-explorer/SKILL.md'), 'utf8'),
    readD3: () => fs.readFile(path.resolve(__dirname, '../media/d3.min.js'), 'utf8'),
    startServer: startGraphServer,
    waitForShutdown: () =>
      new Promise(resolve => {
        process.once('SIGINT', () => resolve());
        process.once('SIGTERM', () => resolve());
      }),
    openUrl: url => openUrl(url),
    nodeVersion: process.versions.node
  };
}

async function inspect(options: MfxArguments, runtime: CliRuntime): Promise<WorkspaceInspectionReport> {
  return redactDeep(await runtime.inspect((await inspectionRequest(options, runtime)).request));
}

/** Checks folders and settings without fetching manifests, reading application source, or starting a server. */
async function dryRun(options: MfxArguments, runtime: CliRuntime): Promise<number> {
  const { request, settings } = await inspectionRequest(options, runtime);
  const inspection = await runtime.inspect({ ...request, allowNetwork: false, skipSource: true });
  const networkSources = (request.config?.manifestSources ?? [])
    .filter(source => source.kind === 'url')
    .map(source => source.location);
  const report = redactDeep(createDryRunReport(inspection, options, settings, networkSources));
  runtime.writeStdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : renderDryRunText(report));
  if (report.ok) return 0;
  runtime.writeStderr(HELP_HINT);
  return 1;
}

async function serve(options: MfxArguments, runtime: CliRuntime): Promise<void> {
  const report = await inspect(options, runtime);
  const server = await runtime.startServer({
    port: options.port ?? DEFAULT_SERVER_PORT,
    inspect: () => inspect(options, runtime),
    readD3: () => runtime.readD3()
  });
  const shutdown = runtime.waitForShutdown();
  runtime.writeStdout(`${renderScanText(report)}\nServing ${server.url} (read-only). Press Ctrl+C to stop.\n`);
  await shutdown;
  await server.close();
}

export async function runMfxCli(
  args: readonly string[],
  version: string,
  runtime = createCliRuntime()
): Promise<number> {
  let options: MfxArguments;
  try {
    options = parseCliArguments(args);
  } catch (error) {
    runtime.writeStderr(`mfx: ${runtimeError(error)}\n\n${USAGE}\n${HELP_HINT}`);
    return 2;
  }
  if (options.command === 'help') {
    runtime.writeStdout(USAGE);
    return 0;
  }
  if (options.command === 'version') {
    runtime.writeStdout(`mfx ${version}\n`);
    return 0;
  }
  if (options.command === 'problem') {
    runtime.writeStdout(renderProblemHelp(version, runtime.nodeVersion));
    return 0;
  }
  if (options.command === 'about-acjr') {
    const opened = await runtime.openUrl(AUTHOR_URL);
    runtime.writeStdout(`${opened ? 'Opening' : 'Visit'} ${AUTHOR_URL}\n`);
    return 0;
  }
  if (options.command === 'agent-skill') {
    try {
      runtime.writeStdout(await runtime.readSkill());
      return 0;
    } catch (error) {
      runtime.writeStderr(
        `mfx: unable to read the bundled agent skill: ${runtimeError(error)}\nHelp: run "mfx --help" for all options.\n`
      );
      return 1;
    }
  }
  if (!supportsNode(runtime.nodeVersion)) {
    runtime.writeStderr(`mfx requires Node.js 18.18 or later; found ${runtime.nodeVersion}.\n${HELP_HINT}`);
    return 1;
  }
  try {
    if (options.dryRun) return await dryRun(options, runtime);
    if (options.command === 'serve') {
      await serve(options, runtime);
      return 0;
    }
    const report = await inspect(options, runtime);
    if (options.command === 'graph') {
      runtime.writeStdout(renderGraph(report, options.format));
      const diagnostics = renderDiagnostics(report.diagnostics);
      if (diagnostics.length) runtime.writeStderr(`${diagnostics.join('\n')}\n`);
    } else if (options.command === 'consumers') {
      const consumers = findConsumers(report, options.target!);
      runtime.writeStdout(
        options.json ? `${JSON.stringify(consumers, null, 2)}\n` : renderConsumersText(consumers, report.workspace)
      );
    } else runtime.writeStdout(options.json ? `${JSON.stringify(report, null, 2)}\n` : renderScanText(report));
    if (!hasErrors(report)) return 0;
    runtime.writeStderr(HELP_HINT);
    return 1;
  } catch (error) {
    runtime.writeStderr(`mfx: ${runtimeError(error)}\n${HELP_HINT}`);
    return 1;
  }
}
