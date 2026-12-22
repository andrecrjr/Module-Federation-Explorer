import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { suite, test } from 'mocha';
import { runMfxCli, type CliRuntime } from '../../../cli/run';
import { inspectWorkspace } from '../../../cli/workspaceInspector';
import { MfxConfigStore } from '../../../infrastructure/node/mfxConfigStore';
import type { DryRunReport } from '../../../cli/dryRun';

suite('Dry run', () => {
  test('uses the settings saved by the extension and explains what needs attention', async () => {
    const workspace = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mfx-dry-run-')));
    try {
      const shell = path.join(workspace, 'shell');
      const settings = path.join(workspace, '.vscode/mf-explorer.json');
      await fs.mkdir(shell);
      await fs.mkdir(path.dirname(settings));
      await fs.writeFile(
        path.join(shell, 'webpack.config.js'),
        "new ModuleFederationPlugin({ name: getName(), remotes: { cart: 'cart@http://a.test/r.js' } });"
      );
      await fs.writeFile(
        settings,
        JSON.stringify({
          roots: [shell],
          manifestSources: [{ kind: 'url', location: 'https://example.invalid/mf-manifest.json' }]
        })
      );
      const run = async (...args: string[]): Promise<{ code: number; output: string }> => {
        let output = '';
        const store = new MfxConfigStore(path.join(workspace, 'missing-mfx.json'));
        const unexpected = (): never => assert.fail('a dry run must not use this');
        const runtime: CliRuntime = {
          cwd: () => workspace,
          writeStdout: value => void (output += value),
          writeStderr: () => undefined,
          inspect: inspectWorkspace,
          loadWorkspaceConfig: root => store.loadWorkspace(root),
          readConfig: unexpected,
          readSkill: unexpected,
          readD3: unexpected,
          startServer: unexpected,
          waitForShutdown: unexpected,
          openUrl: unexpected,
          nodeVersion: '22.0.0'
        };
        return { code: await runMfxCli(['scan', '--dry-run', ...args], '2.3.1', runtime), output };
      };

      const text = await run();
      assert.equal(text.code, 0);
      assert.match(text.output, /Settings: saved workspace settings \(.*mf-explorer\.json\)/);
      assert.match(text.output, /\(no static name\) \(webpack\) · consumes: cart · exposes: none/);
      assert.match(text.output, /not fetched in a dry run: https:\/\/example\.invalid/);
      assert.match(text.output, /WARNING missing-config-name/);

      const report = JSON.parse((await run('--json')).output) as DryRunReport;
      assert.equal(report.settings.filePath, settings);
      assert.deepEqual(
        report.problems.map(item => item.code),
        ['missing-config-name', 'NETWORK_DISABLED']
      );
    } finally {
      await fs.rm(workspace, { recursive: true, force: true });
    }
  });
});
