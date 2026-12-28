import assert from 'node:assert/strict';
import test from 'node:test';

// The account modules only need storage, events and a network.
const stored = new Map();
globalThis.localStorage = {
  getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: key => stored.delete(key),
};
globalThis.sessionStorage = globalThis.localStorage;
const bus = new EventTarget();
globalThis.addEventListener = bus.addEventListener.bind(bus);
globalThis.dispatchEvent = bus.dispatchEvent.bind(bus);
globalThis.document = Object.assign(new EventTarget(), { documentElement: { classList: { contains: () => false }, dataset: {} }, hidden: false });
globalThis.location ??= { search: '', hash: '', href: 'http://localhost/' };

const day = 86400e3;
stored.set('koma.anilist', JSON.stringify({ token: 'al', expires: Date.now() + day, user: { id: 1, name: 'Ani' } }));
stored.set('koma.myanimelist', JSON.stringify({ token: 'old', refreshToken: 'r1', expires: Date.now() + day, user: { id: 2, name: 'Mal' } }));
stored.set('koma.account.provider', 'anilist');

let refresh = () => ({ status: 200, body: { accessToken: 'new', refreshToken: 'r2', expiresIn: 3600 } });
const calls = [];
const reply = ({ status, body }) => new Response(JSON.stringify(body), { status });
globalThis.fetch = async (url, options = {}) => {
  calls.push(String(url));
  if (String(url).includes('graphql')) return reply({ status: 200, body: { data: { MediaListCollection: { lists: [] } } } });
  if (String(url).endsWith('/refresh')) return reply(await refresh());
  if (String(url).startsWith('/api/myanimelist')) {
    return new Headers(options.headers).get('Authorization') === 'Bearer new'
      ? reply({ status: 200, body: { data: [] } }) : reply({ status: 401, body: {} });
  }
  return reply({ status: 200, body: { media: [] } });
};
const settle = () => new Promise(resolve => setTimeout(resolve, 60));
const saved = name => JSON.parse(stored.get(`koma.${name}`));
const account = await import('../public/js/account.js');
const active = () => account.account()?.name;

test('switching uses the saved sign-in and never starts another one', async () => {
  assert.equal(active(), 'Ani');
  assert.equal(account.savedAccounts().length, 2);
  assert.equal(account.switchAccount('myanimelist'), true);
  assert.equal(active(), 'Mal');
  await settle();
  assert.equal(saved('myanimelist').token, 'new'); // renewed on its own
  assert.equal(account.switchAccount('anilist'), true);
  assert.equal(active(), 'Ani');
  assert.equal(stored.get('koma.account.provider'), 'anilist');
  assert.equal(saved('myanimelist').token, 'new');
  assert.ok(!calls.some(url => /authorize|exchange/.test(url)));
});

test('a renewal that finishes after switching away is still saved', async () => {
  const { setSession } = await import('../public/js/myanimelist.js');
  setSession({ accessToken: 'old', refreshToken: 'r3' });
  let release;
  refresh = () => new Promise(resolve => { release = () => resolve({ status: 200, body: { accessToken: 'new', refreshToken: 'r4', expiresIn: 3600 } }); });
  account.switchAccount('myanimelist');
  await settle();
  account.switchAccount('anilist');
  release();
  await settle();
  assert.equal(saved('myanimelist').refreshToken, 'r4');
  assert.equal(active(), 'Ani');
});

test('an outage keeps the sign-in and a refusal ends it', async () => {
  const { setSession } = await import('../public/js/myanimelist.js');
  setSession({ accessToken: 'old', refreshToken: 'r5' });
  refresh = () => ({ status: 503, body: { error: 'down' } });
  account.switchAccount('myanimelist');
  await settle();
  assert.equal(active(), 'Mal');
  refresh = () => ({ status: 401, body: { error: 'refused' } });
  account.switchAccount('myanimelist');
  await settle();
  assert.equal(active(), undefined);
  assert.deepEqual(account.savedAccounts().map(item => item.user.name), ['Ani']); // still one step away
  setSession({ accessToken: 'new', refreshToken: 'r6' }, { id: 2, name: 'Mal' });
});

test('signing out of one account leaves the other signed in', async () => {
  account.switchAccount('myanimelist');
  account.signOut();
  assert.equal(active(), 'Ani');
  assert.equal(saved('myanimelist').token, undefined);
  account.signOut();
  assert.equal(active(), undefined);
  assert.equal(stored.get('koma.account.provider'), '');
  assert.equal(account.switchAccount('myanimelist'), false);
  await settle();
});
