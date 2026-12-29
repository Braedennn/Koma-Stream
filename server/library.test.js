import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('a saved episode plays from its file, in parts, until it is deleted', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'koma-library-')), before = process.env.KOMA_DATA_DIR, realFetch = globalThis.fetch;
  process.env.KOMA_DATA_DIR = dir;
  globalThis.fetch = async url => (String(url).includes('graphql')
    ? Response.json({ data: { Media: { id: 7, title: { english: 'Zero Believers' }, coverImage: { large: 'https://img.example/7.jpg' } } } })
    : new Response(Buffer.from('jpeg')));
  const video = join(dir, 'Zero Believers - Episode 9 (Dub).mp4'), subs = video.replace('.mp4', '.srt');
  writeFileSync(video, '0123456789');
  writeFileSync(subs, '1\n00:00:01,500 --> 00:00:02,000\nHello, you\n');
  const lib = await import('./library.js');
  const server = http.createServer((req, res) => lib.sendDownload(req, res, ...req.url.slice(1).split('/'))).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const get = (path, headers) => realFetch(`http://127.0.0.1:${server.address().port}/${path}`, { headers });
  const ask = extra => lib.savedStream(new URLSearchParams({ anilistId: 7, ep: 9, type: 'dub', dubLang: 'en', ...extra }));
  try {
    await assert.rejects(lib.addDownload({ anilistId: 7, ep: 9, files: [join(dir, 'downloads.json')] }), /not an episode/);
    lib.rememberSkips('7', '9', 'dub', 'en', { intro: { start: 1, end: 2 } });
    await lib.addDownload({ anilistId: '7', ep: '9', type: 'dub', dubLang: 'en', files: [video, subs] });

    const { shows: [show] } = await lib.listDownloads();
    assert.equal(show.title, 'Zero Believers');
    assert.deepEqual(show.episodes.map(e => [e.ep, e.audio, e.size, e.playable]), [[9, 'Dub', 10, true]]);
    assert.equal(lib.savedShow('7').id, 7);
    assert.equal(JSON.parse(readFileSync(join(dir, 'downloads.json'))).episodes[show.episodes[0].key].file, video);

    const stream = await ask();
    assert.deepEqual([stream.playbackMode, stream.dubLang, stream.intro], ['mp4', 'en', { start: 1, end: 2 }]);
    assert.equal(await ask({ type: 'sub' }), null);
    assert.equal(await ask({ dubLang: 'hi' }), null, 'another language is not this file');

    const key = show.episodes[0].key;
    const range = async value => { const r = await get(`video/${key}`, { Range: value }); return [r.status, r.headers.get('content-range'), await r.text()]; };
    assert.deepEqual(await range('bytes=2-4'), [206, 'bytes 2-4/10', '234']);
    assert.deepEqual(await range('bytes=7-'), [206, 'bytes 7-9/10', '789']);
    assert.deepEqual(await range('bytes=-3'), [206, 'bytes 7-9/10', '789']);
    assert.equal((await range('bytes=10-'))[0], 416);
    assert.equal(await (await get(`video/${key}`)).text(), '0123456789');
    assert.equal(await (await get(`subtitles/${key}`)).text(), 'WEBVTT\n\n1\n00:00:01.500 --> 00:00:02.000\nHello, you\n');
    assert.equal(await (await get('cover/7')).text(), 'jpeg');
    assert.equal((await get('video/7-1-sub')).status, 404);

    await lib.removeDownload(key);
    assert.deepEqual([existsSync(video), existsSync(subs), lib.savedShow('7')], [false, false, null]);
    assert.deepEqual(await lib.listDownloads(), { shows: [] });
    await assert.rejects(lib.removeDownload('__proto__'), /not in your downloads/);
  } finally {
    globalThis.fetch = realFetch;
    if (before === undefined) delete process.env.KOMA_DATA_DIR; else process.env.KOMA_DATA_DIR = before;
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
