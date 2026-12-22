import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { suite, suiteSetup, suiteTeardown, test } from 'mocha';
import { inspectWorkspace } from '../../../cli/workspaceInspector';

suite('inspectWorkspace', () => {
  let directory: string;
  let host: string;

  suiteSetup(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mfx-inspection-'));
    host = path.join(directory, 'host');
    await fs.mkdir(host, { recursive: true });
    await fs.writeFile(
      path.join(host, 'webpack.config.js'),
      "new ModuleFederationPlugin({ name: 'checkout', remotes: { catalog: 'catalog@http://localhost:3001/remoteEntry.js' } });"
    );
    await fs.writeFile(path.join(host, 'mf-manifest.json'), JSON.stringify({ name: 'checkout', id: 'checkout' }));
  });

  suiteTeardown(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  test('returns static configs, local manifests, graph, and network-disabled diagnostics', async () => {
    const report = await inspectWorkspace({
      workspaceRoot: directory,
      roots: [host],
      config: {
        roots: [host],
        manifestSources: [{ kind: 'url', location: 'https://example.test/mf-manifest.json' }]
      }
    });

    assert.equal(report.schemaVersion, 1);
    assert.equal(report.configurations.length, 1);
    assert.equal(report.configurations[0]?.config.name, 'checkout');
    assert.equal(report.manifests.length, 1);
    assert.equal(
      report.graph.nodes.some(node => node.label === 'checkout'),
      true
    );
    assert.equal(
      report.diagnostics.some(item => item.code === 'NETWORK_DISABLED'),
      true
    );
  });

  test('reports config parse, malformed manifest, and graph diagnostics', async () => {
    const diagnosticRoot = path.join(directory, 'diagnostics');
    await fs.mkdir(diagnosticRoot, { recursive: true });
    await fs.writeFile(
      path.join(diagnosticRoot, 'webpack.config.js'),
      "new ModuleFederationPlugin({ name: 'loop', remotes: { loop: 'loop@http://localhost:3001/remoteEntry.js' } });"
    );
    await fs.writeFile(path.join(diagnosticRoot, 'vite.config.js'), 'export default { plugins: [');
    await fs.writeFile(path.join(diagnosticRoot, 'mf-manifest.json'), '{');

    const report = await inspectWorkspace({
      workspaceRoot: directory,
      roots: [diagnosticRoot],
      config: { roots: [diagnosticRoot] }
    });

    assert.deepEqual(
      report.diagnostics.map(item => item.code).sort(),
      ['CONFIG_PARSE_FAILED', 'MALFORMED_JSON', 'self-reference'].sort()
    );
  });

  test('reports a missing root and still inspects the others', async () => {
    const missing = path.join(directory, 'gone');
    const report = await inspectWorkspace({ workspaceRoot: directory, roots: [missing, host] });

    assert.equal(report.configurations.length, 1);
    assert.deepEqual(
      report.diagnostics.map(({ code, severity, path: location }) => ({ code, severity, location })),
      [{ code: 'ROOT_NOT_FOUND', severity: 'error', location: missing }]
    );
  });

  test('scans repeated and overlapping roots once', async () => {
    const report = await inspectWorkspace({ workspaceRoot: directory, roots: [host, `${host}/`, directory] });

    assert.equal(report.roots.length, 2);
    assert.equal(report.configurations.filter(item => item.config.name === 'checkout').length, 1);
    assert.equal(report.manifests.length, 1);
  });

  test('warns about folders without federation files and can skip application source', async () => {
    const empty = path.join(directory, 'empty');
    await fs.mkdir(empty);
    await fs.writeFile(path.join(host, 'app.js'), "import 'catalog/List';");

    const report = await inspectWorkspace({ workspaceRoot: directory, roots: [host, empty], skipSource: true });
    assert.deepEqual(
      report.diagnostics.map(item => [item.code, item.path]),
      [['NO_FEDERATION_FOUND', empty]]
    );
    assert.deepEqual(report.moduleUsages, []);
    assert.equal((await inspectWorkspace({ workspaceRoot: directory, roots: [host] })).moduleUsages.length, 1);
  });
});
