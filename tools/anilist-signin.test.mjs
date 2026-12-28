import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { publicAuth, verifyExchange } from './public-auth.mjs';
import { createExchangeServer } from '../auth-service/server.mjs';
import { startPairing, pairingStatus, cancelPairing } from '../server/pairing.js';

const endpoint = 'https://auth.example.org/api/anilist';
const malEndpoint = 'https://auth.example.org/api/myanimelist';
const malCallback = 'http://localhost:4000/auth/myanimelist';
const callback = 'http://localhost:4000/auth/anilist';
const config = publicAuth({ anilist: { clientId: '123', clientSecret: 'private' },
  myanimelist: { clientId: '456', clientSecret: 'private' } }, endpoint);

test('public build cannot silently switch to implicit grant or accept a different exchange', async t => {
  assert.deepEqual(config, { anilist: { clientId: '123', exchangeUrl: endpoint }, myanimelist: { clientId: '456', exchangeUrl: malEndpoint } });
  assert.throws(() => publicAuth(config, 'http://example.org/api/anilist'), /HTTPS/);
  await assert.rejects(verifyExchange({ anilist: { clientId: '123' } }), /Configure/);
  t.mock.method(globalThis, 'fetch', async () => Response.json({ clientId: 'wrong', flow: 'code', redirectUri: callback }));
  await assert.rejects(verifyExchange(config), /different client/);
});

test('distributed phone, TV and Windows use code sign-in with a private server exchange', async t => {
  // Load the packaged module in isolation, without the checkout's private OAuth configuration.
  const dir = mkdtempSync(join(tmpdir(), 'koma-oauth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'auth.json'), JSON.stringify(config));
  // auth.js looks one directory above itself for the packaged configuration.
  mkdirSync(join(dir, 'server'));
  const module = join(dir, 'server/auth.mjs');
  copyFileSync(new URL('../server/auth.js', import.meta.url), module);
  for (const key of ['KOMA_ANILIST_CLIENT_ID', 'KOMA_ANILIST_CLIENT_SECRET', 'KOMA_ANILIST_EXCHANGE_URL',
    'KOMA_MAL_CLIENT_ID', 'KOMA_MAL_CLIENT_SECRET', 'KOMA_MAL_EXCHANGE_URL']) delete process.env[key];
  const app = await import(pathToFileURL(module));
  const provider = app.publicConfig().anilist;
  assert.deepEqual(provider, { configured: true, clientId: '123', flow: 'code', redirectUri: callback });
  process.env.KOMA_ANILIST_CLIENT_ID = '123';
  process.env.KOMA_ANILIST_CLIENT_SECRET = 'test-only';
  process.env.KOMA_MAL_CLIENT_ID = '456';
  process.env.KOMA_MAL_CLIENT_SECRET = 'mal-test-only';
  const localFetch = globalThis.fetch;
  const server = createExchangeServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const service = `http://127.0.0.1:${server.address().port}/api/anilist`;
  const codes = [];
  const mal = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === endpoint || url === malEndpoint) {
      assert.equal(options.redirect, 'error');
      assert.ok(!options.body?.has('client_secret'));
      assert.ok(!options.headers?.Authorization);
      const reply = await localFetch(url === endpoint ? service : service.replace('anilist', 'myanimelist'), options);
      assert.equal(reply.headers.get('cache-control'), 'no-store');
      return reply;
    }
    if (url === 'https://myanimelist.net/v1/oauth2/token') {
      mal.push(Object.fromEntries(options.body));
      return Response.json({ access_token: 'mal-session', refresh_token: 'mal-refresh', expires_in: 600 });
    }
    assert.equal(url, 'https://anilist.co/api/v2/oauth/token');
    const data = JSON.parse(options.body);
    assert.equal(data.client_secret, 'test-only');
    assert.equal(data.redirect_uri, callback);
    codes.push(data.code);
    return Response.json({ access_token: 'test-session', expires_in: 600 });
  });
  await verifyExchange(config);
  const invalid = new URLSearchParams({ client_id: '123', redirect_uri: 'https://example.org', grant_type: 'authorization_code', code: 'test' });
  assert.equal((await localFetch(service, { method: 'POST', body: invalid })).status, 400);
  const phone = await app.exchangeAniList({ code: 'phone', redirectUri: callback });
  assert.equal(phone.accessToken, 'test-session');
  const tv = await startPairing({ ...provider, provider: 'anilist', state: 'tv-test', host: '127.0.0.1' });
  t.after(() => cancelPairing(tv.id));
  const login = await localFetch(`${tv.url}/authorize`, { redirect: 'manual' });
  assert.equal(new URL(login.headers.get('location')).searchParams.get('response_type'), 'code');
  const result = await localFetch(`${tv.url}/callback`, { method: 'POST', body: new URLSearchParams({ url: `${callback}?state=tv-test&code=tv` }) });
  assert.equal(result.status, 200);
  const paired = await app.exchangeAniList({ code: pairingStatus(tv.id).code, redirectUri: callback });
  assert.equal(paired.accessToken, 'test-session');
  const desktop = app.startDesktop('anilist');
  const params = new URL(desktop.url).searchParams;
  assert.equal(params.get('response_type'), 'code');
  assert.equal(app.desktopCallback(new URL(`${callback}?state=${params.get('state')}&code=windows`)), 'ready');
  assert.equal((await app.desktopResult(desktop.id)).session.accessToken, 'test-session');
  assert.deepEqual(codes, ['phone','tv','windows']);

  const codeVerifier = 'v'.repeat(43);
  const session = await app.exchangeMyAnimeList({ code: 'mal-code', codeVerifier, redirectUri: malCallback });
  assert.deepEqual([session.accessToken, session.refreshToken], ['mal-session', 'mal-refresh']);
  assert.equal((await app.refreshMyAnimeList({ refreshToken: 'old' })).accessToken, 'mal-session');
  const shared = { client_id: '456', client_secret: 'mal-test-only' };
  assert.deepEqual(mal, [
    { ...shared, grant_type: 'authorization_code', redirect_uri: malCallback, code: 'mal-code', code_verifier: codeVerifier },
    { ...shared, grant_type: 'refresh_token', refresh_token: 'old' },
  ]);
  const foreign = new URLSearchParams({ client_id: '456', redirect_uri: 'https://example.org', grant_type: 'authorization_code', code: 'x', code_verifier: codeVerifier });
  assert.equal((await localFetch(service.replace('anilist', 'myanimelist'), { method: 'POST', body: foreign })).status, 400);
});
