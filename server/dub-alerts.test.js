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

test('a poster says which list its show is on: picked here first, then what was watched, then the account', async () => {
  const store = new Map();
  globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  globalThis.dispatchEvent ??= () => true;
  globalThis.addEventListener ??= () => {};
  try {
    const s = await import('../public/js/store.js');
    const pull = [['CURRENT', 1], ['PLANNING', 2], ['COMPLETED', 3], ['PAUSED', 4], ['DROPPED', 5]]
      .map(([status, mediaId]) => ({ mediaId, status, progress: 0 }));
    s.mergeRemote(pull.filter(e => e.status !== 'DROPPED'), pull);
    assert.deepEqual([1, 2, 3, 4, 5, 6].map(id => s.placeOf(id)), ['watching', 'planned', 'watched', 'hold', 'dropped', '']);
    assert.deepEqual(Object.keys(s.remoteContinueMap()), ['1'], 'only Watching feeds Continue watching');
    s.setShelf(4, 'dropped');
    assert.equal(s.placeOf(4), 'dropped');
    s.writeProgress(2, { ep: 1, t: 60, dur: 1400, at: 1 });
    assert.equal(s.placeOf(2), 'watching', 'started here since it was planned');
    assert.equal(s.resumePoint(2)?.t, 60, 'and it goes on from there');
    s.writeProgress(2, { ep: 1, t: 1390, dur: 1400, at: 1 });
    assert.equal(s.resumePoint(2), null, 'the last seconds are not worth going back to');
    s.toggleList(6);
    assert.equal(s.placeOf(6), 'list');
    s.setWatched(6, 1, true);
    assert.equal(s.placeOf(6, 1), 'watched');
    s.toggleList(1);
    assert.equal(s.placeOf(1), '', 'off My list is off the account too');
  } finally { delete globalThis.localStorage; }
});
