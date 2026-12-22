import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { setup, suite, teardown, test } from 'mocha';
import { FederationDiscoveryService } from '../../../federation/configFileRegistry';
import { NodeWorkspaceFileDiscovery } from '../../../infrastructure/node/workspaceFileDiscovery';
import { parseConfigFile } from '../../../parser/parseConfigFile';

suite('Federation in files with any name', () => {
  let root: string;

  setup(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), 'mfx-any-file-'));
  });
  teardown(() => fs.rm(root, { recursive: true, force: true }));

  async function discover(files: Record<string, string>) {
    for (const [name, content] of Object.entries({ 'package.json': '{}', ...files })) {
      await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
      await fs.writeFile(path.join(root, name), content);
    }
    const files_ = new NodeWorkspaceFileDiscovery();
    const result = await new FederationDiscoveryService({
      findFiles: (...args) => files_.findFiles(...args),
      readText: filePath => fs.readFile(filePath, 'utf8'),
      parseConfigFile
    }).discover([root]);
    const relative = (filePath: string) => path.relative(root, filePath).split(path.sep).join('/');
    return {
      apps: result.configurations.map(({ filePath, type, config }) => ({
        file: relative(filePath),
        type,
        name: config.name,
        remotes: config.remotes.map(({ name, alias, url }) => `${alias ? `${alias}=` : ''}${name}@${url}`),
        exposes: config.exposes.map(expose => `${expose.name}:${expose.path}`)
      })),
      errors: result.errors.map(({ filePath }) => relative(filePath)),
      unresolved: result.unresolved.map(item => ({ ...item, filePath: relative(item.filePath) }))
    };
  }

  const cart = 'cart@http://localhost:3001/remoteEntry.js';
  const options = `{ name: 'shell', remotes: { cart: '${cart}' }, exposes: { './Nav': './src/Nav' } }`;
  const forms: Array<[title: string, file: string, type: string, source: string]> = [
    [
      'environment config',
      'webpack.prod.js',
      'webpack',
      `module.exports = { plugins: [new ModuleFederationPlugin(${options})] };`
    ],
    [
      'plugin class received as a parameter',
      'config/module-federation.js',
      'webpack',
      `module.exports = FederationPlugin => ({ client: new FederationPlugin(${options}) });`
    ],
    [
      'plugin class with another name',
      'build/base.js',
      'webpack',
      `const { ModuleFederationPlugin: MF } = require('webpack').container; module.exports = { plugins: [new MF(${options})] };`
    ],
    [
      'plugin class from its own file',
      'build/base.js',
      'webpack',
      `const MF = require('webpack/lib/container/ModuleFederationPlugin'); module.exports = [new MF(${options})];`
    ],
    [
      'plugin class in a variable',
      'build/base.js',
      'webpack',
      `const MF = webpack.container.ModuleFederationPlugin; module.exports = [new MF(${options})];`
    ],
    [
      'Next.js',
      'next.config.js',
      'webpack',
      `const { NextFederationPlugin } = require('@module-federation/nextjs-mf'); module.exports = { webpack(config, { isServer }) { config.plugins.push(new NextFederationPlugin(${options})); return config; } };`
    ],
    [
      'Vue CLI chain',
      'vue.config.js',
      'webpack',
      `module.exports = { chainWebpack: config => { config.plugin('mf').use(ModuleFederationPlugin, [${options}]); } };`
    ],
    [
      'CRACO',
      'craco.config.js',
      'webpack',
      `module.exports = { webpack: { plugins: { add: [new ModuleFederationPlugin(${options})] } } };`
    ],
    ['CRACO options file', 'modulefederation.config.js', 'webpack', `module.exports = ${options};`],
    [
      'Re.Pack',
      'rspack.config.mjs',
      'rspack',
      `import * as Repack from '@callstack/repack'; export default { plugins: [new Repack.plugins.ModuleFederationPluginV2(${options})] };`
    ],
    [
      'Rslib',
      'rslib.config.ts',
      'rsbuild',
      `import { pluginModuleFederation } from '@module-federation/rsbuild-plugin'; export default { plugins: [pluginModuleFederation(${options})] };`
    ],
    [
      'Rollup',
      'rollup.config.mjs',
      'vite',
      `import mf from '@originjs/vite-plugin-federation'; export default { plugins: [mf(${options})] };`
    ],
    [
      'conditional Vite plugin',
      'vite.config.ts',
      'vite',
      `import { federation } from '@module-federation/vite'; export default defineConfig(({ mode }) => { const plugins = []; if (mode) plugins.push(federation(${options})); return { plugins }; });`
    ],
    [
      'Angular helper',
      'webpack.config.js',
      'webpack',
      `const { withModuleFederationPlugin } = require('@angular-architects/module-federation/webpack'); module.exports = withModuleFederationPlugin(${options});`
    ],
    [
      'Native Federation',
      'federation.config.js',
      'other',
      `const { withNativeFederation } = require('@angular-architects/native-federation/config'); module.exports = withNativeFederation(${options});`
    ],
    [
      'esbuild',
      'build.mjs',
      'other',
      `import { moduleFederationPlugin } from '@module-federation/esbuild/plugin'; build({ plugins: [moduleFederationPlugin(${options})] });`
    ],
    [
      'Metro',
      'metro.config.js',
      'other',
      `const { withModuleFederation } = require('@module-federation/metro'); module.exports = withModuleFederation(getDefaultConfig(__dirname), ${options});`
    ],
    [
      'package loaded with import()',
      'tools/bundle.mjs',
      'vite',
      `const { federation } = await import('@module-federation/vite'); export default [federation(${options})];`
    ],
    [
      'merged options',
      'webpack.common.js',
      'webpack',
      `const base = ${options}; module.exports = [new ModuleFederationPlugin(Object.assign({}, base, { filename: 'x.js' }))];`
    ],
    [
      'local wrapper',
      'webpack.common.js',
      'webpack',
      `const withMf = ({ options }) => { return new ModuleFederationPlugin(options); }; module.exports = [withMf({ options: ${options} })];`
    ]
  ];
  for (const [title, file, type, source] of forms) {
    test(`reads ${title}`, async () => {
      const { apps, errors, unresolved } = await discover({ [file]: source });
      assert.deepEqual(apps, [
        {
          file,
          type,
          name: 'shell',
          remotes: ['cart@http://localhost:3001/remoteEntry.js'],
          exposes: ['./Nav:./src/Nav']
        }
      ]);
      assert.deepEqual({ errors, unresolved }, { errors: [], unresolved: [] });
    });
  }

  test('reads a wrapper imported from another file', async () => {
    const { apps, unresolved } = await discover({
      'tools/mf.js': `exports.withMf = options => new ModuleFederationPlugin({ ...options, filename: 'remoteEntry.js' });
        exports.create = options => new ModuleFederationPlugin(options);`,
      'webpack.config.js': `const { create } = require('./tools/mf'); module.exports = { plugins: [create(${options})] };`
    });
    assert.deepEqual(
      apps.map(({ file, name }) => [file, name]),
      [['webpack.config.js', 'shell']]
    );
    assert.deepEqual(unresolved, []);
  });

  test('reads Umi remotes with their alias', async () => {
    const mf = `mf: { name: 'shell', remotes: [{ name: 'cart', aliasName: 'shop', entry: 'http://localhost/cart.js' }] }`;
    for (const file of ['.umirc.ts', 'config/config.ts']) {
      const { apps } = await discover({ [file]: `export default defineConfig({ ${mf} });` });
      assert.deepEqual(
        apps.map(({ name, remotes }) => ({ name, remotes })),
        [{ name: 'shell', remotes: ['shop=cart@http://localhost/cart.js'] }]
      );
      await fs.rm(path.join(root, file));
    }
  });

  test('reads every documented shape of remotes and exposes', async () => {
    const { apps } = await discover({
      'webpack.common.js': `new ModuleFederationPlugin({ name: 'shell', remotes: {
        a: ['a@http://a/entry.js'], b: { external: 'b@http://b/entry.js' }, c: { name: 'real_c', entry: 'http://c/entry.js' },
        d: 'promise new Promise(r => load("https://cdn/x@1"))'
      }, exposes: { './One': { import: './src/One' }, './Two': ['./src/setup', './src/Two'] } });`
    });
    assert.deepEqual(apps[0].remotes, [
      'a@http://a/entry.js',
      'b@http://b/entry.js',
      'c=real_c@http://c/entry.js',
      'd@[DYNAMIC_URL]'
    ]);
    assert.deepEqual(apps[0].exposes, ['./One:./src/One', './Two:./src/Two']);
  });

  test('keeps environment and server variants as one application', async () => {
    const plugin = (name: string, remotes: string) => `new ${name}({ name: 'shell', remotes: { ${remotes} } });`;
    const { apps } = await discover({
      'webpack.prod.js': plugin(
        'ModuleFederationPlugin',
        `cart: 'cart@https://prod/cart.js', pay: 'pay@https://prod/pay.js'`
      ),
      'webpack.dev.js': plugin('ModuleFederationPlugin', `cart: '${cart}'`),
      'config/server.js': plugin('UniversalFederationPlugin', `cart: 'cart@http://server/cart.js'`)
    });
    assert.equal(apps.length, 1);
    assert.equal(apps[0].file, 'webpack.dev.js');
    assert.deepEqual(apps[0].remotes, [cart, 'pay@https://prod/pay.js']);
  });

  test('lists different applications of one file or folder separately', async () => {
    const { apps } = await discover({
      'webpack.common.js': `module.exports = [new ModuleFederationPlugin({ name: 'a', exposes: { './A': './A' } }), new ModuleFederationPlugin({ name: 'b', exposes: { './B': './B' } })];`,
      'apps/a/package.json': '{}',
      'apps/a/webpack.prod.js': `new ModuleFederationPlugin({ name: 'a', exposes: { './Other': './Other' } })`
    });
    assert.deepEqual(apps.map(({ file, name, exposes }) => [file, name, ...exposes]).sort(), [
      ['apps/a/webpack.prod.js', 'a', './Other:./Other'],
      ['webpack.common.js', 'a', './A:./A'],
      ['webpack.common.js', 'b', './B:./B']
    ]);
  });

  test('adds runtime remotes to the application that owns the file', async () => {
    const { apps } = await discover({
      'webpack.config.js': `new ModuleFederationPlugin({ name: 'shell', remotes: { cart: '${cart}' } })`,
      'src/bootstrap.tsx': `import { init, registerRemotes } from '@module-federation/enhanced/runtime';
        init({ name: 'shell', remotes: [{ name: 'pay', alias: 'checkout', entry: 'http://pay/mf-manifest.json' }] });
        registerRemotes([{ name: 'cart', entry: 'http://other' }, { name: 'search', entry: getEntry() }]);
        export const App = () => <div />;`
    });
    assert.equal(apps.length, 1);
    assert.deepEqual(apps[0].remotes, [cart, 'checkout=pay@http://pay/mf-manifest.json', 'search@[FUNC: getEntry()]']);
  });

  test('reads an application that only uses the runtime', async () => {
    const { apps } = await discover({
      'pages/index.jsx': `import { createInstance } from '@module-federation/runtime';
        createInstance({ name: 'next', remotes: [{ name: 'cart', entry: 'http://cart' }] }); export default () => <p />;`
    });
    assert.deepEqual(apps, [
      { file: 'pages/index.jsx', type: 'other', name: 'next', remotes: ['cart@http://cart'], exposes: [] }
    ]);
  });

  test('reads remote maps of Angular and Nx hosts', async () => {
    const { apps } = await discover({
      'federation.config.js': `const { withNativeFederation } = require('@angular-architects/native-federation/config'); module.exports = withNativeFederation({ name: 'shell' });`,
      'src/main.ts': `import { initFederation } from '@angular-architects/native-federation'; initFederation('/assets/federation.manifest.json'); initFederation({ pay: 'http://pay/remoteEntry.json' });`,
      'src/assets/federation.manifest.json': `{ "cart": "http://cart/remoteEntry.json", "x": 1 }`,
      'src/nx.ts': `import { setRemoteDefinition } from '@nx/angular/mf'; setRemoteDefinition('search', 'http://search');`
    });
    assert.equal(apps.length, 1);
    assert.deepEqual([...apps[0].remotes].sort(), [
      'cart@http://cart/remoteEntry.json',
      'pay@http://pay/remoteEntry.json',
      'search@http://search'
    ]);
  });

  test('reports options that cannot be read and says when the application is known', async () => {
    const { apps, unresolved } = await discover({
      'one/package.json': '{}',
      'one/build.js': `new ModuleFederationPlugin(load())`,
      'two/package.json': '{}',
      'two/webpack.config.js': `new ModuleFederationPlugin({ name: 'two', remotes: {} })`,
      'three/package.json': '{}',
      'three/webpack.config.js': `new ModuleFederationPlugin({\n name: 'three',\n remotes: { cart: '${cart}', ...load() } })`,
      'four/package.json': '{}',
      'four/vite.config.js': `export default { plugins: [federation({ name: 'four', remotes: prod ? { cart: '${cart}' } : load() })] }`,
      'two/src/main.ts': `import { registerRemotes } from '@module-federation/runtime';\nregisterRemotes(await load());`
    });
    assert.deepEqual(apps.map(({ name, remotes }) => [name, ...remotes]).sort(), [
      ['four', cart],
      ['three', cart],
      ['two']
    ]);
    assert.deepEqual(unresolved, [
      { filePath: 'three/webpack.config.js', line: 3, partial: true },
      { filePath: 'one/build.js', line: 1 },
      { filePath: 'two/src/main.ts', line: 2, partial: true }
    ]);
  });

  test('ignores tests, build output, and code that only looks like federation', async () => {
    const plugin = `new ModuleFederationPlugin(${options})`;
    const { apps, errors, unresolved } = await discover({
      'dist/main.js': plugin,
      'tests/setup.js': plugin,
      'src/config.spec.js': plugin,
      '.storybook/main.js': plugin,
      'node_modules/x/index.js': plugin,
      'docs.js': `// ${plugin}\nconst text = "new ModuleFederationPlugin()";`,
      'graphql.js': `import { buildFederatedSchema } from '@apollo/federation'; federation({ name: 'graphql', remotes: {} }); buildFederatedSchema({ name: 'x' });`,
      'init.js': `import { init } from './sdk'; init({ name: 'analytics', remotes: [] }); // federation`,
      'stats.js': `new FederationStatsPlugin({ name: 'stats' });`,
      'flow.js': `// federation\nconst x: = 1;`,
      'broken.js': `new ModuleFederationPlugin({ name: `
    });
    assert.deepEqual(apps, []);
    assert.deepEqual(unresolved, []);
    assert.deepEqual(errors, ['broken.js']);
  });
});
