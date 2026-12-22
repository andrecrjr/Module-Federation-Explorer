import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { suite, suiteSetup, suiteTeardown, test } from 'mocha';
import { NodeWorkspaceFileDiscovery } from '../../../../infrastructure/node/workspaceFileDiscovery';

suite('NodeWorkspaceFileDiscovery', () => {
  let directory: string;

  suiteSetup(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mfx-discovery-'));
    await fs.mkdir(path.join(directory, 'apps', 'host'), { recursive: true });
    await fs.mkdir(path.join(directory, 'node_modules', 'fixture'), { recursive: true });
    await fs.mkdir(path.join(directory, '.git', 'fixtures'), { recursive: true });
    await fs.writeFile(path.join(directory, 'apps', 'host', 'webpack.config.ts'), '');
    await fs.writeFile(path.join(directory, 'node_modules', 'fixture', 'webpack.config.js'), '');
    await fs.writeFile(path.join(directory, '.git', 'fixtures', 'vite.config.js'), '');
  });

  suiteTeardown(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  test('finds supported files recursively and skips dependency and git folders', async () => {
    const files = await new NodeWorkspaceFileDiscovery().findFiles(
      directory,
      '**/{webpack.config.js,webpack.config.ts}',
      '**/node_modules/**'
    );

    assert.deepEqual(files, [path.join(directory, 'apps', 'host', 'webpack.config.ts')]);
  });

  test('records an unreadable directory instead of failing', async () => {
    const missing = path.join(directory, 'missing');
    const discovery = new NodeWorkspaceFileDiscovery();

    assert.deepEqual(await discovery.findFiles(missing, '**/mf-manifest.json', '**/node_modules/**'), []);
    assert.deepEqual([...discovery.unreadableDirectories.keys()], [missing]);
  });

  test('keeps scanning past a directory without read permission', async function () {
    if (process.platform === 'win32' || process.getuid?.() === 0) return this.skip();
    const locked = path.join(directory, 'apps', 'a-locked');
    await fs.mkdir(locked, { mode: 0o000 });
    try {
      const discovery = new NodeWorkspaceFileDiscovery();
      const files = await discovery.findFiles(directory, '**/{webpack.config.ts}', '**/node_modules/**');
      assert.equal(files.length, 1);
      assert.deepEqual([...discovery.unreadableDirectories.keys()], [locked]);
    } finally {
      await fs.chmod(locked, 0o755);
    }
  });
});
