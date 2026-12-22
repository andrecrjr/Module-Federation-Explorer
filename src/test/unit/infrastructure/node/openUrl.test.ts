import * as assert from 'node:assert/strict';
import { suite, test } from 'mocha';
import { openUrl, openUrlCommand } from '../../../../infrastructure/node/openUrl';

suite('openUrl', () => {
  test('selects the browser command for each platform', () => {
    const url = 'https://example.test';
    assert.deepEqual(openUrlCommand(url, 'linux'), ['xdg-open', [url]]);
    assert.deepEqual(openUrlCommand(url, 'darwin'), ['open', [url]]);
    assert.deepEqual(openUrlCommand(url, 'win32'), ['rundll32', ['url.dll,FileProtocolHandler', url]]);
  });

  test('reports whether the command could be started', async () => {
    assert.equal(await openUrl('https://example.test', ['mfx-missing-browser', []]), false);
    assert.equal(await openUrl('https://example.test', [process.platform === 'win32' ? 'whoami' : 'true', []]), true);
  });
});
