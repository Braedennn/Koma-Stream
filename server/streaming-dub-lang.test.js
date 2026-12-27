import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

let upstream;
let streaming;
let port;
const calls = [];
const master = languages => `#EXTM3U\n${languages.map(([code, name]) => `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",LANGUAGE="${code}",NAME="${name}",URI="${code}.m3u8"`).join('\n')}\n#EXT-X-STREAM-INF:BANDWIDTH=1200000,AUDIO="audio"\nvideo.m3u8\n`;

before(async () => {
  upstream = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/api/proxy/hls') {
      const ep = url.searchParams.get('ep');
      const server = url.searchParams.get('server');
      const segment = url.searchParams.get('segment');
      if (segment) {
        if (segment === 'bad') { res.writeHead(403, { 'Content-Type': 'application/json' }); res.end('{"error":"blocked"}'); }
        else { res.writeHead(206, { 'Content-Type': 'image/jpeg' }); res.end(Buffer.from([0x47, 0x40, 0x00, 0x10, 1, 2, 3, 4])); }
        return;
      }
      const variant = url.searchParams.get('variant');
      if (variant) {
        res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
        const good = ep === '10' ? variant === 'HD-1' : ep === '11' ? false : ['VidPlay', 'Vidstream-2'].includes(variant);
        res.end(`#EXTM3U\n#EXTINF:4,\nhttp://127.0.0.1:${port}/api/proxy/hls?segment=${good ? 'good' : 'bad'}\n`);
        return;
      }
      const sourceUrl = url.searchParams.get('url');
      if (sourceUrl) {
        if (sourceUrl.endsWith('.ts')) { res.writeHead(206, { 'Content-Type': 'image/jpeg' }); res.end(Buffer.from([0x47, 0x40, 0x00, 0x10])); }
        else {
          res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
          res.end(`#EXTM3U\n#EXTINF:4,\n${new URL('segment.ts', sourceUrl).href}\n`);
        }
        return;
      }
      let text = master([['en', 'English'], ['fr', 'French']]);
      if (server === 'English') text = master([['en', 'English']]);
      if (server === 'French') text = master([['fr', 'French']]);
      if (server === 'Hindi') text = master([['en', 'English'], ['hi', 'Hindi']]);
      if (ep === '2' || ep === '6') text = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nvideo.m3u8\n';
      if (ep === '8' || ep === '9' || ep === '10' || ep === '11') text = `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000\nhttp://127.0.0.1:${port}/api/proxy/hls?ep=${ep}&variant=${server}\n`;
      res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
      res.end(text);
      return;
    }
    if (url.pathname === '/api/watch') {
      const q = url.searchParams;
      const ep = q.get('ep');
      const source = q.get('source') || 'anikoto';
      const server = q.get('server') || (ep === '2' ? 'Unknown' : ep === '4' && source === 'desidub' ? 'Hindi' : ep === '6' || ep === '7' ? 'Dub (Hindi)' : ep === '11' ? 'French' : 'English');
      calls.push({ ep, source, server, dubLang: q.get('dubLang') });
      if (ep === '12' && source === 'anikoto' || ep === '13') {
        if (source !== 'anikoto') { res.writeHead(404); res.end('{"error":"Not indexed"}'); return; }
        res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '42' });
        res.end('{"error":"Anikoto asked Koma to slow down."}');
        return;
      }
      if (ep === '3' || ep === '12' || ep === '5' && server === 'English' || ep === '7') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ playbackMode: 'mp4', mp4ProxyUrl: `/api/proxy/video?ep=${ep}`, server, availableServers: ep === '5' ? ['English', 'Hindi'] : [] }));
        return;
      }
      const availableServers = ep === '2' ? ['Unknown'] : ep === '4' && source === 'desidub' ? ['Hindi'] : ep === '5' ? ['English', 'Hindi'] : ep === '6' ? ['Dub (Hindi)'] : ep === '8' ? ['English', 'VidPlay'] : ep === '9' || ep === '10' ? ['HD-1', 'Vidstream-2', 'VidPlay'] : ep === '11' ? ['French', 'VidPlay'] : ['English', 'French'];
      const actualServer = ep === '4' && source === 'desidub' ? 'Hindi' : server;
      const hlsProxyUrl = `http://127.0.0.1:${port}/api/proxy/hls?ep=${ep}&server=${actualServer}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ playbackMode: 'hls', hlsProxyUrl, server: actualServer, availableServers }));
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  port = upstream.address().port;
  process.env.KOMA_ANIVAULT_URL = `http://127.0.0.1:${port}`;
  process.env.KOMA_ANIVAULT_KEY = 'test-key';
  process.env.KOMA_SOURCE_SITES = 'catalogue|Test|127.0.0.1';
  streaming = await import(`./streaming.js?dub-lang-tests=${Date.now()}`);
});

