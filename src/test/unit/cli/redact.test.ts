import * as assert from 'node:assert/strict';
import { suite, test } from 'mocha';
import { redactDeep, redactUrlCredentials } from '../../../cli/redact';

suite('URL credential redaction', () => {
  test('hides user information and sensitive query values, including name@url remotes', () => {
    assert.equal(
      redactUrlCredentials('cart@https://user:p@ss@cdn.test/remoteEntry.js?v=2&access_token=abc&sig=x#frag'),
      'cart@https://REDACTED@cdn.test/remoteEntry.js?v=2&access_token=REDACTED&sig=REDACTED#frag'
    );
    assert.equal(
      redactUrlCredentials('GET https://a:b@x.test failed, then https://y.test?api_key=1'),
      'GET https://REDACTED@x.test failed, then https://y.test?api_key=REDACTED'
    );
  });

  test('keeps ordinary remotes, package names, and paths unchanged', () => {
    for (const value of [
      'catalog@http://localhost:3001/remoteEntry.js',
      'https://cdn.test/@scope/pkg@1.0.0/remoteEntry.js?v=3',
      '/workspace/token=1/webpack.config.js'
    ]) {
      assert.equal(redactUrlCredentials(value), value);
    }
  });

  test('copies nested values without changing the input', () => {
    const input = { remotes: [{ url: 'https://u:p@x.test' }], count: 1, missing: undefined, none: null };

    assert.deepEqual(redactDeep(input), {
      remotes: [{ url: 'https://REDACTED@x.test' }],
      count: 1,
      missing: undefined,
      none: null
    });
    assert.equal(input.remotes[0]?.url, 'https://u:p@x.test');
  });
});
