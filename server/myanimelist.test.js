import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { requestMyAnimeList } from './myanimelist.js';

const originalFetch = globalThis.fetch;
const authorization = 'Bearer test-access-token';
afterEach(() => { globalThis.fetch = originalFetch; });

test('user and list requests use the fixed MAL API and preserve queries and responses', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ id: 7, name: 'Viewer' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Retry-After': '4' },
    });
  };
  const user = await requestMyAnimeList({ path: '/users/@me', search: '?fields=id,name,picture', authorization });
  assert.equal(user.status, 200);
  assert.deepEqual(JSON.parse(user.body), { id: 7, name: 'Viewer' });
  assert.equal(user.retryAfter, '4');
  await requestMyAnimeList({ path: '/users/@me/animelist', search: '?fields=list_status&limit=1000&offset=1000', authorization });
  assert.equal(calls[0].url, 'https://api.myanimelist.net/v2/users/@me?fields=id,name,picture');
  assert.equal(calls[1].url, 'https://api.myanimelist.net/v2/users/@me/animelist?fields=list_status&limit=1000&offset=1000');
  for (const call of calls) {
    assert.equal(call.options.method, 'GET');
    assert.deepEqual(call.options.headers, { Accept: 'application/json', Authorization: authorization });
    assert.equal(call.options.body, undefined);
    assert.ok(call.options.signal instanceof AbortSignal);
  }
});

test('list updates and deletion forward only the approved methods and form body', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return new Response('', { status: 200 });
  };
  const body = Buffer.from('status=watching&num_watched_episodes=4');
  await requestMyAnimeList({
    method: 'PUT', path: '/anime/21/my_list_status', authorization,
    contentType: 'application/x-www-form-urlencoded;charset=UTF-8', body,
  });
  await requestMyAnimeList({ method: 'DELETE', path: '/anime/21/my_list_status', authorization });
  assert.equal(calls[0].url, 'https://api.myanimelist.net/v2/anime/21/my_list_status');
  assert.equal(calls[0].options.method, 'PUT');
  assert.equal(calls[0].options.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(calls[0].options.body, body);
  assert.equal(calls[1].options.method, 'DELETE');
  assert.equal(calls[1].options.body, undefined);
});

test('upstream authorization and rate-limit responses pass through unchanged', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ message: 'Too many requests' }), {
    status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '17' },
  });
  const result = await requestMyAnimeList({ path: '/users/@me', authorization });
  assert.equal(result.status, 429);
  assert.equal(result.retryAfter, '17');
  assert.deepEqual(JSON.parse(result.body), { message: 'Too many requests' });
});

test('unknown routes, methods, missing tokens, and unsupported updates never call upstream', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; throw new Error('unexpected'); };
  const attempts = [
    [{ path: '/users/@me', authorization: '' }, 401],
    [{ path: '/users/@me', authorization: 'Basic nope' }, 401],
    [{ path: '/anime/0/my_list_status', method: 'DELETE', authorization }, 404],
    [{ path: '/users/@me', method: 'POST', authorization }, 405],
    [{ path: '/users/@me', search: 'fields=id', authorization }, 400],
    [{ path: '/anime/21/my_list_status', method: 'PUT', authorization, contentType: 'application/json', body: '{}' }, 415],
    [{ path: '/anime/21/my_list_status', method: 'PUT', authorization, contentType: 'application/x-www-form-urlencoded', body: Buffer.alloc(32 * 1024 + 1) }, 413],
  ];
  for (const [options, status] of attempts) {
    await assert.rejects(requestMyAnimeList(options), error => error.status === status);
  }
  assert.equal(called, false);
});

test('Node network failures retain a useful sanitized status and cause', async () => {
  globalThis.fetch = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); };
  await assert.rejects(requestMyAnimeList({ path: '/users/@me', authorization }), error => {
    assert.equal(error.status, 503);
    assert.equal(error.message, "Couldn't reach MyAnimeList (ECONNRESET).");
    return true;
  });
});