after(async () => {
  await new Promise(resolve => upstream.close(resolve));
});

const request = { headers: {} };
const query = ep => new URLSearchParams({ ep: String(ep), type: 'dub', source: 'anikoto' });
const respond = () => ({
  status: 0,
  body: '',
  writeHead(status) { this.status = status; },
  end(body) { this.body = String(body || ''); },
});

test('episode previews share a lookup with clicks, while retry and a different episode resolve separately', async () => {
  calls.length = 0;
  async function lookup(search) {
    const response = respond();
    await streaming.proxyJson({ method: 'GET', headers: {} }, response, '/watch', search);
    assert.equal(response.status, 200);
    return JSON.parse(response.body).mp4ProxyUrl;
  }
  const first = '?ep=3&type=sub&source=jump-test';
  const [preview, click, next] = await Promise.all([
    lookup(first), lookup('?source=jump-test&type=sub&ep=3'), lookup('?source=jump-test&type=sub&ep=7'),
  ]);
  assert.equal(preview, click);
  assert.notEqual(next, click);
  assert.equal(await lookup(first), click);
  assert.equal(calls.length, 2);
  await lookup(first + '&fresh=1');
  await lookup(first);
  assert.equal(calls.length, 3);
  // Pressing Try again over and over is one retry, not five.
  await Promise.all(Array.from({ length: 5 }, () => lookup(first + '&fresh=1')));
  assert.equal(calls.length, 4);
});

test('a resting source is passed over, and its wait is reported when nothing else has the episode', async () => {
  const ask = async ep => {
    const response = respond();
    response.writeHead = function (status, headers) { this.status = status; this.headers = headers; };
    await streaming.proxyJson({ method: 'GET', headers: {} }, response, '/watch', `?ep=${ep}&type=sub&source=anikoto&fallback=animeheaven&server=English`);
    return response;
  };
  assert.equal((await ask(12)).status, 200);
  const busy = await ask(13);
  assert.equal(busy.status, 429);
  assert.equal(busy.headers['Retry-After'], '42');
});

test('WebView playlists keep segment requests on the Koma proxy', async () => {
  const response = respond();
  await streaming.proxyMedia({ headers: { origin: 'http://dioxus.index.html' } }, response, '/api/proxy/hls', '?ep=9&server=Vidstream-2');
  assert.equal(response.status, 200);
  assert.match(response.body, /^\/api\/proxy\/hls\?ep=9&variant=Vidstream-2$/m);
});

test('a wrong-language playable mirror does not stop the later French mirror', async () => {
  calls.length = 0;
  const result = await streaming.watchOn({ source: 'anikoto', offset: 0 }, query(1), request, 'dub', Date.now() + 10000, 'fr');
  assert.equal(result.status, 200);
  assert.equal(result.data.server, 'French');
  assert.match(result.data.hlsProxyUrl, /[?&]lang=fr/);
  assert.deepEqual(calls.map(call => call.server), ['English', 'French']);
  assert.ok(calls.every(call => call.dubLang === null), 'Koma-only language is not forwarded to AniVault');
});

test('a valid playlist with a refused first segment loses to a playable mirror', async () => {
  calls.length = 0;
  const q = query(8);
  q.set('source', 'segment-test');
  const result = await streaming.watchOn({ source: 'segment-test', offset: 0 }, q, request, 'dub', Date.now() + 20000, 'en');
  assert.equal(result.status, 200);
  assert.equal(result.data.server, 'VidPlay');
  assert.deepEqual(calls.map(call => call.server), ['English', 'VidPlay']);
});

