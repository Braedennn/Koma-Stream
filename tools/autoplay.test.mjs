import assert from 'node:assert/strict';
import test from 'node:test';
import { nextPlayable, sleepStops } from '../public/js/autoplay.js';

const list = [1, 2, 3, 4, 5].map(n => ({ n, later: n === 5 }));

test('skipping filler lands on the next story episode', () => {
  const filler = new Set([2, 3]);
  assert.equal(nextPlayable(list, list[0]).n, 2);
  assert.equal(nextPlayable(list, list[0], n => filler.has(n)).n, 4);
  assert.equal(nextPlayable(list, list[3], n => filler.has(n)), null, 'an unaired episode never plays');
  assert.equal(nextPlayable(list, list[0], n => n > 1), null, 'nothing but filler is left');
});

test('the sleep timer stops after the chosen episode, even when that one is skipped', () => {
  assert.equal(sleepStops(0, { n: 2 }), false);
  assert.equal(sleepStops(3, { n: 3 }), false);
  assert.equal(sleepStops(3, { n: 4 }), true);
  assert.equal(sleepStops(2, nextPlayable(list, list[0], n => n === 2 || n === 3)), true);
  assert.equal(sleepStops(4, { media: {}, episode: { n: 1 } }), true, 'a new season starts at 1 again');
});
