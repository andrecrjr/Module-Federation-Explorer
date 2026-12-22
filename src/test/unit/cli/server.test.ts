import * as assert from 'node:assert/strict';
import * as http from 'node:http';
import { suite, teardown, test } from 'mocha';
import { startGraphServer, type GraphServer } from '../../../cli/server';
import type { WorkspaceInspectionReport } from '../../../cli/workspaceInspector';

function createReport(name = 'checkout'): WorkspaceInspectionReport {
  return {
    schemaVersion: 1,
    workspace: '/workspace',
    roots: ['/workspace'],
    configurations: [],
    manifests: [],
    moduleUsages: [],
    graph: {
      nodes: [{ id: 'host', label: name, type: 'host', configType: 'webpack' }],
      edges: [],
      metadata: { totalHosts: 1, totalRemotes: 0, totalSharedDeps: 0, totalExposedModules: 0 }
    },
    diagnostics: [
      { category: 'configuration', code: 'CONFIG_PARSE_FAILED', severity: 'error', message: '<img src=x onerror=1>' }
    ]
  };
}

interface Reply {
  status: number | undefined;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function request(url: string, options: http.RequestOptions = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const outgoing = http.request(url, { agent: false, ...options }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk: string) => (body += chunk));
      response.once('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    outgoing.once('error', reject);
    outgoing.end();
  });
}

suite('mfx serve', () => {
  let server: GraphServer | undefined;

  teardown(async () => {
    await server?.close();
    server = undefined;
  });

  const start = async (inspect = async () => createReport()): Promise<string> => {
    server = await startGraphServer({ port: 0, inspect, readD3: async () => 'window.d3 = {};' });
    return server.url;
  };

  test('serves the page, D3, report, and graph on the loopback address', async () => {
    const url = await start();
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);

    const page = await request(`${url}/`);
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'] || '', /text\/html/);
    assert.match(page.body, /"label":"checkout"/);
    assert.match(page.body, /Diagnostics \(1\)/);
    assert.equal(page.body.includes('<img src=x'), false);
    assert.equal(page.body.includes('unpkg.com'), false);

    assert.equal((await request(`${url}/assets/d3.min.js`)).body, 'window.d3 = {};');
    assert.equal(JSON.parse((await request(`${url}/api/report`)).body).schemaVersion, 1);
    assert.equal(JSON.parse((await request(`${url}/api/graph`)).body).nodes[0].label, 'checkout');
  });

  test('rejects foreign host names, writes, and unknown paths', async () => {
    const url = await start();

    assert.equal((await request(`${url}/api/report`, { headers: { host: 'attacker.test' } })).status, 403);
    assert.equal((await request(`${url}/`, { method: 'POST' })).status, 405);
    const missing = await request(`${url}/../package.json`);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers['access-control-allow-origin'], undefined);
  });

  test('scans again for each request and shares a scan between simultaneous ones', async () => {
    let scans = 0;
    const url = await start(async () => {
      scans++;
      await new Promise(resolve => setTimeout(resolve, 50));
      return createReport(`app-${scans}`);
    });

    await Promise.all([request(`${url}/api/graph`), request(`${url}/api/report`)]);
    assert.equal(scans, 1);
    assert.match((await request(`${url}/api/graph`)).body, /app-2/);
  });

  test('reports scan failures and keeps running', async () => {
    let fail = true;
    const url = await start(async () => {
      if (fail) throw new Error('scan failed');
      return createReport();
    });

    const failed = await request(`${url}/api/report`);
    assert.equal(failed.status, 500);
    assert.match(failed.body, /scan failed/);
    fail = false;
    assert.equal((await request(`${url}/api/report`)).status, 200);
  });

  test('explains when the port is already in use', async () => {
    const url = await start();

    await assert.rejects(
      startGraphServer({
        port: Number(new URL(url).port),
        inspect: async () => createReport(),
        readD3: async () => ''
      }),
      /already in use; choose another with --port/
    );
  });
});
