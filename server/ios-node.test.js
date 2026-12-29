import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';
import zlib from 'node:zlib';
import { phoneFetch, rememberDoors, reopenDoors } from '../ios/node/phone.js';

test('the iPhone’s fetch answers like the real one', async () => {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    seen.push([req.method, req.url, body, req.headers.cookie]);
    if (req.url === '/zip') return res.writeHead(200, { 'Content-Encoding': 'gzip', 'X-A': '1' }).end(zlib.gzipSync('packed'));
    if (req.url === '/away') return res.writeHead(302, { Location: '/zip' }).end();
    if (req.url === '/none') return res.writeHead(204).end();
    if (req.url === '/slow') return;
    if (req.url === '/cut') { res.writeHead(200, { 'Content-Length': 10 }); res.write('half'); return setTimeout(() => res.destroy(), 20); }
    res.writeHead(404, 'Nope', { 'Content-Type': 'application/json' }).end(JSON.stringify({ type: req.headers['content-type'] }));
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const at = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const get of [fetch, phoneFetch]) {
      const zip = await get(`${at}/away`, { method: 'POST', body: 'a=1', headers: { cookie: 'c=1' } });
      assert.deepEqual([zip.status, zip.ok, zip.url, zip.redirected, zip.headers.get('x-a'), await zip.text()], [200, true, `${at}/zip`, true, '1', 'packed']);
      assert.deepEqual(seen.splice(0), [['POST', '/away', 'a=1', 'c=1'], ['GET', '/zip', '', 'c=1']]);
      assert.equal((await get(`${at}/away`, { redirect: 'manual' })).status, 302);
      await assert.rejects(get(`${at}/away`, { redirect: 'error' }), { name: 'TypeError', message: 'fetch failed' });
      const lost = await get(new URL(`${at}/x`), { method: 'PUT', body: new URLSearchParams({ q: 'ä' }) });
      assert.deepEqual([lost.status, lost.statusText, await lost.clone().json()], [404, 'Nope', { type: 'application/x-www-form-urlencoded;charset=UTF-8' }]);
      assert.equal(seen.at(-1)[2], 'q=%C3%A4');
      assert.equal((await get(`${at}/none`)).body, null);
      await assert.rejects(get(`${at}/slow`, { signal: AbortSignal.timeout(60) }), { name: 'TimeoutError' });
      await assert.rejects((await get(`${at}/cut`)).text());
      await assert.rejects(get('http://127.0.0.1:1/'), { name: 'TypeError', message: 'fetch failed' });
      seen.length = 0;
    }
  } finally { server.close(); server.closeAllConnections(); }
});

test('after a nap every door opens again on the same address', async () => {
  rememberDoors();
  const server = http.createServer((req, res) => res.end('here')), gone = http.createServer();
  server.listen(0, '127.0.0.1'); gone.listen(0, '127.0.0.1');
  await Promise.all([once(server, 'listening'), once(gone, 'listening')]);
  const { port } = server.address();
  gone.close();
  await reopenDoors();
  await reopenDoors();
  assert.equal(server.address().port, port);
  assert.equal(await (await phoneFetch(`http://127.0.0.1:${port}/`)).text(), 'here');
  assert.equal(gone.listening, false);
  server.close(); server.closeAllConnections();
});
