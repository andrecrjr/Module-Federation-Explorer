import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { suite, test } from 'mocha';
import { runMfxCli, type CliRuntime } from '../../../cli/run';
import type { UnifiedRootConfig } from '../../../features/roots/types';
import type { DryRunReport } from '../../../cli/dryRun';
import type { InspectWorkspaceOptions, WorkspaceInspectionReport } from '../../../cli/workspaceInspector';

function createReport(diagnostics: WorkspaceInspectionReport['diagnostics'] = []): WorkspaceInspectionReport {
  return {
    schemaVersion: 1,
    workspace: '/workspace',
    roots: ['/workspace/apps'],
    configurations: [],
    manifests: [],
    moduleUsages: [],
    graph: {
      nodes: [
        { id: 'host', label: 'checkout', type: 'host', configType: 'webpack' },
        { id: 'remote', label: 'catalog', type: 'remote', configType: 'external' }
      ],
      edges: [{ from: 'host', to: 'remote', type: 'consumes', label: 'catalog' }],
      metadata: { totalHosts: 1, totalRemotes: 1, totalSharedDeps: 0, totalExposedModules: 0 }
    },
    diagnostics
  };
}

function createRuntime(
  options: {
    config?: unknown;
    savedConfig?: UnifiedRootConfig | null;
    report?: WorkspaceInspectionReport;
    nodeVersion?: string;
  } = {}
): {
  runtime: CliRuntime;
  stdout: string[];
  stderr: string[];
  requests: InspectWorkspaceOptions[];
  loadedConfigPaths: string[];
  workspaceConfigLoads: string[];
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const requests: InspectWorkspaceOptions[] = [];
  const loadedConfigPaths: string[] = [];
  const workspaceConfigLoads: string[] = [];
  return {
    stdout,
    stderr,
    requests,
    loadedConfigPaths,
    workspaceConfigLoads,
    runtime: {
      cwd: () => '/workspace',
      writeStdout: value => stdout.push(value),
      writeStderr: value => stderr.push(value),
      inspect: async request => {
        requests.push(request);
        return options.report || createReport();
      },
      readConfig: async filePath => {
        loadedConfigPaths.push(filePath);
        return options.config || { roots: ['/workspace/from-file'] };
      },
      loadWorkspaceConfig: async workspaceRoot => {
        workspaceConfigLoads.push(workspaceRoot);
        return options.savedConfig
          ? { config: options.savedConfig, filePath: '/workspace/.vscode/mf-explorer.json' }
          : null;
      },
      readSkill: async () => 'skill contents\n',
      readD3: async () => '',
      startServer: async () => {
        throw new Error('unexpected server start');
      },
      waitForShutdown: async () => undefined,
      openUrl: async () => assert.fail('unexpected browser start'),
      nodeVersion: options.nodeVersion || '22.0.0'
    }
  };
}

