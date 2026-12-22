import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { anigatoSources, xanimeSources, withProviders } from './stream-providers.js';
import { publicAddress, destination, playback, providerMedia } from './provider-media.js';

const params = { id: 42, ep: 3, type: 'dub' };
const q = new URLSearchParams('source=anikoto&anilistId=42&ep=3&type=sub');
const good = { status: 200 };
const bad = { status: 502 };
const pending = () => new Promise(() => {});

test('fast primary and pinned requests do not disclose a lookup to another site', async () => {
  let calls = 0;
  const extra = () => { calls++; return good; };
  assert.equal(await withProviders(q, () => good, extra), good);
  for (const suffix of ['&server=pinned', '&ep=-2', '&anilistId=0']) {
    const request = new URLSearchParams(q);
    for (const [key, value] of new URLSearchParams(suffix)) request.set(key, value);
    assert.equal(await withProviders(request, () => bad, extra), bad);
  }
  assert.equal(calls, 0);
});

test('a dub never comes from a provider whose audio cannot be verified', async () => {
  const dub = new URLSearchParams(q);
  dub.set('type', 'dub');
  let calls = 0;
  const extra = () => { calls++; return good; };
  const slow = () => new Promise(resolve => setTimeout(resolve, 20, bad));
  assert.equal(await withProviders(dub, slow, extra, 1), bad);
  assert.equal(calls, 0);
});

test('a slow primary can fall back to Xanime', async () => {
  let first;
  const answer = await withProviders(q, pending, (name, args, signal) => {
    assert.deepEqual(args, { ...params, type: 'sub' });
    assert.equal(name, 'Xanime');
    first = signal;
    return good;
  }, 5);
  assert.equal(answer, good);
  assert.ok(first.aborted);
});

test('a late primary stops after the backup has won', async () => {
  let finishPrimary;
  let finished;
  const result = await withProviders(q, check => {
    finished = check;
    return new Promise(resolve => { finishPrimary = resolve; });
  }, () => good, 1);
  assert.equal(result, good);
  assert.ok(finished());
  finishPrimary(null);
  await new Promise(resolve => setImmediate(resolve));
});

test('failures preserve the original diagnostic, skip a failed host and respect timeout', async () => {
  const seen = [];
  const retry = new URLSearchParams(q + '&avoidServer=Xanime');
  assert.equal(await withProviders(retry, () => bad, name => {
    seen.push(name);
    throw new Error('blocked');
  }), bad);
  assert.deepEqual(seen, []);
  assert.equal(await withProviders(q, () => bad, name => {
    seen.push(name);
    throw new Error('blocked');
  }), bad);
  assert.deepEqual(seen, ['Xanime']);
  assert.equal(await withProviders(q, () => bad, pending, 1, 15), bad);
  await assert.rejects(withProviders(q, () => { throw new Error('offline'); },
    () => Promise.reject(new Error('other'))), /offline/);
});

test('Anigato selects the requested episode and audio, retaining subtitle metadata only', async () => {
  const answer = await anigatoSources(params, null, async url => {
    assert.match(url, /watch\/42\/dub\/3\?/);
    return { sources: [
      { url: '/bad', audio: 'sub' }, { url: '/bad', episode: 4 },
      { file: '/master', audio: 'dub', tracks: [{ label: 'English', file: '/sub.vtt', secret: true }] },
    ] };
  });
  assert.deepEqual(answer.sources, [{ url: '/master', subtitles: [{ lang: 'English', url: '/sub.vtt' }] }]);
});

test('subtitle labels keep international names and strip controls and markup', async () => {
  const tracks = ['日本語', 'Español (Latino)', 'العربية', 'E\u202eng<lish>', '\x00', '字'.repeat(50)]
    .map(label => ({ label, file: '/captions.vtt' }));
  const { sources } = await anigatoSources(params, null, async () => ({ url: '/master', tracks }));
  assert.deepEqual(sources[0].subtitles.map(t => t.lang),
    ['日本語', 'Español (Latino)', 'العربية', 'English', 'Subtitles', '字'.repeat(40)]);
});

test('Anigato retries an empty quick result once and never retries a refusal', async () => {
  const calls = [];
  const result = await anigatoSources(params, null, async url => {
    calls.push(new URL(url).searchParams.get('fast'));
    return calls.length === 1 ? { partial: true, streams: [] } : { video: '/ok' };
  });
  assert.deepEqual(calls, ['1', '0']);
  assert.equal(result.sources[0].url, '/ok');
  let attempts = 0;
  await assert.rejects(anigatoSources(params, null, async () => {
    attempts++;
    throw new Error('refused');
  }), /refused/);
  assert.equal(attempts, 1);
});

