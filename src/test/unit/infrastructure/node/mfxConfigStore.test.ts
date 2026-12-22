import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { suite, suiteSetup, suiteTeardown, test } from 'mocha';
import {
  MfxConfigStore,
  parseWorkspaceConfigFile,
  resolveMfxConfigPath
} from '../../../../infrastructure/node/mfxConfigStore';

suite('MfxConfigStore', () => {
  let directory: string;

  suiteSetup(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mfx-config-'));
  });

  suiteTeardown(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  test('resolves the user config path for Linux, macOS, and Windows', () => {
    assert.equal(
      resolveMfxConfigPath({ platform: 'linux', homeDirectory: '/home/user', environment: {} }),
      '/home/user/.config/mfx/mfx.json'
    );
    assert.equal(
      resolveMfxConfigPath({
        platform: 'linux',
        homeDirectory: '/home/user',
        environment: { XDG_CONFIG_HOME: '/tmp/config' }
      }),
      '/tmp/config/mfx/mfx.json'
    );
    assert.equal(
      resolveMfxConfigPath({ platform: 'darwin', homeDirectory: '/Users/user', environment: {} }),
      '/Users/user/Library/Application Support/mfx/mfx.json'
    );
    assert.equal(
      resolveMfxConfigPath({
        platform: 'win32',
        homeDirectory: 'C:\\Users\\user',
        environment: { APPDATA: 'C:\\AppData\\Roaming' }
      }),
      'C:\\AppData\\Roaming\\mfx\\mfx.json'
    );
  });

  test('reads live extension configuration without writing any file', async () => {
    const workspace = path.join(directory, 'migration');
    const oldPath = path.join(workspace, '.vscode', 'mf-explorer.json');
    const userConfigPath = path.join(directory, 'user', 'mfx.json');
    const oldConfig = {
      roots: [path.join(workspace, 'host')],
      manifestSources: [{ kind: 'local', location: path.join(workspace, 'host', 'mf-manifest.json') }],
      rootConfigs: { [path.join(workspace, 'host')]: { startCommand: 'npm run dev' } }
    };
    await fs.mkdir(path.dirname(oldPath), { recursive: true });
    await fs.writeFile(oldPath, JSON.stringify(oldConfig));

    const store = new MfxConfigStore(userConfigPath);
    assert.deepEqual((await store.loadWorkspace(workspace))?.config, oldConfig);
    assert.deepEqual(JSON.parse(await fs.readFile(oldPath, 'utf8')), oldConfig);
    await assert.rejects(fs.access(userConfigPath));

    const updatedConfig = { ...oldConfig, roots: [...oldConfig.roots, path.join(workspace, 'remote')] };
    await fs.writeFile(oldPath, JSON.stringify(updatedConfig));
    assert.deepEqual((await store.loadWorkspace(workspace))?.config, updatedConfig);
  });

  test('keeps workspaces isolated and gives a saved mfx entry priority over legacy files', async () => {
    const workspace = path.join(directory, 'priority');
    const oldPath = path.join(workspace, '.vscode', 'mf-explorer.json');
    const userConfigPath = path.join(directory, 'priority-user', 'mfx.json');
    const savedConfig = { roots: [path.join(workspace, 'saved-host')] };
    await fs.mkdir(path.dirname(oldPath), { recursive: true });
    await fs.writeFile(oldPath, JSON.stringify({ roots: [path.join(workspace, 'legacy-host')] }));

    const store = new MfxConfigStore(userConfigPath);
    await fs.mkdir(path.dirname(userConfigPath), { recursive: true });
    await fs.writeFile(
      userConfigPath,
      JSON.stringify({ schemaVersion: 1, workspaces: { [path.resolve(workspace)]: savedConfig } })
    );

    assert.deepEqual((await store.loadWorkspace(workspace))?.config, savedConfig);
    assert.equal(await store.loadWorkspace(path.join(directory, 'other')), null);
  });

  test('rejects malformed user and extension settings instead of ignoring them', async () => {
    const workspace = path.join(directory, 'malformed');
    const extensionPath = path.join(workspace, '.vscode', 'mf-explorer.json');
    const userConfigPath = path.join(directory, 'malformed-user.json');
    await fs.mkdir(path.dirname(extensionPath), { recursive: true });
    await fs.writeFile(extensionPath, JSON.stringify({ roots: 'host' }));
    const store = new MfxConfigStore(userConfigPath);

    await assert.rejects(store.loadWorkspace(workspace), /Unsupported extension configuration format/);
    await fs.writeFile(userConfigPath, JSON.stringify({ schemaVersion: 2, workspaces: {} }));
    await assert.rejects(store.loadWorkspace(workspace), /expected schemaVersion 1/);
    await fs.writeFile(userConfigPath, JSON.stringify({ schemaVersion: 1, workspaces: { [workspace]: {} } }));
    await assert.rejects(store.loadWorkspace(workspace), /Invalid workspace configuration/);
  });

  test('selects the workspace entry from an explicit mfx.json file', () => {
    const config = { roots: ['/workspace/host'] };
    const userConfig = { schemaVersion: 1, workspaces: { '/workspace': config } };

    assert.deepEqual(parseWorkspaceConfigFile(userConfig, '/workspace'), config);
    assert.equal(parseWorkspaceConfigFile(userConfig, '/other'), null);
    assert.deepEqual(parseWorkspaceConfigFile(config, '/workspace'), config);
    assert.throws(() => parseWorkspaceConfigFile('invalid', '/workspace'), /Unsupported workspace configuration/);
  });
});
