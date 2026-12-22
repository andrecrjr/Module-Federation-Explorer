import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { setup, suite, teardown, test } from 'mocha';
import { inspectWorkspace, type WorkspaceInspectionReport } from '../../../cli/workspaceInspector';

suite('Imported federation options', () => {
  let directory: string;

  setup(async () => {
    directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'mfx-imported-')));
  });

  teardown(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  async function scan(files: Record<string, string>): Promise<WorkspaceInspectionReport> {
    for (const [name, content] of Object.entries(files)) {
      const filePath = path.join(directory, name);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, content);
    }
    return inspectWorkspace({ workspaceRoot: directory, roots: [directory] });
  }

  const summary = ({ configurations }: WorkspaceInspectionReport) =>
    configurations.map(({ filePath, type, config }) => ({
      file: path.relative(directory, filePath),
      type,
      name: config.name,
      remotes: config.remotes.map(({ name, url }) => `${name}=${url}`),
      exposes: config.exposes.map(({ name }) => name)
    }));

  test('follows ES module, CommonJS, TypeScript, and JSON imports', async () => {
    const report = await scan({
      'a/webpack.config.js': "const options = require('./mf'); plugins = [new ModuleFederationPlugin(options)];",
      'a/mf.js': "module.exports = { name: require('./package.json').name, remotes: { b: 'b@http://b.test/r.js' } };",
      'a/package.json': '{ "name": "from_package" }',
      'b/rsbuild.config.ts':
        "import { options as mf } from './config/index.js'; export default defineConfig({ moduleFederation: { options: mf } });",
      'b/config/index.ts': "export const options = { name: 'b', exposes: { './B': './B' } } satisfies Options;",
      'c/vite.config.mts':
        "import mf from './mf.mjs'; export default defineConfig({ plugins: [react(), federation(mf)] });",
      'c/mf.mjs': "const mf = { name: 'c', exposes: { './C': './C' } }; export default mf;",
      'd/rsbuild.config.js':
        "import * as all from '../shared'; export default { plugins: [pluginModuleFederation(all.d)] };",
      'shared/index.cjs': "exports.d = { name: 'd', remotes: { c: 'c@http://c.test/r.js' } };"
    });

    assert.deepEqual(summary(report), [
      {
        file: 'a/webpack.config.js',
        type: 'webpack',
        name: 'from_package',
        remotes: ['b=http://b.test/r.js'],
        exposes: []
      },
      { file: 'c/vite.config.mts', type: 'vite', name: 'c', remotes: [], exposes: ['./C'] },
      { file: 'b/rsbuild.config.ts', type: 'rsbuild', name: 'b', remotes: [], exposes: ['./B'] },
      { file: 'd/rsbuild.config.js', type: 'rsbuild', name: 'd', remotes: ['c=http://c.test/r.js'], exposes: [] }
    ]);
    assert.equal(report.configurations[0]?.config.optionsPath, path.join(directory, 'a/mf.js'));
    assert.deepEqual(report.diagnostics, []);
  });

  test('reads spreads, destructuring, members, functions, and joined strings', async () => {
    const report = await scan({
      'webpack.config.js': `
        const { apps: { cart }, ...rest } = require('./shared');
        const { base, federation } = require('./shared');
        const prefix = 'she' + 'll';
        const key = './Extra';
        module.exports = { plugins: [new ModuleFederationPlugin({
          ...base,
          name: \`\${prefix}_app\`,
          remotes: { ...federation({ url: 'http://cart.test' }).remotes, port: 'port@http://localhost:' + cart.port + '/r.js' },
          exposes: { ...base.exposes, [key]: cart['file'] }
        })] };`,
      'shared.js': `
        const base = { name: 'base', exposes: { './Base': './Base' }, shared: ['react', ...['vue']] };
        function federation(options) { return { remotes: { cart: \`cart@\${options.url}/r.js\` } }; }
        module.exports = { base, federation, apps: { cart: { port: 3001, file: './src/Extra' } } };`
    });

    assert.deepEqual(summary(report), [
      {
        file: 'webpack.config.js',
        type: 'webpack',
        name: 'shell_app',
        remotes: ['cart=http://cart.test/r.js', 'port=http://localhost:3001/r.js'],
        exposes: ['./Base', './Extra']
      }
    ]);
    const { shared, exposes } = report.configurations[0]!.config;
    assert.deepEqual(
      shared.map(({ name }) => name),
      ['react', 'vue']
    );
    assert.equal(exposes[1]?.path, './src/Extra');
  });

  test('reports an application once when discovery also finds the imported file', async () => {
    const options = "module.exports = { name: 'shell', remotes: { cart: 'cart@http://a.test/r.js' } };";
    const report = await scan({
      'one/module-federation.config.js': options,
      'one/rspack.config.js': "new ModuleFederationPlugin(require('./module-federation.config'));",
      'two/module-federation.config.js': "module.exports = { exposes: { './A': './A' } };",
      'two/webpack.config.js':
        "const base = require('./module-federation.config'); new ModuleFederationPlugin({ ...base, name: 'two' });"
    });

    assert.deepEqual(
      summary(report).map(({ file, type, name }) => [file, type, name]),
      [
        ['two/webpack.config.js', 'webpack', 'two'],
        ['one/module-federation.config.js', 'rspack', 'shell']
      ]
    );
    assert.deepEqual(report.diagnostics, []);
  });

  test('reads the Modern.js plugin and the Node.js federation plugin', async () => {
    const report = await scan({
      'modern/modern.config.ts':
        "export default defineConfig({ plugins: [appTools(), moduleFederationPlugin({ config: { name: 'modern', exposes: { './M': './M' } } })] });",
      'beside/modern.config.ts': 'export default defineConfig({ plugins: [moduleFederationPlugin()] });',
      'beside/module-federation.config.ts':
        "export default createModuleFederationConfig({ name: 'beside', remotes: {} });",
      'node/webpack.config.js':
        "const mf = { name: 'node', remotes: { m: 'm@http://m.test/r.js' } }; [new ModuleFederationPlugin(mf), new UniversalFederationPlugin(mf)];",
      'server/webpack.config.js': "new UniversalFederationPlugin({ name: 'server' });"
    });

    assert.deepEqual(
      summary(report).map(({ name, type, remotes }) => [name, type, remotes.length]),
      [
        ['node', 'webpack', 1],
        ['server', 'webpack', 0],
        ['beside', 'modernjs', 0],
        ['modern', 'modernjs', 0]
      ]
    );
    assert.deepEqual(report.diagnostics, []);
  });

  test('never guesses values that are ambiguous or need execution', async () => {
    const report = await scan({
      'webpack.config.js': `
        let url = 'first@http://a.test/r.js'; url = 'second@http://b.test/r.js';
        const build = name => new ModuleFederationPlugin({ name: 'app', remotes: { a: url, b: name, c: getUrl() } });
        const name = 'wrong@http://c.test/r.js';`
    });

    assert.deepEqual(summary(report)[0]?.remotes, ['a=[VAR: url]', 'b=[VAR: name]', 'c=[FUNC: getUrl()]']);
  });

  test('warns when options cannot be read and keeps scanning', async () => {
    const report = await scan({
      'missing/webpack.config.js': "const mf = require('./missing');\nnew ModuleFederationPlugin(mf);",
      'package/webpack.config.js': "const mf = require('some-package');\nnew ModuleFederationPlugin(mf);",
      'broken/vite.config.js': "import mf from './mf.js';\nexport default { plugins: [federation(mf)] };",
      'broken/mf.js': 'export default {',
      'cycle/rsbuild.config.js': "import mf from './a.js';\nexport default { moduleFederation: { options: mf } };",
      'cycle/a.js': "export { default as b } from './b.js'; import b from './b.js'; export default b;",
      'cycle/b.js': "import a from './a.js'; export default a;",
      'fine/webpack.config.js': "new ModuleFederationPlugin({ name: 'fine' });"
    });

    assert.deepEqual(
      summary(report).map(({ name }) => name),
      ['fine']
    );
    assert.deepEqual(
      report.diagnostics.map(({ code, severity, path: file, message }) => [
        code,
        severity,
        path.relative(directory, file!),
        message.slice(0, 6)
      ]),
      [
        ['CONFIG_OPTIONS_UNRESOLVED', 'warning', 'missing/webpack.config.js', 'Line 2'],
        ['CONFIG_OPTIONS_UNRESOLVED', 'warning', 'package/webpack.config.js', 'Line 2'],
        ['CONFIG_OPTIONS_UNRESOLVED', 'warning', 'broken/vite.config.js', 'Line 2'],
        ['CONFIG_OPTIONS_UNRESOLVED', 'warning', 'cycle/rsbuild.config.js', 'Line 2']
      ]
    );
  });
});
