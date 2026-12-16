import test from 'node:test';
import assert from 'node:assert/strict';

for (const name of ['ANILIST', 'MAL']) {
  process.env[`KOMA_${name}_CLIENT_ID`] = 'test-client';
  process.env[`KOMA_${name}_CLIENT_SECRET`] = 'test-secret';
}
const { startDesktop, desktopCallback, desktopResult } = await import('./auth.js');

for (const provider of ['anilist', 'myanimelist']) {
  test(`${provider} binds a single exchange to the correct transaction`, async t => {
    const { id, url } = startDesktop(provider);
    const login = new URL(url);
    const params = login.searchParams;
    assert.equal(params.get('response_type'), 'code');
    assert.equal(params.get('client_id'), 'test-client');
    assert.ok(!url.includes(id) && !url.includes('test-secret'));
    const callback = new URL(params.get('redirect_uri'));
    assert.equal(callback.href, `http://localhost:4000/auth/${provider}`);
    callback.searchParams.set('code', 'test-code');
    callback.searchParams.set('state', 'incorrect');
    assert.equal(desktopCallback(callback), null);
    callback.searchParams.set('state', params.get('state'));
    const wrong = new URL(callback);
    wrong.pathname = provider === 'anilist' ? '/auth/myanimelist' : '/auth/anilist';
    assert.equal(desktopCallback(wrong), null);
    assert.equal((await desktopResult(id)).status, 'waiting');
    assert.equal((await desktopResult(params.get('state'))).status, 'expired');
    assert.equal(desktopCallback(callback), 'ready');
    callback.searchParams.set('code', 'second');
    desktopCallback(callback);
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
      Response.json({ access_token: 'sample', expires_in: 900, refresh_token: 'refresh' }));
    const result = await desktopResult(id);
    assert.equal(result.status, 'complete');
    assert.equal(result.session.accessToken, 'sample');
    assert.equal((await desktopResult(id)).status, 'expired');
    assert.equal(fetch.mock.callCount(), 1);
    const [endpoint, { body }] = fetch.mock.calls[0].arguments;
    assert.equal(body.get('code'), 'test-code');
    assert.equal(body.get('redirect_uri'), params.get('redirect_uri'));
    if (provider === 'myanimelist') {
      assert.equal(endpoint, 'https://myanimelist.net/v1/oauth2/token');
      assert.equal(params.get('code_challenge_method'), 'plain');
      assert.match(params.get('code_challenge'), /^[A-Za-z0-9_-]{43,128}$/);
      assert.equal(body.get('code_verifier'), params.get('code_challenge'));
      assert.equal(result.session.refreshToken, 'refresh');
    } else {
      assert.equal(endpoint, 'https://anilist.co/api/v2/oauth/token');
      assert.equal(body.get('client_secret'), 'test-secret');
    }
  });
}

test('declining or cancelling never exchanges a code', async () => {
  const { id, url } = startDesktop('anilist');
  const callback = new URL('http://localhost:4000/auth/anilist?error=access_denied');
  callback.searchParams.set('state', new URL(url).searchParams.get('state'));
  assert.equal(desktopCallback(callback), 'denied');
  assert.equal((await desktopResult(id)).status, 'cancelled');
  const other = startDesktop('myanimelist');
  assert.equal((await desktopResult(other.id, true)).status, 'cancelled');
  assert.equal((await desktopResult(other.id)).status, 'expired');
  assert.throws(() => startDesktop('unknown'));
});