test('Xanime resolves Qwik references and rejects other series, episodes and tracks', async () => {
  const get = async url => {
    if (url.includes('/search/')) return { _objs: [
      { al_id: 43, ani_id_mal: 8, aniPath: '/title/wrong' },
      { al_id: '2', aniPath: '3', ani_id: 5 }, 42, '/title/5-show',
    ] };
    if (url.includes('/5-show/')) return { _objs: [{ ep_id: 9, ep_index: 3, epPath: '/title/5/9-episode-3' }] };
    assert.match(url, /\/5\/9-episode-3\//);
    return { _objs: [
      { ep_id: 8, souPath: '/bad', src_type: 'dub' },
      { ep_id: 9, souPath: '/bad', src_type: 'sub' },
      { ep_id: 9, souPath: '/good', src_type: 'dub' },
    ] };
  };
  const media = () => ({ title: { romaji: 'Show' }, idMal: 8 });
  const signal = new AbortController().signal;
  const answer = await xanimeSources(params, signal, media, get);
  assert.equal(answer.sources.length, 1);
  assert.equal(answer.sources[0].url, '/good');
  await assert.rejects(xanimeSources({ ...params, id: 44 }, signal, media, get), /exact series/);
});

test('media transport rejects private addresses, credentials, alternate ports and unsupported schemes', () => {
  for (const ip of ['127.0.0.1','::1','::ffff:127.0.0.1','10.1.2.3','169.254.169.254','172.18.1.1','192.168.1.1','100.64.0.1','224.0.0.1'])
    assert.equal(publicAddress(ip), false);
  assert.ok(publicAddress('8.8.8.8'));
  for (const url of ['http://foo.com','https://2130706433','https://[::1]','https://foo.local','https://user@foo.com','https://foo.com:3000','file:///bad'])
    assert.throws(() => destination(url));
});

async function serve(path, origin, method = 'GET') {
  const response = new EventEmitter();
  response.writeHead = (status, headers) => Object.assign(response, { status, headers });
  response.end = body => { response.body = body; };
  await providerMedia({ method, headers: { origin } }, response, path);
  return response;
}

test('desktop can resume through provider playlists and segments without exposing them to other sites', async () => {
  const ts = Buffer.alloc(376);
  ts[0] = ts[188] = 0x47;
  const content = {
    '/master': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=123\nchild',
    '/child': '#EXTM3U\n#EXTINF:4,\nfirst\n#EXTINF:4,\nlater\n#EXT-X-ENDLIST',
    '/first': ts, '/later': ts, '/captions': 'WEBVTT\n',
  };
  const load = async url => ({ url, bytes: Buffer.from(content[new URL(url).pathname]) });
  const play = playback('https://xanime.me/', 'dub', load);
  const data = await play({ url: '/master', subtitles: [{ url: '/captions' }] });
  for (const origin of ['http://dioxus.index.html', 'https://dioxus.index.html', 'dioxus://index.html']) {
    const get = async path => {
      const res = await serve(path, origin);
      assert.equal(res.status, 200);
      assert.equal(res.headers['Access-Control-Allow-Origin'], origin);
      return res.body;
    };
    const master = await get(data.hlsProxyUrl);
    const variant = await get(master.toString().trim().split('\n').at(-1));
    const segment = variant.toString().split('\n')[4];
    assert.deepEqual(await get(segment), ts);
    assert.equal((await get(data.subtitles[0].url)).toString(), 'WEBVTT\n');
    const options = await serve(segment, origin, 'OPTIONS');
    assert.equal(options.headers['Access-Control-Allow-Headers'], 'Range');
    assert.equal(options.status, 204);
  }
  const stranger = await serve(data.hlsProxyUrl, 'http://dioxus.index.html.example.org');
  assert.equal(stranger.headers['Access-Control-Allow-Origin'], undefined);
});

test('playback validates video, rewrites playlists, keys and subtitles, and rejects arbitrary URLs', async () => {
  const ts = Buffer.alloc(376);
  ts[0] = ts[188] = 0x47;
  const content = {
    '/master': '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=123\nchild?secret=xyz',
    '/child': '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n#EXTINF:4,\nsegment\n#EXT-X-ENDLIST',
    '/key': Buffer.alloc(16), '/segment': ts, '/captions': 'WEBVTT\n',
  };
  const load = async url => ({ url, bytes: Buffer.from(content[new URL(url).pathname]) });
  const play = () => playback('https://anigato.lol/', 'sub', load);
  const data = await play()({ url: '/master', subtitles: [{ url: '/captions' }] });
  const master = (await serve(data.hlsProxyUrl)).body.toString();
  assert.doesNotMatch(master, /secret|https:/);
  const child = (await serve(master.trim().split('\n').at(-1))).body.toString();
  assert.equal((await serve(child.match(/URI="([^"]+)"/)[1])).body.length, 16);
  assert.deepEqual((await serve(child.split('\n')[3])).body, ts);
  assert.equal((await serve(data.subtitles[0].url)).headers['Content-Type'], 'text/vtt');
  assert.equal((await serve('/api/provider-media/fake/0')).status, 404);
  content['/segment'] = '<html>ads</html>';
  await assert.rejects(play()({ url: '/master' }), /Invalid media/);
  for (const host of ['https://evil.example/a','https://127.0.0.1/a']) {
    content['/child'] = '#EXTM3U\n' + host;
    await assert.rejects(play()({ url: '/master' }));
  }
});