suite('mfx CLI runner', () => {
  test('runs the path scan and prints the JSON report', async () => {
    const harness = createRuntime();

    const exitCode = await runMfxCli(['scan', './apps', '--json'], '2.3.1', harness.runtime);

    assert.equal(exitCode, 0);
    assert.deepEqual(harness.requests[0]?.roots, [path.resolve('/workspace', './apps')]);
    assert.deepEqual(harness.workspaceConfigLoads, []);
    assert.equal(JSON.parse(harness.stdout[0]!).schemaVersion, 1);
  });

  test('uses an explicit config before the saved workspace config', async () => {
    const harness = createRuntime({
      config: { roots: ['/workspace/from-file'] },
      savedConfig: { roots: ['/workspace/from-user-store'] }
    });

    assert.equal(await runMfxCli(['scan', '--config', 'roots.json'], '2.3.1', harness.runtime), 0);
    assert.deepEqual(harness.loadedConfigPaths, ['/workspace/roots.json']);
    assert.deepEqual(harness.requests[0]?.roots, ['/workspace/from-file']);
    assert.deepEqual(harness.workspaceConfigLoads, []);
  });

  test('resolves every path and skips saved settings', async () => {
    const harness = createRuntime({ savedConfig: { roots: ['/workspace/saved-host'] } });

    assert.equal(await runMfxCli(['graph', '../shell', '/code/cart'], '2.3.1', harness.runtime), 0);
    assert.deepEqual(harness.requests[0]?.roots, [path.resolve('/workspace', '../shell'), path.resolve('/code/cart')]);
    assert.deepEqual(harness.workspaceConfigLoads, []);
  });

  test('prints consumers as text or JSON and explains unknown remotes', async () => {
    const harness = createRuntime();
    assert.equal(await runMfxCli(['consumers', 'catalog'], '2.3.1', harness.runtime), 1);
    assert.match(harness.stderr.join(''), /Known names: none[\s\S]*agent-skill/);

    const report = createReport();
    const reference = { name: 'checkout', configPath: '/workspace/webpack.config.js' };
    report.moduleUsages = [
      {
        consumer: reference,
        remote: 'catalog',
        module: './List',
        filePath: '/workspace/app.js',
        line: 2,
        kind: 'import'
      }
    ];
    const found = createRuntime({ report });
    assert.equal(await runMfxCli(['consumers', 'catalog/List', '--json'], '2.3.1', found.runtime), 0);
    assert.equal((JSON.parse(found.stdout.join('')) as { consumers: unknown[] }).consumers.length, 1);
    assert.equal(await runMfxCli(['consumers', 'catalog'], '2.3.1', found.runtime), 0);
    assert.match(found.stdout.join(''), /app\.js:2 \.\/List/);
  });

  test('checks settings on a dry run without network, source, or server access', async () => {
    const report = createReport([
      { category: 'manifest', code: 'NETWORK_DISABLED', severity: 'warning', message: 'skipped' }
    ]);
    const config = { name: 'checkout', remotes: [{ name: 'catalog' }], exposes: [{ name: './Cart' }] };
    report.roots = ['/workspace/apps'];
    report.configurations = [
      { rootPath: '/workspace/apps', filePath: '/workspace/apps/a.js', type: 'webpack', config: config as never }
    ];
    const savedConfig = {
      roots: ['/workspace/apps'],
      manifestSources: [{ kind: 'url' as const, location: 'https://user:secret@example.test/mf-manifest.json' }]
    };
    const harness = createRuntime({ report, savedConfig });

    const args = ['serve', '--allow-network', '--dry-run'];
    assert.equal(await runMfxCli([...args, '--json'], '2.3.1', harness.runtime), 0);
    assert.equal(harness.requests[0]?.allowNetwork, false);
    assert.equal(harness.requests[0]?.skipSource, true);
    const result = JSON.parse(harness.stdout.join('')) as DryRunReport;
    assert.equal(result.ok, true);
    assert.deepEqual(result.settings, {
      source: 'saved-settings',
      filePath: '/workspace/.vscode/mf-explorer.json'
    });
    assert.deepEqual(result.unlinkedRemotes, [{ remote: 'catalog', consumers: ['checkout'] }]);
    assert.deepEqual(result.networkSources, ['https://REDACTED@example.test/mf-manifest.json']);
    assert.deepEqual(result.problems, []);

    assert.equal(await runMfxCli(args, '2.3.1', harness.runtime), 0);
    assert.match(
      harness.stdout.join(''),
      /serve: ready[\s\S]*checkout \(webpack\) · consumes: catalog · exposes: \.\/Cart[\s\S]*catalog · used by checkout/
    );
  });

  test('fails a dry run when nothing was found, a target is unknown, or settings do not apply', async () => {
    const harness = createRuntime({ config: { schemaVersion: 1, workspaces: {} } });

    assert.equal(
      await runMfxCli(['consumers', 'nope', '--config', 'mfx.json', '--dry-run'], '2.3.1', harness.runtime),
      1
    );
    assert.match(harness.stdout.join(''), /needs attention[\s\S]*SETTINGS_NOT_APPLIED[\s\S]*UNKNOWN_TARGET/);
    assert.match(harness.stderr.join(''), /--dry-run/);
  });

  test('prints support links and versions without opening or sending anything', async () => {
    const harness = createRuntime();
    assert.equal(await runMfxCli(['problem'], '2.3.1', harness.runtime), 0);
    const output = harness.stdout.join('');
    assert.match(output, /https:\/\/github\.com\/andrecrjr\/module-federation-explorer\/issues\/new\n/);
    assert.match(output, /https:\/\/ac-jr\.com\n/);
    assert.match(output, /mfx 2\.3\.1 · Node\.js 22\.0\.0/);
    assert.deepEqual(harness.requests, []);
    assert.equal(await runMfxCli(['problem', '--json'], '2.3.1', createRuntime().runtime), 2);
  });

  test('opens the author website and always prints its address', async () => {
    for (const [opened, expected] of [
      [true, 'Opening https://ac-jr.com\n'],
      [false, 'Visit https://ac-jr.com\n']
    ] as const) {
      const harness = createRuntime();
      const urls: string[] = [];
      harness.runtime.openUrl = async url => {
        urls.push(url);
        return opened;
      };
      assert.equal(await runMfxCli(['about-acjr'], '2.3.1', harness.runtime), 0);
      assert.deepEqual(urls, ['https://ac-jr.com']);
      assert.equal(harness.stdout.join(''), expected);
      assert.deepEqual(harness.requests, []);
    }
    assert.equal(await runMfxCli(['about-acjr', './apps'], '2.3.1', createRuntime().runtime), 2);
  });

  test('combines an explicit path with settings from --config', async () => {
    const config = { roots: ['/workspace/apps'], rootConfigs: { '/workspace/apps': { startCommand: 'npm start' } } };
    const harness = createRuntime({ config });

    assert.equal(await runMfxCli(['scan', './apps', '--config', 'roots.json'], '2.3.1', harness.runtime), 0);
    assert.deepEqual(harness.loadedConfigPaths, ['/workspace/roots.json']);
    assert.deepEqual(harness.requests[0]?.roots, [path.resolve('/workspace', './apps')]);
    assert.deepEqual(harness.requests[0]?.config, config);
  });

  test('encodes Mermaid syntax characters in quoted labels', async () => {
    const report = createReport();
    report.graph.edges[0]!.label = 'promise new Promise(r => a || "b")';
    const harness = createRuntime({ report });

    assert.equal(await runMfxCli(['graph', '--format', 'mermaid'], '2.3.1', harness.runtime), 0);
    assert.ok(harness.stdout[0]!.includes('-->|"promise new Promise(r =#62; a || #34;b#34;)"|'));
    assert.deepEqual(harness.stderr, []);
  });

  test('uses saved roots and prints the concise text summary by default', async () => {
    const harness = createRuntime({ savedConfig: { roots: ['/workspace/saved-host'] } });

    assert.equal(await runMfxCli([], '2.3.1', harness.runtime), 0);
    assert.deepEqual(harness.workspaceConfigLoads, ['/workspace']);
    assert.deepEqual(harness.requests[0]?.roots, ['/workspace/saved-host']);
    assert.match(harness.stdout[0]!, /Configurations: 0 · Manifests: 0/);
  });

  test('renders graph output as Mermaid and returns failure for error diagnostics', async () => {
    const harness = createRuntime({
      report: createReport([
        { category: 'configuration', code: 'CONFIG_PARSE_FAILED', severity: 'error', message: 'invalid config' }
      ])
    });

    assert.equal(await runMfxCli(['graph', '--format', 'mermaid'], '2.3.1', harness.runtime), 1);
    assert.match(harness.stdout[0]!, /flowchart LR/);
    assert.match(harness.stdout[0]!, /node_0 -->\|"catalog"\| node_1/);
    assert.match(harness.stderr[0]!, /ERROR CONFIG_PARSE_FAILED: invalid config/);
  });

  test('handles help, version, and the bundled skill without scanning', async () => {
    const harness = createRuntime();

    assert.equal(await runMfxCli(['--help'], '2.3.1', harness.runtime), 0);
    assert.match(harness.stdout[0]!, /Usage:/);
    assert.equal(await runMfxCli(['--version'], '2.3.1', harness.runtime), 0);
    assert.equal(harness.stdout[1], 'mfx 2.3.1\n');
    assert.equal(await runMfxCli(['agent-skill'], '2.3.1', harness.runtime), 0);
    assert.equal(harness.stdout[2], 'skill contents\n');
    assert.deepEqual(harness.requests, []);
  });

  test('reports invalid arguments, unsupported Node versions, and scan failures', async () => {
    const invalidArguments = createRuntime();
    assert.equal(await runMfxCli(['graph', '--format', 'xml'], '2.3.1', invalidArguments.runtime), 2);
    assert.match(invalidArguments.stderr[0]!, /json or mermaid/);

    const unsupportedNode = createRuntime({ nodeVersion: '18.17.1' });
    assert.equal(await runMfxCli(['scan'], '2.3.1', unsupportedNode.runtime), 1);
    assert.match(unsupportedNode.stderr[0]!, /Node\.js 18\.18 or later/);

    const failedScan = createRuntime();
    failedScan.runtime.inspect = async () => {
      throw new Error('scan failed');
    };
    assert.equal(await runMfxCli(['scan'], '2.3.1', failedScan.runtime), 1);
    assert.match(failedScan.stderr[0]!, /scan failed/);
  });

  test('points every failure to the agent skill and help without touching stdout', async () => {
    const usageError = createRuntime();
    await runMfxCli(['--unknown'], '2.3.1', usageError.runtime);

    const failedScan = createRuntime();
    failedScan.runtime.inspect = async () => {
      throw new Error('scan failed');
    };
    await runMfxCli(['scan'], '2.3.1', failedScan.runtime);

    const oldNode = createRuntime({ nodeVersion: '16.0.0' });
    await runMfxCli(['scan'], '2.3.1', oldNode.runtime);

    const errorReport = createRuntime({
      report: createReport([
        { category: 'configuration', code: 'CONFIG_PARSE_FAILED', severity: 'error', message: 'invalid config' }
      ])
    });
    await runMfxCli(['scan', '--json'], '2.3.1', errorReport.runtime);
    assert.equal(JSON.parse(errorReport.stdout.join('')).schemaVersion, 1);

    for (const { stderr } of [usageError, failedScan, oldNode, errorReport]) {
      assert.match(stderr.join(''), /mfx agent-skill/);
      assert.match(stderr.join(''), /mfx --help/);
    }

    const success = createRuntime();
    await runMfxCli(['scan'], '2.3.1', success.runtime);
    assert.deepEqual(success.stderr, []);
  });

  test('serves redacted reports until shutdown and then closes the server', async () => {
    const report = createReport();
    report.graph.nodes[1]!.url = 'catalog@https://user:secret@cdn.test/remoteEntry.js';
    const harness = createRuntime({ report });
    const events: string[] = [];
    harness.runtime.startServer = async options => {
      events.push(`start ${options.port}`);
      assert.equal(JSON.stringify(await options.inspect()).includes('secret'), false);
      return {
        url: 'http://127.0.0.1:5000',
        close: async () => {
          events.push('close');
        }
      };
    };
    harness.runtime.waitForShutdown = async () => {
      events.push('shutdown');
    };

    assert.equal(await runMfxCli(['serve', '--port', '5000'], '2.3.1', harness.runtime), 0);
    assert.deepEqual(events, ['start 5000', 'shutdown', 'close']);
    assert.match(harness.stdout[0]!, /Serving http:\/\/127\.0\.0\.1:5000/);
    assert.equal(harness.requests.length, 2);
  });
});