test('the TV-fast mirror is tried before the default mirror', async () => {
  calls.length = 0;
  const q = query(9);
  q.set('source', 'tv-order-test');
  const result = await streaming.watchOn({ source: 'tv-order-test', offset: 0 }, q, request, 'dub', Date.now() + 20000, 'en');
  assert.equal(result.status, 200);
  assert.equal(result.data.server, 'Vidstream-2');
  assert.deepEqual(calls.map(call => call.server), ['English', 'Vidstream-2']);
});

test('a broken preferred TV mirror falls through to the older HD mirror', async () => {
  calls.length = 0;
  const q = query(10);
  q.set('source', 'tv-fallback-test');
  const result = await streaming.watchOn({ source: 'tv-fallback-test', offset: 0 }, q, request, 'dub', Date.now() + 20000, 'en');
  assert.equal(result.status, 200);
  assert.equal(result.data.server, 'HD-1');
  assert.deepEqual(calls.map(call => call.server), ['English', 'Vidstream-2', 'HD-1']);
});

test('fresh recovery deprioritizes the mirror that just broke', async () => {
  calls.length = 0;
  const q = query(9);
  q.set('source', 'tv-recovery-test');
  q.set('avoidServer', 'Vidstream-2');
  const result = await streaming.watchOn({ source: 'tv-recovery-test', offset: 0 }, q, request, 'dub', Date.now() + 20000, 'en');
  assert.equal(result.status, 200);
  assert.equal(result.data.server, 'VidPlay');
  assert.deepEqual(calls.map(call => call.server), ['English', 'HD-1', 'VidPlay']);
});

test('a media failure cannot be reclassified as missing dub audio', async () => {
  const q = query(11);
  q.set('source', 'dub-error-test');
  const result = await streaming.watchOn({ source: 'dub-error-test', offset: 0 }, q, request, 'dub', Date.now() + 20000, 'en');
  assert.equal(result.status, 502);
  assert.notEqual(result.langMismatch, true);
  assert.doesNotMatch(result.data.error, /no English audio|could not be verified/i);
});

test('an undocumented single track cannot claim an explicit Hindi request', async () => {
  const result = await streaming.watchOn({ source: 'anikoto', offset: 0 }, query(2), request, 'dub', Date.now() + 10000, 'hi');
  assert.equal(result.status, 404);
  assert.equal(result.langMismatch, true);
  assert.match(result.data.error, /Hindi audio could not be verified/);
});

test('direct MP4 remains valid for English but not an unverifiable regional dub', async () => {
  const hindi = await streaming.watchOn({ source: 'anikoto', offset: 0 }, query(3), request, 'dub', Date.now() + 10000, 'hi');
  assert.equal(hindi.status, 404);
  assert.equal(hindi.langMismatch, true);
  const english = await streaming.watchOn({ source: 'anikoto', offset: 0 }, query(3), request, 'dub', Date.now() + 10000, 'en');
  assert.equal(english.status, 200);
  assert.equal(english.data.playbackMode, 'mp4');
});

test('an unverifiable MP4 mirror does not stop a later Hindi HLS mirror', async () => {
  calls.length = 0;
  const result = await streaming.watchOn({ source: 'anikoto', offset: 0 }, query(5), request, 'dub', Date.now() + 10000, 'hi');
  assert.equal(result.status, 200);
  assert.equal(result.data.playbackMode, 'hls');
  assert.equal(result.data.server, 'Hindi');
  assert.match(result.data.hlsProxyUrl, /[?&]lang=hi/);
  assert.deepEqual(calls.map(call => call.server), ['English', 'Hindi']);
});

test('an explicitly Hindi-labelled source can verify a muxed HLS track or direct MP4', async () => {
  const hls = await streaming.watchOn({ source: 'desidub', offset: 0 }, query(6), request, 'dub', Date.now() + 10000, 'hi');
  assert.equal(hls.status, 200);
  assert.equal(hls.data.playbackMode, 'hls');
  assert.doesNotMatch(hls.data.hlsProxyUrl, /[?&]lang=/, 'a verified muxed playlist needs no narrowing parameter');
  const mp4 = await streaming.watchOn({ source: 'desidub', offset: 0 }, query(7), request, 'dub', Date.now() + 10000, 'hi');
  assert.equal(mp4.status, 200);
  assert.equal(mp4.data.playbackMode, 'mp4');
});

