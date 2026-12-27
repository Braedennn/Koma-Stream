import test from 'node:test';
import assert from 'node:assert/strict';
import { heavenSearch } from './part-map.js';

test('a source site that stalls once is asked again, and one that answers is not', async t => {
  const page = '<a href="anime.php?abc"><div class="fastname">Some Show</div></a>';
  let asked = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    if (++asked === 1) throw new DOMException('stalled', 'TimeoutError');
    return new Response(page);
  });
  await heavenSearch('Some Show');
  assert.equal(asked, 2);
  await heavenSearch('Another Show');
  assert.equal(asked, 3);
});
