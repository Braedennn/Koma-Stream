import assert from 'node:assert/strict';
import { test } from 'node:test';
import { seasonChain, watchOrder } from '../public/js/api.js';

test('a season list with a failed answer is asked for again, a whole one is kept', async t => {
  const link = (relationType, id) => ({ relationType, node: { id, type: 'ANIME', format: 'TV' } });
  const shows = {
    1: { id: 1, format: 'TV', relations: { edges: [link('SEQUEL', 2), link('SIDE_STORY', 3)] } },
    2: { id: 2, format: 'TV', relations: { edges: [] } },
    3: { id: 3, format: 'OVA', relations: { edges: [] } },
  };
  let online = false, asked = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    asked++;
    if (!online) throw new TypeError('offline');
    return Response.json(shows[url.split('/').pop()]);
  });
  const ids = list => list.map(m => m.id);
  assert.deepEqual(ids(await seasonChain(shows[1])), [1]);
  assert.deepEqual(ids((await watchOrder(shows[1])).line), [1]);
  online = true;
  assert.deepEqual(ids(await seasonChain(shows[1])), [1, 2]);
  const order = await watchOrder(shows[1]);
  assert.deepEqual([ids(order.line), order.extras.length], [[1, 2], 1]);
  const before = asked;
  await seasonChain(shows[2]);
  await watchOrder(shows[2]);
  assert.equal(asked, before);
});
