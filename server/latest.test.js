import test from 'node:test';
import assert from 'node:assert/strict';
import { pickLatest } from './api.js';

test('latest releases: one entry per show with its newest episode, and nothing that is not out', () => {
  const now = 1_000_000;
  const show = (id, more = {}) => ({ id, popularity: 5000, isAdult: false, ...more });
  const rows = [
    { episode: 3, airingAt: now - 500, media: show(1) },
    { episode: 4, airingAt: now - 100, media: show(1) },
    { episode: 5, airingAt: now + 100, media: show(1) },      // airs later today
    { episode: 9, airingAt: now - 50, media: show(2) },
    { episode: 1, airingAt: now - 10, media: show(3, { isAdult: true }) },
    { episode: 1, airingAt: now - 10, media: show(4, { popularity: 12 }) },
    { episode: 1, airingAt: now - 8 * 86400, media: show(5) }, // too old
    { episode: 11, airingAt: now - 300, media: show(6) },      // two at once: the higher number
    { episode: 12, airingAt: now - 300, media: show(6) },
    { episode: 1, airingAt: now - 10, media: null },
  ];
  assert.deepEqual(pickLatest(rows, now).map(m => [m.id, m.latest.episode]), [[2, 9], [1, 4], [6, 12]]);
});
