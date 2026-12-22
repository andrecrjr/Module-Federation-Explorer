import { spawn } from 'node:child_process';

/** Command that opens a URL in the default browser of each platform. */
export function openUrlCommand(url: string, platform: string = process.platform): [string, string[]] {
  if (platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]];
  return [platform === 'darwin' ? 'open' : 'xdg-open', [url]];
}

/** Opens a URL without waiting for the browser. Resolves to false when no browser could be started. */
export function openUrl(url: string, [command, args] = openUrlCommand(url)): Promise<boolean> {
  return new Promise(resolve => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore' });
    child.once('error', () => resolve(false));
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
  });
}
