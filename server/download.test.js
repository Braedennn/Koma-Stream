import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createCipheriv } from 'node:crypto';
import { test } from 'node:test';
import { bestVariant, download, fileName, piece, pieces, together, toSrt } from './download.js';
import { assToVtt, toAss } from './subtitle-file.js';

test('a piece that comes with a key is opened with it', async t => {
  const key = Buffer.alloc(16, 7), iv = Buffer.alloc(16, 9), lock = createCipheriv('aes-128-cbc', key, iv);
  const files = { '/key': key, '/a': Buffer.concat([lock.update('moving pictures'), lock.final()]) };
  t.mock.method(globalThis, 'fetch', async url => new Response(files[new URL(url).pathname]));
  const { list } = pieces(`#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="/key",IV=0x${iv.toString('hex')}\n#EXTINF:9,\n/a\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:9,\n/b\n#EXT-X-ENDLIST`, 'http://k/');
  assert.equal(String(await piece(list[0])), 'moving pictures');
  assert.equal(list[1], 'http://k/b');
});

test('pieces keep their order, and streams that would make a broken file are refused', () => {
  const base = 'http://k/api/proxy/hls?url=x';
  const list = '#EXTM3U\n#EXTINF:9,\n/a?1\n#EXTINF:9,\n/a?2\n#EXT-X-ENDLIST';
  assert.deepEqual(pieces(list, base), { list: ['http://k/a?1', 'http://k/a?2'], ext: 'ts' });
  assert.deepEqual(pieces(list.replace('#EXTINF', '#EXT-X-MAP:URI="/init"\n#EXTINF'), base).list[0], 'http://k/init');
  assert.throws(() => pieces(list.replace('#EXTINF', '#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF'), base));
  assert.throws(() => pieces(list.replace('#EXT-X-ENDLIST', ''), base));
  assert.equal(bestVariant('#EXTM3U\n#EXT-X-STREAM-INF:AVERAGE-BANDWIDTH=9,BANDWIDTH=1\n/low\n#EXT-X-STREAM-INF:BANDWIDTH=5\n/high', base).url, 'http://k/high');
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=9,RESOLUTION=1920x800\n/1080\n#EXT-X-STREAM-INF:BANDWIDTH=5,RESOLUTION=1280x720\n/720\n#EXT-X-STREAM-INF:BANDWIDTH=2,RESOLUTION=640x360\n/360';
  const height = quality => bestVariant(master, base, quality).height;
  assert.deepEqual([height(), height(1080), height(720), height(480), height(240)], [1080, 1080, 720, 360, 360]);

  const part = (ext, ...list) => ({ ext, list });
  assert.deepEqual(together(part('ts', 'v1', 'v2'), part('ts', 'a1', 'a2')), ['a1', 'v1', 'a2', 'v2']);
  assert.throws(() => together(part('ts', 'v1', 'v2', 'v3'), part('ts', 'a1')));
});

test('subtitles become SubRip and names are safe on every system', () => {
  assert.equal(toSrt('WEBVTT\n\nSTYLE\n::cue{}\n\n1\n00:01.500 --> 00:02.000 line:90%\nHi\nyou\n\n01:00:03.000 --> 01:00:04.000\nBye'),
    '1\n00:00:01,500 --> 00:00:02,000\nHi\nyou\n\n2\n01:00:03,000 --> 01:00:04,000\nBye\n');
  assert.equal(fileName('Re:Zero / "A"?', 3, 'dub'), 'Re Zero A - Episode 3 (Dub)');
  assert.equal(fileName('A', 3, 'dub', 'es'), 'A - Episode 3 (Spanish Dub)');
  assert.equal(fileName('A', 3, 'sub', 'en', 720), 'A - Episode 3 (Sub, 720p)');
});

test('styled subtitles carry the chosen look, and Koma can still read them', () => {
  const vtt = 'WEBVTT\n\n00:01.500 --> 00:02.000 line:10%\n<i>Hi</i> {\\b1}\nA &amp; B, <c.x>you</c> &lt;3\n\n01:00:03.000 --> 01:00:04.000\nBye';
  const ass = toAss(vtt, { ccSize: 'large', ccColor: 'yellow', ccBackground: 'none', ccEdge: 'outline', ccWeight: '700', ccPosition: 'top', ccFont: 'custom', ccCustomFont: 'My, Font\nStyle: x' });
  assert.match(ass, /^Style: Koma,My FontStyle: x,72,&H006DE6FF,&H00FFFFFF,&H00000000,&H40000000,-1,0,0,0,100,100,0,0,1,3,1,8,60,60,60,1$/m);
  assert.ok(ass.includes('Dialogue: 0,0:00:01.50,0:00:02.00,Koma,,0,0,0,,{\\an8}{\\i1}Hi{\\i0} (/b1)\\NA & B, you <3\n'));
  assert.match(toAss(vtt, { ccSize: 'constructor' }), /^Style: Koma,Arial,54,&H00FFFFFF,&H00FFFFFF,&H73000000,.*,3,6,0,2,60,60,60,1$/m);
  assert.equal(assToVtt(ass), 'WEBVTT\n\n00:00:01.500 --> 00:00:02.000 line:5%\n<i>Hi</i> (/b1)\nA &amp; B, you &lt;3\n\n01:00:03.000 --> 01:00:04.000\nBye\n');
});

