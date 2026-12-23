import test from 'node:test';
import assert from 'node:assert/strict';
import { columnOf, inColumn, pickInColumn } from '../public/js/tv-grid.js';

const box = (l, w) => ({ l, r: l + w, cx: l + w / 2, w });
const cards = [0, 200, 400, 600].map(l => box(l, 180));

test('up and down stay in the column, and take the nearest thing when it is empty', () => {
  assert.equal(pickInColumn(cards, box(400, 180)), 2);
  assert.equal(pickInColumn(cards.slice(0, 2), box(600, 180)), 1);
  assert.equal(pickInColumn([box(0, 180.4), box(200, 180)], box(210, 100)), 1);
  assert.equal(inColumn(cards[0], box(600, 180)), false);
});

test('from something as wide as the screen, down lands on the first card', () => {
  assert.equal(pickInColumn([box(0, 180), box(200, 180.3), box(400, 180.1)], columnOf(box(0, 1300), 1440)), 0);
  assert.deepEqual(columnOf(box(200, 180), 1440), box(200, 180));
});
