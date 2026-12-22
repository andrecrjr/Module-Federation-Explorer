import * as assert from 'node:assert/strict';
import { suite, test } from 'mocha';
import { parseCliArguments } from '../../../cli/arguments';

suite('CLI arguments', () => {
  test('defaults to scan and accepts a workspace path', () => {
    assert.deepEqual(parseCliArguments([]), { command: 'scan', allowNetwork: false, format: 'json' });
    assert.deepEqual(parseCliArguments(['./apps']), {
      command: 'scan',
      paths: ['./apps'],
      allowNetwork: false,
      format: 'json'
    });
  });

  test('accepts several paths around options for every scanning command', () => {
    for (const command of ['scan', 'graph', 'serve']) {
      assert.deepEqual(parseCliArguments([command, '../shell', '--allow-network', '../cart']).paths, [
        '../shell',
        '../cart'
      ]);
    }
    assert.deepEqual(parseCliArguments(['../shell', '../cart']).paths, ['../shell', '../cart']);
  });

  test('accepts a dry run for every scanning command, always with JSON output available', () => {
    for (const args of [['scan'], ['graph', '--format', 'mermaid'], ['consumers', 'cart'], ['serve']]) {
      const parsed = parseCliArguments([...args, '--dry-run', '--json']);
      assert.equal(parsed.dryRun, true);
      assert.equal(parsed.json, true);
    }
  });

  test('separates the consumers target from the paths', () => {
    const parsed = parseCliArguments(['consumers', 'cart/Button', '../shell', '../cart', '--json']);
    assert.equal(parsed.target, 'cart/Button');
    assert.deepEqual(parsed.paths, ['../shell', '../cart']);
    assert.throws(() => parseCliArguments(['consumers', '--json']), /requires a remote/);
  });

  test('parses graph and network options', () => {
    assert.deepEqual(parseCliArguments(['graph', '--format', 'mermaid', '--allow-network']), {
      command: 'graph',
      allowNetwork: true,
      format: 'mermaid'
    });
  });

  test('parses config and JSON report flags', () => {
    assert.deepEqual(parseCliArguments(['scan', '--config', 'roots.json', '--json']), {
      command: 'scan',
      configPath: 'roots.json',
      json: true,
      allowNetwork: false,
      format: 'json'
    });
  });

  test('accepts the standalone version and help flags', () => {
    assert.deepEqual(parseCliArguments(['--version']), { command: 'version', allowNetwork: false, format: 'json' });
    assert.deepEqual(parseCliArguments(['--help']), { command: 'help', allowNetwork: false, format: 'json' });
  });

  test('rejects missing option values and unsupported formats', () => {
    assert.throws(() => parseCliArguments(['--config']), /requires a file path/);
    assert.throws(() => parseCliArguments(['graph', '--format', 'xml']), /json or mermaid/);
  });

  test('rejects conflicting output options', () => {
    assert.throws(() => parseCliArguments(['graph', '--json', '--format', 'mermaid']), /cannot be combined/);
    assert.throws(() => parseCliArguments(['scan', '--format', 'json']), /only supported by graph/);
    assert.equal(parseCliArguments(['graph', '--json']).format, 'json');
  });

  test('parses serve options and rejects unsupported combinations', () => {
    assert.deepEqual(parseCliArguments(['serve', './apps', '--port', '0']), {
      command: 'serve',
      paths: ['./apps'],
      port: 0,
      allowNetwork: false,
      format: 'json'
    });
    for (const port of ['65536', '-1', 'abc', '']) {
      assert.throws(() => parseCliArguments(['serve', '--port', port]), /0 to 65535/);
    }
    assert.throws(() => parseCliArguments(['serve', '--port']), /0 to 65535/);
    assert.throws(() => parseCliArguments(['scan', '--port', '80']), /only supported by serve/);
    assert.throws(() => parseCliArguments(['serve', '--json']), /not supported by serve/);
  });
});