test('a dub in the wanted language plays when the episode has it, and the English one when not', async () => {
  calls.length = 0;
  const koreanRes = respond();
  await streaming.proxyJson({ method: 'GET', headers: { 'x-koma-deadline': '10000' } }, koreanRes, '/watch', '?ep=4&type=dub&source=anikoto&dubLang=ko');
  assert.equal(koreanRes.status, 200);
  const korean = JSON.parse(koreanRes.body);
  assert.equal(korean.server, 'English');
  assert.match(korean.hlsProxyUrl, /[?&]lang=en/);
  assert.equal(korean.dubLang, 'en');
  assert.deepEqual(korean.dubLangs, ['en']);
  assert.equal(calls.length, 1, 'the fall back asks for nothing extra');
  assert.equal(calls[0].source, 'anikoto');

  const frenchRes = respond();
  await streaming.proxyJson({ method: 'GET', headers: { 'x-koma-deadline': '10000' } }, frenchRes, '/watch', '?ep=1&type=dub&source=anikoto&dubLang=fr&server=French');
  assert.equal(frenchRes.status, 200);
  const french = JSON.parse(frenchRes.body);
  assert.match(french.hlsProxyUrl, /[?&]lang=fr/);
  assert.equal(french.dubLang, 'fr');
});

test('an obsolete DesiDub source deep link falls back to the English source path', async () => {
  calls.length = 0;
  const response = respond();
  await streaming.proxyJson({ method: 'GET', headers: { 'x-koma-deadline': '10000' } }, response, '/watch', '?ep=4&type=dub&source=desidub&dubLang=ko&fresh=1');
  assert.equal(response.status, 200);
  assert.equal(JSON.parse(response.body).server, 'English');
  assert.ok(calls.length > 0);
  assert.ok(calls.every(call => call.source !== 'desidub'));
});

test('the media proxy serves the narrowed French master from its cache', async () => {
  const resolved = await streaming.watchOn({ source: 'anikoto', offset: 0 }, query(1), request, 'dub', Date.now() + 10000, 'fr');
  assert.equal(resolved.status, 200);
  const url = new URL(resolved.data.hlsProxyUrl, 'http://koma.test');
  const response = respond();
  await streaming.proxyMedia(request, response, url.pathname, url.search);
  assert.equal(response.status, 200);
  assert.match(response.body, /NAME="French"[^\n]*DEFAULT=YES,AUTOSELECT=YES/);
  assert.doesNotMatch(response.body, /NAME="English"/);
  assert.match(response.body, /video\.m3u8/);
});

test('the media proxy refuses a missing strict language instead of serving English', async () => {
  const resolved = await streaming.watchOn({ source: 'anikoto', offset: 0 }, query(1), request, 'dub', Date.now() + 10000, 'fr');
  assert.equal(resolved.status, 200);
  const response = respond();
  await streaming.proxyMedia(request, response, '/api/proxy/hls', '?ep=1&server=French&lang=hi');
  assert.equal(response.status, 404);
  assert.match(response.body, /no audio in the language/);
});

test('metadata-free English and Japanese playlists keep playing through the proxy', async () => {
  for (const [type, lang] of [['dub', 'en'], ['sub', 'ja']]) {
    const q = new URLSearchParams({ ep: '2', type, source: 'anikoto' });
    const resolved = await streaming.watchOn({ source: 'anikoto', offset: 0 }, q, request, type, Date.now() + 10000, lang);
    assert.equal(resolved.status, 200);
    const url = new URL(resolved.data.hlsProxyUrl, 'http://koma.test');
    const response = respond();
    await streaming.proxyMedia(request, response, url.pathname, url.search);
    assert.equal(response.status, 200);
    assert.match(response.body, /video\.m3u8/);
  }
});
