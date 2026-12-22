import * as http from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { escapeHtml, renderGraphPage } from '../features/graph/webview/graphPage';
import type { WorkspaceInspectionReport } from './workspaceInspector';

/** The server is only reachable from this machine. */
export const SERVER_HOST = '127.0.0.1';
export const DEFAULT_SERVER_PORT = 4870;

const D3_PATH = '/assets/d3.min.js';
const CONTENT_SECURITY_POLICY =
  "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const PAGE_STYLES = `
        :root {
            color-scheme: dark;
            --vscode-font-family: system-ui, sans-serif;
            --vscode-editor-background: #1e1e1e;
            --vscode-editor-foreground: #d4d4d4;
            --vscode-editor-widget-background: #252526;
            --vscode-widget-border: #454545;
            --vscode-textLink-foreground: #4daafc;
            --vscode-button-background: #0e639c;
            --vscode-button-foreground: #ffffff;
            --vscode-button-hoverBackground: #1177bb;
            --vscode-errorForeground: #f48771;
            --vscode-descriptionForeground: #a0a0a0;
        }
        .diagnostics {
            position: absolute; bottom: 20px; right: 20px; max-width: 420px; max-height: 40vh; overflow: auto;
            background: var(--vscode-editor-widget-background); color: var(--vscode-editor-foreground);
            border: 1px solid var(--vscode-widget-border); border-radius: 6px; padding: 10px;
            font: 12px var(--vscode-font-family); overflow-wrap: anywhere;
        }
        .diagnostics summary { cursor: pointer; font-weight: 600; }
        .diagnostics ul { margin: 8px 0 0; padding-left: 18px; }
        .diagnostics li { margin-bottom: 6px; }`;

export interface GraphServerOptions {
  port: number;
  /** Called for every page or API request, so responses always reflect the files on disk. */
  inspect(): Promise<WorkspaceInspectionReport>;
  readD3(): Promise<string>;
}

export interface GraphServer {
  url: string;
  close(): Promise<void>;
}

function renderDiagnosticsPanel(report: WorkspaceInspectionReport): string {
  if (!report.diagnostics.length) return '';
  const items = report.diagnostics.map(item => {
    const location = item.path ? ` ${item.path}` : '';
    return `<li>${escapeHtml(`${item.severity.toUpperCase()} ${item.code}${location}: ${item.message}`)}</li>`;
  });
  return `<details class="diagnostics"><summary>Diagnostics (${items.length})</summary><ul>${items.join('')}</ul></details>`;
}

export function renderServerPage(report: WorkspaceInspectionReport): string {
  return renderGraphPage({
    graph: report.graph,
    contentSecurityPolicy: CONTENT_SECURITY_POLICY,
    d3Sources: [D3_PATH],
    extraStyles: PAGE_STYLES,
    extraBody: renderDiagnosticsPanel(report)
  });
}

/** Rejects names that merely resolve to this machine, which blocks DNS rebinding from other websites. */
function isLocalHostHeader(host: string | undefined, port: number): boolean {
  return host === `${SERVER_HOST}:${port}` || host === `localhost:${port}` || (port === 80 && host === 'localhost');
}

function send(response: http.ServerResponse, status: number, contentType: string, body: string): void {
  response.writeHead(status, {
    'content-type': `${contentType}; charset=utf-8`,
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'cross-origin-resource-policy': 'same-origin'
  });
  response.end(body);
}

function sendJson(response: http.ServerResponse, status: number, value: unknown): void {
  send(response, status, 'application/json', `${JSON.stringify(value, null, 2)}\n`);
}

/** Starts the read-only local server used by `mfx serve`. */
export async function startGraphServer(options: GraphServerOptions): Promise<GraphServer> {
  let pending: Promise<WorkspaceInspectionReport> | undefined;
  let port = options.port;
  // Requests that arrive during a scan share its result.
  const inspect = (): Promise<WorkspaceInspectionReport> => {
    pending ??= options.inspect().finally(() => {
      pending = undefined;
    });
    return pending;
  };

  const handle = async (request: http.IncomingMessage, response: http.ServerResponse): Promise<void> => {
    if (!isLocalHostHeader(request.headers.host, port)) {
      sendJson(response, 403, { error: 'Only local requests are accepted.' });
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('allow', 'GET, HEAD');
      sendJson(response, 405, { error: 'This server is read-only.' });
      return;
    }
    switch ((request.url || '/').split('?')[0]) {
      case '/':
        send(response, 200, 'text/html', renderServerPage(await inspect()));
        break;
      case '/api/report':
        sendJson(response, 200, await inspect());
        break;
      case '/api/graph':
        sendJson(response, 200, (await inspect()).graph);
        break;
      case D3_PATH:
        send(response, 200, 'text/javascript', await options.readD3());
        break;
      default:
        sendJson(response, 404, { error: 'Not found. Available: /, /api/report, /api/graph' });
    }
  };

  const server = http.createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (response.headersSent) response.destroy();
      else sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
    });
  });
  const sockets = new Set<Socket>();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'EADDRINUSE'
          ? new Error(`Port ${options.port} is already in use; choose another with --port.`)
          : error
      );
    });
    server.listen(options.port, SERVER_HOST, resolve);
  });
  port = (server.address() as AddressInfo).port;

  return {
    url: `http://${SERVER_HOST}:${port}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close(error => (error ? reject(error) : resolve()));
        // Browsers keep idle connections open, which would otherwise delay shutdown.
        for (const socket of sockets) socket.destroy();
      })
  };
}
