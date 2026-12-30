import test from 'node:test';
import assert from 'node:assert/strict';
import * as koma from './site-limit.js';

// The streaming server has its own copy; newer Node versions can load it as it is.
const copies = { koma };
try { copies.anivault = await import('../servers/anivault-scraper/src/utils/site-limit.ts'); } catch { /* no TypeScript support here */ }

const resting = seconds => Object.assign(new Error('resting'), { seconds });
for (const [name, { askSite, addressOf, takeTurn, rest, restLeft }] of Object.entries(copies)) {
  test(`${name}: a burst goes out a few at a time and spaced, and failures free their place`, async () => {
    let active = 0, most = 0;
    const starts = [];
    const jobs = Array.from({ length: 12 }, (_, i) => takeTurn('burst.test', async () => {
      starts.push(Date.now());
      most = Math.max(most, ++active);
      await new Promise(done => setTimeout(done, 60));
      active--;
      if (i % 3 === 0) throw new Error('site error');
      return i;
    }, resting, 20));
    const results = await Promise.allSettled(jobs);
    assert.equal(starts.length, 12);
    assert.ok(most > 1 && most <= 4, `${most} at once`);
    assert.ok(starts.at(-1) - starts[0] >= 11 * 20 - 30, 'spaced out');
    assert.equal(results.filter(r => r.status === 'rejected').length, 4);
  });

  test(`${name}: a site at rest is not asked, waiting requests included, and other sites carry on`, async () => {
    let sent = 0;
    const send = async () => { sent++; rest('rest.test', '30'); };
    await takeTurn('rest.test', send, resting, 0);
    await assert.rejects(takeTurn('rest.test', send, resting, 0), error => error.seconds > 28 && error.seconds <= 30);
    assert.equal(sent, 1);
    assert.equal(await takeTurn('other.test', async () => 'ok', resting), 'ok');
  });

  test(`${name}: a site that lost its address is found at the next, and stays there`, async () => {
    const asked = [], gone = new Set(['anikoto.me']);
    const ask = async address => {
      asked.push(address);
      if (gone.has(address)) throw new Error('ENOTFOUND');
      return address;
    };
    const both = await Promise.all([askSite('anikoto.me', ask), askSite('anikoto.me', ask)]);
    assert.deepEqual(both, ['anikototv.bz', 'anikototv.bz'], 'failing together moves on once');
    assert.equal(await askSite('anikoto.me', ask), 'anikototv.bz');
    assert.deepEqual([asked.length, addressOf('anikoto.me'), addressOf('other.test')], [5, 'anikototv.bz', 'other.test']);
    // A refusal is an answer, and a site with one address is asked twice there.
    await assert.rejects(askSite('anikoto.me', async () => { throw Object.assign(new Error('refused'), { response: {} }); }), /refused/);
    assert.equal(addressOf('anikoto.me'), 'anikototv.bz');
    gone.add('other.test'); asked.length = 0;
    await assert.rejects(askSite('other.test', ask), /ENOTFOUND/);
    assert.deepEqual(asked, ['other.test', 'other.test']);
  });

  test(`${name}: reads every form of Retry-After`, () => {
    rest('date.test', new Date(Date.now() + 90e3).toUTCString());
    assert.ok(Math.abs(restLeft('date.test') - 90) <= 2);
    rest('none.test', null);
    assert.equal(restLeft('none.test'), 60);
    rest('odd.test', 'soon');
    assert.equal(restLeft('odd.test'), 60);
    rest('huge.test', '1797979076');
    assert.equal(restLeft('huge.test'), 3600);
    assert.equal(restLeft('never.test'), 0);
  });
}
