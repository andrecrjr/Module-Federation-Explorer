export type MfxCommand =
  | 'scan'
  | 'graph'
  | 'consumers'
  | 'serve'
  | 'agent-skill'
  | 'about-acjr'
  | 'problem'
  | 'help'
  | 'version';
export type GraphFormat = 'json' | 'mermaid';

export interface MfxArguments {
  command: MfxCommand;
  /** Folders to scan together, such as the repositories of a polyrepo. */
  paths?: string[];
  /** Remote or `remote/module` queried by consumers. */
  target?: string;
  configPath?: string;
  allowNetwork: boolean;
  json?: boolean;
  /** Report what the command would read, without running it. */
  dryRun?: boolean;
  format: GraphFormat;
  port?: number;
}

const COMMANDS = new Set<MfxCommand>([
  'scan',
  'graph',
  'consumers',
  'serve',
  'agent-skill',
  'about-acjr',
  'problem',
  'help',
  'version'
]);

const COMMANDS_WITHOUT_ARGUMENTS = new Set<MfxCommand>(['help', 'version', 'agent-skill', 'about-acjr', 'problem']);

export function parseCliArguments(args: readonly string[]): MfxArguments {
  let command: MfxCommand = 'scan';
  let index = 0;
  if (args[0] && COMMANDS.has(args[0] as MfxCommand)) {
    command = args[0] as MfxCommand;
    index = 1;
  }
  if (args.includes('--help') || args.includes('-h')) command = 'help';
  if (args.includes('--version') || args.includes('-V')) command = 'version';
  if (COMMANDS_WITHOUT_ARGUMENTS.has(command)) {
    const remaining = args.slice(index).filter(argument => !['--help', '-h', '--version', '-V'].includes(argument));
    if (remaining.length > 0) {
      throw new Error(`${command} does not accept options or paths.`);
    }
    return { command, allowNetwork: false, format: 'json' };
  }

  const paths: string[] = [];
  let configPath: string | undefined;
  let json: boolean | undefined;
  let allowNetwork = false;
  let dryRun = false;
  let format: GraphFormat | undefined;
  let port: number | undefined;
  for (; index < args.length; index++) {
    const argument = args[index]!;
    if (argument === '--allow-network') {
      allowNetwork = true;
    } else if (argument === '--dry-run') {
      dryRun = true;
    } else if (argument === '--json') {
      json = true;
    } else if (argument === '--config') {
      if (configPath) throw new Error('--config can only be supplied once.');
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new Error('--config requires a file path.');
      configPath = value;
    } else if (argument === '--format') {
      const value = args[++index];
      if (value !== 'json' && value !== 'mermaid') throw new Error('--format expects json or mermaid.');
      format = value;
    } else if (argument === '--port') {
      const value = args[++index];
      port = value && /^\d{1,5}$/.test(value) ? Number(value) : NaN;
      if (!(port <= 65535)) throw new Error('--port expects a number from 0 to 65535.');
    } else if (argument.startsWith('-')) {
      throw new Error(`Unknown option: ${argument}`);
    } else {
      paths.push(argument);
    }
  }
  if (format && command !== 'graph') throw new Error('--format is only supported by graph.');
  if (format === 'mermaid' && json && !dryRun) throw new Error('--json cannot be combined with --format mermaid.');
  if (port !== undefined && command !== 'serve') throw new Error('--port is only supported by serve.');
  if (json && command === 'serve' && !dryRun) throw new Error('--json is not supported by serve; use /api/report.');
  const target = command === 'consumers' ? paths.shift() : undefined;
  if (command === 'consumers' && !target) throw new Error('consumers requires a remote or remote/module.');
  return {
    command,
    ...(target ? { target } : {}),
    ...(paths.length ? { paths } : {}),
    ...(configPath ? { configPath } : {}),
    ...(json ? { json } : {}),
    ...(dryRun ? { dryRun } : {}),
    ...(port !== undefined ? { port } : {}),
    allowNetwork,
    format: format ?? 'json'
  };
}
