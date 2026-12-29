import assert from 'node:assert/strict';
import test from 'node:test';
import { checkDubs } from '../public/js/dub-alerts.js';

test('a new dub is told once, and never on the first look or a failed one', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  let dubbed = 8, up = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async url => ({ ok: up, json: async () => (url.includes('/api/media')
    ? { media: [{ title: { english: 'Zero Believers' } }] }
    : { episodes: Array.from({ length: 12 }, (_, i) => ({ num: i + 1, dub: i < dubbed })) }) });
  const told = [];
  const round = async () => {
    const seen = JSON.parse(store.get('k') || '{}');
    for (const s of Object.values(seen)) s.at = 1; // long ago
    store.set('k', JSON.stringify(seen));
    await checkDubs([7], 'k', x => told.push(x));
  };
  try {
    await round();
    dubbed = 9; up = false;
    await round();
    assert.deepEqual(told, []);
    up = true;
    await round(); await round();
    assert.deepEqual(told, [{ id: 7, episode: 9, title: 'Zero Believers' }]);
  } finally { globalThis.fetch = realFetch; delete globalThis.localStorage; }
});
