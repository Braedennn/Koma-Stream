import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { cancelPairing, pairingStatus, startPairing } from './pairing.js';

const opened = new Set();
let sequence = 0;

afterEach(() => {
  for (const id of opened) cancelPairing(id);
  opened.clear();
});

async function begin(provider = 'anilist', overrides = {}) {
  const state = `state-${++sequence}`;
  const verifier = `test-verifier-${'x'.repeat(52)}`;
  const options = {
    provider,
    clientId: `client-${provider}`,
    redirectUri: `http://localhost:4000/auth/${provider}`,
    state,
    verifier,
    host: '127.0.0.1',
    ...overrides,
  };
  const pair = await startPairing(options);
  opened.add(pair.id);
  return { ...pair, origin: new URL(pair.url).origin, provider, state, verifier };
}

function callback(pair, { code = 'authorization-code', state = pair.state, provider = pair.provider } = {}) {
  const url = new URL(`http://localhost:4000/auth/${provider}`);
  if (code !== null) url.searchParams.set('code', code);
  if (state !== null) url.searchParams.set('state', state);
  return url.href;
}

async function request(url, options = {}) {
  return fetch(url, {
    redirect: 'manual',
    ...options,
    headers: { Connection: 'close', ...(options.headers || {}) },
  });
}

async function submit(pair, value, options = {}) {
  const json = options.json || false;
  const headers = { 'Content-Type': json ? 'application/json' : 'application/x-www-form-urlencoded' };
  if (options.origin !== null) headers.Origin = options.origin || pair.origin;
  const body = options.body !== undefined
    ? options.body
    : json ? JSON.stringify({ url: value }) : new URLSearchParams({ url: value }).toString();
  return request(`${pair.url}/callback`, { method: 'POST', headers, body });
}

async function requestWithHost(url, host) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { headers: { Host: host, Connection: 'close' } }, res => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    req.on('error', reject);
    req.end();
  });
}

async function authorizationRedirect(pair) {
  const page = await request(pair.url);
  const html = await page.text();
  const href = /href="([^"]+\/authorize)"/.exec(html)?.[1];
  assert.ok(href, 'phone page has an authorization link');
  const response = await request(new URL(href, pair.url));
  assert.equal(response.status, 302);
  await response.text();
  return new URL(response.headers.get('location'));
}

async function chunkedSubmit(pair, chunks) {
  return new Promise((resolve, reject) => {
    const url = new URL(`${pair.url}/callback`);
    const req = http.request(url, {
      method: 'POST',
      headers: {
        Connection: 'close',
        Origin: pair.origin,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    }, res => {
      const pieces = [];
      res.on('data', piece => pieces.push(piece));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(pieces).toString('utf8') }));
    });
    req.on('error', reject);
    for (const chunk of chunks) req.write(chunk);
    req.end();
  });
}

