import * as assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { setup, suite, teardown, test } from 'mocha';
import { findConsumers, renderConsumersText } from '../../../cli/consumers';
import { inspectWorkspace, type WorkspaceInspectionReport } from '../../../cli/workspaceInspector';

suite('Remote module consumers', () => {
  let directory: string;

  setup(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'mfx-consumers-'));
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

  const federation = (options: object): string => `new ModuleFederationPlugin(${JSON.stringify(options)});`;
  const cart = federation({ name: 'cart', exposes: { './Button': './src/Button', './Total': './src/Total' } });
  const shell = federation({ name: 'shell', remotes: { cart: 'cart@http://localhost:3001/remoteEntry.js' } });
  const summary = (report: WorkspaceInspectionReport) =>
    report.moduleUsages.map(usage => [
      usage.consumer?.name,
      usage.remote,
      usage.module,
      usage.kind,
      usage.line,
      usage.unconfirmed
    ]);

  test('finds every way of loading a declared remote and ignores other imports', async () => {
    const report = await scan({
      'cart/webpack.config.js': cart,
      'shell/webpack.config.js': shell,
      'shell/src/app.tsx': [
        "import Button from 'cart/Button';",
        "import type { Props } from 'cart/Button';",
        "export { Total } from 'cart/Total';",
        "const Lazy = React.lazy(() => import('cart/Total'));",
        "const required = require('cart/Button');",
        "loadRemote('cart/Total'); runtime.loadRemote(`cart/Button`);",
        "import utils from 'cart-utils/Button';",
        "import local from './cart/Button';",
        "import scoped from '@scope/cart/Button';",
        "import react from 'react'; const text = 'cart/Button'; import(path);"
      ].join('\n'),
      'shell/node_modules/pkg/index.js': "import 'cart/Button';",
      'shell/dist/main.js': "import 'cart/Button';",
      'shell/src/types.d.ts': "import 'cart/Button';"
    });

    assert.deepEqual(summary(report), [
      ['shell', 'cart', './Button', 'import', 1, undefined],
      ['shell', 'cart', './Button', 'import', 2, undefined],
      ['shell', 'cart', './Total', 're-export', 3, undefined],
      ['shell', 'cart', './Total', 'dynamic-import', 4, undefined],
      ['shell', 'cart', './Button', 'require', 5, undefined],
      ['shell', 'cart', './Total', 'load-remote', 6, undefined],
      ['shell', 'cart', './Button', 'load-remote', 6, undefined]
    ]);
    assert.equal(report.moduleUsages[1]?.typeOnly, true);
    assert.deepEqual(report.diagnostics, []);
  });

  test('marks references that may not be remote modules', async () => {
    const report = await scan({
      'cart/webpack.config.js': cart,
      'shell/webpack.config.js': federation({
        name: 'shell',
        remotes: { cart: 'cart@http://a.test/r.js', charts: 'charts@http://b.test/r.js' }
      }),
      'shell/package.json': JSON.stringify({ dependencies: { charts: '1.0.0', cart: 'workspace:*' } }),
      'shell/src/app.js': [
        "import 'cart/Button';",
        "import 'cart/Missing';",
        "import 'charts/Line';",
        "loadRemote('charts/Line');",
        "loadRemote('other/Widget');"
      ].join('\n'),
      'tools/script.js': "import 'charts/Line';\nimport 'cart/Button';"
    });

    assert.deepEqual(summary(report), [
      ['shell', 'cart', './Button', 'import', 1, undefined],
      ['shell', 'cart', './Missing', 'import', 2, 'same-name-package'],
      ['shell', 'charts', './Line', 'import', 3, 'same-name-package'],
      ['shell', 'charts', './Line', 'load-remote', 4, undefined],
      ['shell', 'other', './Widget', 'load-remote', 5, 'undeclared-remote'],
      [undefined, 'charts', './Line', 'import', 1, 'undeclared-remote'],
      [undefined, 'cart', './Button', 'import', 2, undefined]
    ]);
  });

  test('reports modules that the scanned provider does not expose', async () => {
    const report = await scan({
      'cart/webpack.config.js': cart,
      'shell/webpack.config.js': shell,
      'shell/src/app.js': "import 'cart/Renamed';"
    });
    const answer = findConsumers(report, 'cart/Renamed');

    assert.equal(answer.consumers[0]?.usages[0]?.unconfirmed, 'module-not-exposed');
    assert.match(renderConsumersText(answer, directory), /does not declare this module[\s\S]*module-not-exposed/);
  });

  test('warns when a module is chosen at runtime or a file cannot be parsed', async () => {
    const report = await scan({
      'shell/webpack.config.js': shell,
      'shell/src/a.js': "import('cart/' + name);\nimport(`cart/${name}`);\nloadRemote(id);\nloadRemoteModule({ id });",
      'shell/src/b.js': "import 'cart/Button'; const = ;"
    });

    assert.deepEqual(report.moduleUsages, []);
    assert.deepEqual(
      report.diagnostics.map(item => [item.code, item.severity, path.basename(item.path ?? '')]),
      [
        ['DYNAMIC_REMOTE_MODULE', 'warning', 'a.js'],
        ['DYNAMIC_REMOTE_MODULE', 'warning', 'a.js'],
        ['DYNAMIC_REMOTE_MODULE', 'warning', 'a.js'],
        ['DYNAMIC_REMOTE_MODULE', 'warning', 'a.js'],
        ['SOURCE_UNREADABLE', 'warning', 'b.js']
      ]
    );
  });

  test('resolves import aliases, scoped remotes, and Vue scripts', async () => {
    const report = await scan({
      'lib/webpack.config.js': federation({ name: 'lib_app', exposes: { Button: './src/Button' } }),
      'shell/config/webpack.config.js': federation({
        name: 'shell',
        remotes: { 'lib-app': 'lib_app@http://a.test/r.js', '@acme/cart': 'http://b.test/r.js' }
      }),
      'shell/package.json': '{}',
      'shell/src/App.vue':
        '<template><p/></template>\n<script setup lang="ts">\nimport Button from \'lib-app/Button\';\nimport Cart from "@acme/cart/ui/Cart";\n</script>'
    });

    assert.deepEqual(summary(report), [
      ['shell', 'lib_app', './Button', 'import', 3, undefined],
      ['shell', '@acme/cart', './ui/Cart', 'import', 4, undefined]
    ]);
    for (const target of ['lib-app/Button', 'lib_app/Button', 'lib_app/./Button']) {
      assert.deepEqual(
        findConsumers(report, target).consumers.map(({ name }) => name),
        ['shell'],
        target
      );
    }
    assert.equal(findConsumers(report, '@acme/cart').consumers.length, 1);
  });

  test('links repeated application names to the closest provider', async () => {
    const report = await scan({
      'one/cart/webpack.config.js': federation({ name: 'cart', exposes: { './Other': './Other' } }),
      'two/cart/webpack.config.js': cart,
      'two/shell/webpack.config.js': shell,
      'two/shell/src/app.js': "import 'cart/Button';"
    });

    assert.equal(report.moduleUsages[0]?.provider?.configPath, path.join(directory, 'two/cart/webpack.config.js'));
    assert.equal(findConsumers(report, 'cart').providers.length, 2);
  });

  test('separates consumers from applications that only declare the remote', async () => {
    const report = await scan({
      'cart/webpack.config.js': cart,
      'shell/webpack.config.js': shell,
      'shell/src/app.js': "import 'cart/Button';",
      'admin/webpack.config.js': shell.replace('"shell"', '"admin"'),
      'libs/ui.js': "import 'cart/Button';"
    });
    const button = findConsumers(report, 'cart/Button');
    const total = findConsumers(report, 'cart/Total');

    assert.deepEqual(
      button.consumers.map(({ name }) => name),
      ['shell']
    );
    assert.deepEqual(
      button.declaredOnly.map(({ name }) => name),
      ['admin']
    );
    assert.equal(button.sharedUsages.length, 1);
    assert.deepEqual(total.consumers, []);
    assert.equal(total.declaredOnly.length, 2);
    const text = renderConsumersText(button, directory);
    assert.match(text, /Consumers: 1\n {2}shell \(shell\/webpack\.config\.js\)\n {4}shell\/src\/app\.js:1 \.\/Button/);
    assert.match(text, /Used outside applications:\n {4}libs\/ui\.js:1/);
    assert.match(text, /no matching usage found:\n {2}admin/);
    assert.throws(() => findConsumers(report, 'missing/Button'), /Known names: admin, cart, shell/);
  });

  test('says when the provider was not scanned', async () => {
    const report = await scan({ 'shell/webpack.config.js': shell, 'shell/src/app.js': "import 'cart/Button';" });
    const answer = findConsumers(report, 'cart');

    assert.deepEqual(answer.providers, []);
    assert.equal(answer.consumers[0]?.usages[0]?.unconfirmed, undefined);
    assert.match(renderConsumersText(answer, directory), /Provider: not found in the scanned folders/);
  });
});
