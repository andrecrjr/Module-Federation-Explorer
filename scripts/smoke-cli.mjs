// Exercises an installed `mfx` binary. Uses only APIs available in the minimum supported Node.js version.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const target = process.argv[2] || 'mfx';
const [executable, ...prefix] = target.endsWith('.js') ? [process.execPath, path.resolve(target)] : [target];
const fixture = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../src/test/fixtures/extension-workspace/host'
);

function run(args, expectedStatus = 0) {
  const result = spawnSync(executable, [...prefix, ...args], { encoding: 'utf8', timeout: 30_000 });
  if (result.error) throw result.error;
  assert.equal(result.status, expectedStatus, `mfx ${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return result;
}

assert.match(run(['--version']).stdout, /^mfx \d+\.\d+\.\d+/);
assert.match(run(['agent-skill']).stdout, /^---\nname: module-federation-explorer\n/);

assert.match(run(['problem']).stdout, /issues\/new[\s\S]*ac-jr\.com/);

const report = JSON.parse(run(['scan', fixture, '--json']).stdout);
assert.equal(report.schemaVersion, 1);
assert.deepEqual(
  report.configurations.map(item => item.config.name),
  ['fixture-host']
);
assert.equal(report.manifests.length, 1);
assert.deepEqual(report.diagnostics, []);

const mermaid = run(['graph', fixture, '--format', 'mermaid']).stdout;
assert.match(mermaid, /^flowchart LR\n/);
assert.match(mermaid, /fixture-host \(host\)/);

assert.match(run(['--unknown'], 2).stderr, /Unknown option[\s\S]*mfx agent-skill/);
assert.match(run(['scan', path.join(fixture, 'missing')], 1).stdout, /ROOT_NOT_FOUND/);

// A dry run reports settings, applications, and remotes that are missing from the scanned folders.
const dryRun = JSON.parse(run(['scan', fixture, '--dry-run', '--json']).stdout);
assert.equal(dryRun.ok, true);
assert.equal(dryRun.settings.source, 'paths');
assert.deepEqual(
  dryRun.roots[0].applications.map(app => app.name),
  ['fixture-host']
);
assert.match(
  run(['scan', path.join(fixture, 'missing'), '--dry-run'], 1).stdout,
  /needs attention[\s\S]*ROOT_NOT_FOUND/
);

const fixtures = path.resolve(fixture, '../..');

/** Lists `consumer -> provider` pairs whose provider is an application found in the scanned roots. */
function workspaceLinks(graph) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  return graph.edges
    .filter(edge => edge.type === 'consumes' && nodes.get(edge.to).configPath)
    .map(edge => `${nodes.get(edge.from).label} -> ${nodes.get(edge.to).label}`)
    .sort();
}

function checkTopology(name, args, expected) {
  const topology = JSON.parse(run(['scan', ...args, '--json']).stdout);
  assert.deepEqual(topology.diagnostics, [], name);
  assert.deepEqual(topology.configurations.map(item => `${item.config.name}:${item.type}`).sort(), expected.apps, name);
  assert.deepEqual(workspaceLinks(topology.graph), expected.links, name);
  assert.equal(topology.graph.metadata.totalExposedModules, expected.modules, name);
}

checkTopology('Nx monorepo', [path.join(fixtures, 'monorepos/nx')], {
  apps: ['cart:rspack', 'shell:rspack', 'shop:rspack'],
  links: ['shell -> cart', 'shell -> shop'],
  modules: 2
});

const manifestExample = {
  apps: ['host:rsbuild', 'remote1:rsbuild', 'remote2:rsbuild'],
  links: ['host -> remote1', 'host -> remote2'],
  modules: 3
};
const pnpmWorkspace = path.join(fixtures, 'monorepos/pnpm');
checkTopology('pnpm monorepo', [pnpmWorkspace], manifestExample);

// The bundler configs import their federation options from another file.
const importedOptions = path.join(fixtures, 'monorepos/imported-options');
checkTopology('imported options', [importedOptions], {
  apps: ['host:rsbuild', 'remote:rsbuild'],
  links: ['host -> remote'],
  modules: 2
});

// Polyrepo: every application is an independent root, passed as paths or listed in one configuration file.
const roots = ['host', 'remote1', 'remote2'].map(app => path.join(pnpmWorkspace, app));
checkTopology('polyrepo paths', roots, manifestExample);
// `consumers` answers who uses a module: Nx loads it with import(), the pnpm host with import and loadRemote.
for (const [target, folders, file, kind] of [
  ['shop/Module', [path.join(fixtures, 'monorepos/nx')], 'app.tsx', 'dynamic-import'],
  ['remote/Button', [importedOptions], 'App.js', 'dynamic-import'],
  ['remote1/button', roots, 'remote1.tsx', 'import'],
  ['remote2/button', roots, 'remote2.tsx', 'load-remote']
]) {
  const answer = JSON.parse(run(['consumers', target, ...folders, '--json']).stdout);
  const usages = answer.consumers.flatMap(consumer => consumer.usages);
  assert.deepEqual(
    usages.map(usage => [path.basename(usage.filePath), usage.kind, usage.unconfirmed]),
    [[file, kind, undefined]],
    target
  );
}
assert.deepEqual(JSON.parse(run(['consumers', 'remote1/app', ...roots, '--json']).stdout).consumers, []);
assert.match(run(['consumers', 'unknown', ...roots], 1).stderr, /Known names: host, remote1, remote2/);

const temporaryDirectory = mkdtempSync(path.join(tmpdir(), 'mfx-smoke-'));
try {
  const configPath = path.join(temporaryDirectory, 'roots.json');
  writeFileSync(configPath, JSON.stringify({ roots }));
  checkTopology('polyrepo config', ['--config', configPath], manifestExample);

  // Federation is found in files with any name, and environment variants stay one application.
  const plugin = (url, extra = '') =>
    `module.exports = { plugins: [new ModuleFederationPlugin({ name: 'shell', remotes: { cart: 'cart@${url}' }${extra} })] };`;
  for (const [file, content] of Object.entries({
    'shell/package.json': '{}',
    'shell/webpack.dev.js': plugin('http://localhost/cart.js'),
    'shell/webpack.prod.js': plugin('https://example.test/cart.js'),
    'cart/package.json': '{}',
    'cart/config/module-federation.js':
      "module.exports = Plugin => new FederationPlugin({ name: 'cart', exposes: { './Button': './src/Button' } });"
  })) {
    const filePath = path.join(temporaryDirectory, 'any-name', file);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, content);
  }
  checkTopology('any file name', [path.join(temporaryDirectory, 'any-name')], {
    apps: ['cart:webpack', 'shell:webpack'],
    links: ['shell -> cart'],
    modules: 1
  });
} finally {
  rmSync(temporaryDirectory, { recursive: true, force: true });
}

// A remote scanned without its consumers keeps its role, and similar names are reported instead of guessed.
const remoteOnly = JSON.parse(run(['scan', path.join(pnpmWorkspace, 'remote1'), '--json']).stdout);
assert.deepEqual(remoteOnly.graph.nodes.find(node => node.label === 'remote1').roles, ['remote']);
assert.equal(remoteOnly.graph.metadata.totalHosts, 0);
const renamed = JSON.parse(run(['scan', path.join(fixtures, 'mf-examples'), '--json']).stdout);
assert.deepEqual(
  renamed.diagnostics.map(item => item.code),
  ['possible-name-mismatch']
);

const server = spawn(executable, [...prefix, 'serve', fixture, '--port', '0'], {
  stdio: ['ignore', 'pipe', 'inherit']
});
const exited = new Promise((resolve, reject) => {
  server.once('error', reject);
  server.once('exit', (code, signal) => resolve(code ?? signal));
});
const deadline = setTimeout(() => server.kill('SIGKILL'), 30_000);
try {
  let output = '';
  for await (const chunk of server.stdout) {
    output += chunk;
    if (output.includes('Press Ctrl+C')) break;
  }
  const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  assert.ok(url, `mfx serve did not report its address\n${output}`);
  assert.match(await (await fetch(url)).text(), /fixture-host/);
  assert.match(await (await fetch(`${url}/assets/d3.min.js`)).text(), /d3js\.org/);
  assert.equal((await (await fetch(`${url}/api/report`)).json()).schemaVersion, 1);
} finally {
  server.kill('SIGTERM');
  assert.equal(await exited, 0);
  clearTimeout(deadline);
}

console.log(`mfx smoke test passed on Node.js ${process.versions.node}`);