test('waiting page, authorization callback, ready polling, and cancellation', async () => {
  const before = Date.now();
  const pair = await begin();
  assert.match(pair.id, /^[A-Za-z0-9_-]{22,}$/);
  assert.ok(Buffer.from(pair.id, 'base64url').length >= 16);
  assert.ok(pair.expiresAt >= before + 10 * 60 * 1000);
  assert.ok(pair.expiresAt <= Date.now() + 10 * 60 * 1000);
  assert.deepEqual(pairingStatus(pair.id), { status: 'waiting', expiresAt: pair.expiresAt });

  const page = await request(pair.url);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.equal(page.headers.get('referrer-policy'), 'same-origin', 'no-referrer would turn the real browser form Origin into null');
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal(page.headers.get('access-control-allow-origin'), null);
  const html = await page.text();
  assert.match(html, /<form method="post"/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.match(html, /browser error is expected/);
  assert.match(html, /Copy the <strong>localhost callback URL<\/strong>/);
  assert.match(html, /name="url" type="text" inputmode="url"/);
  assert.match(html, /Koma adds <strong>http:\/\/<\/strong>/);
  assert.doesNotMatch(html, /<script/i);

  const authorization = await authorizationRedirect(pair);
  assert.equal(authorization.origin + authorization.pathname, 'https://anilist.co/api/v2/oauth/authorize');
  assert.equal(authorization.searchParams.get('client_id'), 'client-anilist');
  assert.equal(authorization.searchParams.get('redirect_uri'), 'http://localhost:4000/auth/anilist');
  assert.equal(authorization.searchParams.get('response_type'), 'code');
  assert.equal(authorization.searchParams.get('state'), pair.state);
  assert.equal(authorization.searchParams.has('code_challenge'), false);

  const callbackUrl = callback(pair, { code: 'ani-code-secret' });
  const accepted = await submit(pair, callbackUrl);
  assert.equal(accepted.status, 200);
  const success = await accepted.text();
  assert.doesNotMatch(success, /ani-code-secret/);
  assert.doesNotMatch(success, /localhost:4000\/auth\/anilist\?code/);
  const ready = { status: 'ready', code: 'ani-code-secret', expiresAt: pair.expiresAt };
  assert.deepEqual(pairingStatus(pair.id), ready);
  assert.deepEqual(pairingStatus(pair.id), ready, 'ready survives repeated local polling');

  const missing = await request(`${pair.origin}/not-a-pairing-path`);
  assert.equal(missing.status, 404);
  await missing.text();
  assert.equal(cancelPairing(pair.id), true);
  assert.deepEqual(pairingStatus(pair.id), { status: 'cancelled' });
  assert.equal('code' in pairingStatus(pair.id), false);
  assert.equal(cancelPairing(pair.id), false);
});

test('both providers accept full and scheme-less localhost callback pastes', async () => {
  for (const provider of ['anilist', 'myanimelist']) {
    for (const schemeless of [false, true]) {
      const pair = await begin(provider);
      const full = callback(pair, { code: `${provider}-${schemeless ? 'short' : 'full'}-code` });
      const accepted = await submit(pair, schemeless ? full.replace(/^http:\/\//, '') : full);
      assert.equal(accepted.status, 200);
      await accepted.text();
      assert.deepEqual(pairingStatus(pair.id), {
        status: 'ready', code: `${provider}-${schemeless ? 'short' : 'full'}-code`, expiresAt: pair.expiresAt,
      });
    }
  }
});

test('a new pairing attempt uses the current LAN address with an explicit HTTP scheme', async () => {
  const first = await begin('anilist', { host: '192.168.0.212' });
  assert.match(first.url, /^http:\/\/192\.168\.0\.212:\d+\/pair\//);
  const second = await begin('anilist', { host: '192.168.0.213' });
  assert.match(second.url, /^http:\/\/192\.168\.0\.213:\d+\/pair\//);
  assert.deepEqual(pairingStatus(first.id), { status: 'cancelled' });
  assert.deepEqual(pairingStatus(second.id), { status: 'waiting', expiresAt: second.expiresAt });
});

test('wrong state, provider, redirect components, fragments, and malformed callbacks are rejected without consuming the session', async () => {
  const pair = await begin();
  const attempts = [
    callback(pair, { code: 'wrong-state-code', state: 'attacker-state' }),
    callback(pair, { code: 'wrong-provider-code', provider: 'myanimelist' }),
    callback(pair, { code: 'wrong-host-code' }).replace('localhost', 'example.com'),
    callback(pair, { code: 'wrong-port-code' }).replace(':4000', ':4001'),
    callback(pair, { code: 'wrong-protocol-code' }).replace('http:', 'https:'),
    `${callback(pair, { code: 'fragment-code' })}#access_token=fragment-secret`,
    `http://localhost:4000/auth/anilist?access_token=query-token&state=${encodeURIComponent(pair.state)}`,
    callback(pair, { code: '', state: pair.state }),
    'not an absolute URL',
    `localhost:4000.evil/auth/anilist?code=lookalike-code&state=${encodeURIComponent(pair.state)}`,
    `localhost:4000@evil/auth/anilist?code=userinfo-code&state=${encodeURIComponent(pair.state)}`,
    'http://localhost:4000/auth/anilist?code=bad%ZZ&state=' + encodeURIComponent(pair.state),
  ];
  for (const value of attempts) {
    const response = await submit(pair, value);
    assert.equal(response.status, 400, value);
    const html = await response.text();
    assert.doesNotMatch(html, /wrong-state-code|wrong-provider-code|wrong-host-code|wrong-port-code|wrong-protocol-code|fragment-code|fragment-secret|query-token|bad%ZZ/);
    assert.deepEqual(pairingStatus(pair.id), { status: 'waiting', expiresAt: pair.expiresAt });
  }

  const badJson = await submit(pair, null, { json: true, body: '{"url":' });
  assert.equal(badJson.status, 400);
  await badJson.text();
  const duplicate = await submit(pair, null, { body: `url=${encodeURIComponent(callback(pair))}&url=${encodeURIComponent(callback(pair))}` });
  assert.equal(duplicate.status, 400);
  await duplicate.text();

  const accepted = await submit(pair, callback(pair, { code: 'first-code' }));
  assert.equal(accepted.status, 200);
  await accepted.text();
  const replay = await submit(pair, callback(pair, { code: 'second-code' }));
  assert.equal(replay.status, 409);
  const replayHtml = await replay.text();
  assert.doesNotMatch(replayHtml, /first-code|second-code/);
  assert.deepEqual(pairingStatus(pair.id), { status: 'ready', code: 'first-code', expiresAt: pair.expiresAt });
});

test('origin checking, declared and chunked body limits, and unsupported media types', async () => {
  const pair = await begin();
  const wrongHost = await requestWithHost(pair.url, 'evil.example');
  assert.equal(wrongHost, 403);
  assert.deepEqual(pairingStatus(pair.id), { status: 'waiting', expiresAt: pair.expiresAt });
  const wrongOrigin = await submit(pair, callback(pair, { code: 'origin-code' }), { origin: 'http://evil.example' });
  assert.equal(wrongOrigin.status, 403);
  assert.equal(wrongOrigin.headers.get('access-control-allow-origin'), null);
  const wrongHtml = await wrongOrigin.text();
  assert.doesNotMatch(wrongHtml, /origin-code/);
  assert.deepEqual(pairingStatus(pair.id), { status: 'waiting', expiresAt: pair.expiresAt });

  const oversized = await submit(pair, null, { body: 'x'.repeat(16 * 1024 + 1) });
  assert.equal(oversized.status, 413);
  await oversized.text();
  const chunked = await chunkedSubmit(pair, ['x'.repeat(7000), 'x'.repeat(7000), 'x'.repeat(7000)]);
  assert.equal(chunked.status, 413);
  assert.deepEqual(pairingStatus(pair.id), { status: 'waiting', expiresAt: pair.expiresAt });

  const unsupported = await request(`${pair.url}/callback`, {
    method: 'POST',
    headers: { Origin: pair.origin, 'Content-Type': 'text/plain' },
    body: callback(pair),
  });
  assert.equal(unsupported.status, 415);
  await unsupported.text();

  const accepted = await submit(pair, callback(pair, { code: 'no-origin-code' }), { origin: null });
  assert.equal(accepted.status, 200, 'Origin is checked when supplied, not required for non-browser clients');
  await accepted.text();
  assert.equal(pairingStatus(pair.id).code, 'no-origin-code');
});

test('MyAnimeList uses the plain PKCE challenge without exposing the verifier in the phone page', async () => {
  const pair = await begin('myanimelist');
  const page = await request(pair.url);
  const html = await page.text();
  assert.equal(html.includes(pair.verifier), false);
  assert.equal(html.includes('code_challenge'), false);

  const authorization = await authorizationRedirect(pair);
  assert.equal(authorization.origin + authorization.pathname, 'https://myanimelist.net/v1/oauth2/authorize');
  assert.equal(authorization.searchParams.get('response_type'), 'code');
  assert.equal(authorization.searchParams.get('code_challenge'), pair.verifier);
  assert.equal(authorization.searchParams.get('code_challenge_method'), 'plain');
  assert.equal(authorization.searchParams.get('redirect_uri'), 'http://localhost:4000/auth/myanimelist');
  assert.equal(authorization.searchParams.get('state'), pair.state);

  const accepted = await submit(pair, callback(pair, { code: 'mal-code-secret' }), { json: true });
  assert.equal(accepted.status, 200);
  const htmlAccepted = await accepted.text();
  assert.equal(htmlAccepted.includes('mal-code-secret'), false);
  assert.deepEqual(pairingStatus(pair.id), { status: 'ready', code: 'mal-code-secret', expiresAt: pair.expiresAt });
});

test('provider errors are safe, persistent results and cannot be replayed', async () => {
  const pair = await begin();
  const url = new URL(`http://localhost:4000/auth/${pair.provider}`);
  url.searchParams.set('error', 'access_denied');
  url.searchParams.set('error_description', 'The user declined access');
  url.searchParams.set('state', pair.state);
  const accepted = await submit(pair, url.href);
  assert.equal(accepted.status, 200);
  const html = await accepted.text();
  assert.equal(html.includes('The user declined access'), false);
  const expected = { status: 'error', error: 'access_denied', expiresAt: pair.expiresAt };
  assert.deepEqual(pairingStatus(pair.id), expected);
  assert.deepEqual(pairingStatus(pair.id), expected);
  const replay = await submit(pair, callback(pair, { code: 'later-code' }));
  assert.equal(replay.status, 409);
  await replay.text();
  assert.deepEqual(pairingStatus(pair.id), expected);
});

test('starting a replacement cancels only the old session and mismatched cancellation is harmless', async () => {
  const first = await begin();
  const second = await begin();
  assert.notEqual(first.id, second.id);
  assert.deepEqual(pairingStatus(first.id), { status: 'cancelled' });
  assert.deepEqual(pairingStatus(second.id), { status: 'waiting', expiresAt: second.expiresAt });
  assert.equal(cancelPairing(first.id), false);
  assert.deepEqual(pairingStatus(second.id), { status: 'waiting', expiresAt: second.expiresAt });
  assert.equal(cancelPairing('unknown-id'), false);
  assert.deepEqual(pairingStatus('unknown-id'), { status: 'waiting' });

  const accepted = await submit(second, callback(second, { code: 'replacement-code' }));
  assert.equal(accepted.status, 200);
  await accepted.text();
  assert.equal(pairingStatus(second.id).code, 'replacement-code');
  assert.deepEqual(pairingStatus(first.id), { status: 'cancelled' });
});

test('required OAuth inputs and exact redirect URI are validated before replacing an active session', async () => {
  const pair = await begin();
  await assert.rejects(startPairing({
    provider: 'myanimelist', clientId: 'client', redirectUri: 'http://localhost:4000/auth/myanimelist',
    state: 'state', host: '127.0.0.1',
  }), /verifier/i);
  await assert.rejects(startPairing({
    provider: 'anilist', clientId: 'client', redirectUri: 'http://localhost:4000/auth/myanimelist',
    state: 'state', host: '127.0.0.1',
  }), /redirect URI/i);
  assert.deepEqual(pairingStatus(pair.id), { status: 'waiting', expiresAt: pair.expiresAt });
});