test('an episode arrives as one file, and a broken one never looks finished', async t => {
  let broken = false, during;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://k');
    if (url.pathname.startsWith('/api/download/')) return download(req, res, url.pathname.slice(14), url.searchParams);
    if (url.pathname === '/api/stream/watch') return res.end(JSON.stringify({ hlsProxyUrl: '/list', subtitles: url.searchParams.get('type') === 'dub' ? [{ url: '/signs', lang: 'English (Signs & Songs)' }, { url: '/full', lang: 'English' }] : [] }));
    if (url.pathname === '/full') return res.end('WEBVTT\n\n00:01.000 --> 00:02.000\nHi');
    if (url.pathname === '/list') return res.end('#EXTM3U\n#EXTINF:9,\n/p?1\n#EXTINF:9,\n/p?2\n#EXTINF:9,\n/p?3\n#EXTINF:9,\n/p?4\n#EXT-X-ENDLIST');
    if (broken && url.search === '?2') { res.writeHead(500, { 'Retry-After': '0.01' }); return res.end(); }
    if (url.search === '?4') return void fetch(at('progress')).then(r => r.json()).then(body => { during = body.total; res.end('?4'); }).catch(() => res.destroy()); // the server may already be closing
    setTimeout(() => res.end(url.search), url.search === '?1' ? 60 : 0); // the first is the slowest
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => (String(url).includes('anilist.co') ? Promise.resolve(new Response('{"data":{"Media":{"title":{"english":"Show"}}}}')) : realFetch(url, options));
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { globalThis.fetch = realFetch; server.close(); server.closeAllConnections(); });
  const at = part => `http://127.0.0.1:${server.address().port}/api/download/${part}?anilistId=99999999&ep=2&type=sub`;
  assert.deepEqual(await (await fetch(at('info'))).json(), { name: 'Show - Episode 2 (Sub).ts', subtitles: null, height: 0, saved: { anilistId: '99999999', ep: '2', type: 'sub', dubLang: '' } });
  // A dub only gets subtitles when they are asked for, and the full ones first.
  const dub = (part, more = '') => fetch(at(part).replace('type=sub', `type=dub${more}`));
  assert.equal((await (await dub('info')).json()).subtitles, null);
  assert.equal((await (await dub('info', '&subs=srt')).json()).subtitles, 'Show - Episode 2 (Dub).srt');
  assert.match(await (await dub('subtitles', '&subs=srt')).text(), /Hi/);
  const file = await fetch(at('video'));
  assert.match(file.headers.get('content-disposition'), /filename="Show - Episode 2 \(Sub\)\.ts"/);
  assert.equal(await file.text(), '?1?2?3?4');
  assert.equal(during, 8); // four pieces of two bytes, told before the last has arrived
  assert.equal((await (await fetch(at('progress'))).json()).total, null);
  broken = true;
  await assert.rejects(fetch(at('video')).then(r => r.text()));
});

test('a video file goes on where the host hung up', async t => {
  const video = Buffer.from('0123456789'.repeat(20000));
  const ranges = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://k');
    if (url.pathname.startsWith('/api/download/')) return download(req, res, url.pathname.slice(14), url.searchParams);
    if (url.pathname === '/api/stream/watch') return res.end(JSON.stringify({ mp4ProxyUrl: '/file' }));
    ranges.push(req.headers.range);
    const from = Number(req.headers.range?.match(/\d+/)[0] || 0);
    res.writeHead(from ? 206 : 200, { 'Content-Length': video.length - from });
    if (from) return res.end(video.subarray(from));
    res.write(video.subarray(0, 70000), () => setTimeout(() => res.destroy(), 30));
  });
  const realFetch = globalThis.fetch;
  globalThis.fetch = (url, options) => (String(url).includes('anilist.co') ? Promise.resolve(new Response('{"data":{"Media":{"title":{"english":"Show"}}}}')) : realFetch(url, options));
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { globalThis.fetch = realFetch; server.close(); server.closeAllConnections(); });
  const file = await fetch(`http://127.0.0.1:${server.address().port}/api/download/video?anilistId=99999999&ep=2&type=sub`);
  assert.ok(Buffer.from(await file.arrayBuffer()).equals(video));
  assert.deepEqual(ranges, [undefined, 'bytes=70000-']);
});
