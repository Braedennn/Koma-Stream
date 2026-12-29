import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import { castControl, castNext, castPlay, castStatus, decode, encode } from './cast.js';

/** Answers like a television's Cast service, and remembers what it was told. */
function television() {
  const told = [];
  let media = null, reply;
  const server = net.createServer(socket => {
    let rest = Buffer.alloc(0);
    socket.on('error', () => {});
    reply = (ns, data, to = '*') => socket.write(encode({ from: 'receiver-0', to, ns: `urn:x-cast:com.google.cast.${ns}`, data }));
    socket.on('data', chunk => {
      rest = Buffer.concat([rest, chunk]);
      while (rest.length >= 4 && rest.length >= 4 + rest.readUInt32BE(0)) {
        const size = rest.readUInt32BE(0), { ns, data } = decode(rest.subarray(4, 4 + size)), { requestId } = data;
        rest = rest.subarray(4 + size);
        told.push(data);
        if (data.type === 'LAUNCH') reply('receiver', { type: 'RECEIVER_STATUS', requestId, status: { applications: [{ appId: data.appId, transportId: 'web-1', sessionId: 's1' }] } });
        if (!ns.endsWith('.media')) continue;
        if (data.type === 'LOAD') media = { mediaSessionId: 4, playerState: 'PLAYING', currentTime: data.currentTime, media: { duration: 1400 } };
        if (data.type === 'PAUSE') media = { ...media, playerState: 'PAUSED' };
        if (data.type === 'SEEK') media = { ...media, currentTime: data.currentTime };
        reply('media', { type: 'MEDIA_STATUS', requestId, status: [media] });
      }
    });
  }).listen(0, '127.0.0.1');
  return { server, told, say: (...args) => reply(...args) };
}

test('an episode plays on a television, which can fetch that video and nothing else', async () => {
  const asked = [];
  const koma = http.createServer((req, res) => {
    if (req.url.startsWith('/api/stream/watch?')) {
      const q = new URL(req.url, 'http://x').searchParams, [ep, type] = [q.get('ep'), q.get('type')];
      asked.push(`${q.get('anilistId')} ${ep} ${type} ${q.get('dubLang') || ''}`.trim());
      res.writeHead(ep === '5' && type === 'dub' ? 404 : 200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ hlsProxyUrl: `http://127.0.0.1:3000/api/proxy/hls?m${ep}`, subtitles: [{ url: '/api/proxy/subtitle?de', lang: 'German' }, { url: '/api/proxy/subtitle?en', lang: 'English' }] }));
    }
    const list = req.url.startsWith('/api/proxy/hls?m');
    res.writeHead(200, { 'Content-Type': list ? 'application/vnd.apple.mpegurl' : 'application/javascript' });
    res.end(list ? '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="/api/proxy/hls?a"\n#EXTINF:4,\nhttp://127.0.0.1:3000/api/proxy/hls?s1\n/api/proxy/hls?s2\n' : `piece ${req.headers.range || ''}`);
  }).listen(0, '127.0.0.1');
  const tv = television(), before = process.env.PORT;
  await Promise.all([once(koma, 'listening'), once(tv.server, 'listening')]);
  process.env.PORT = koma.address().port;
  const open = host => net.connect(tv.server.address().port, host);
  const item = { src: '/api/proxy/hls?m', title: 'Frieren', subtitle: 'Episode 3', t: 61, active: '/api/proxy/subtitle?en',
    subtitles: [{ url: '/api/proxy/subtitle?de', label: 'German', lang: 'de' }, { url: '/api/proxy/subtitle?en', label: 'English', lang: 'en' }, { url: 'blob:x' }] };
  const play = (more, host = '127.0.0.1') => castPlay({ host, name: 'Living room', item: { ...item, ...more } }, open);
  try {
    await assert.rejects(play({}, '8.8.8.8'), /not a TV/);
    for (const src of ['/api/anilist', '//evil.example/api/proxy/hls', 'https://evil.example/', '/api/proxy/hls/../../report', undefined]) await assert.rejects(play({ src }), /cannot be played/);
    assert.deepEqual(castStatus(), { active: false });

    const now = await play();
    assert.deepEqual([now.active, now.name, now.state, now.dur, Math.floor(now.t)], [true, 'Living room', 'PLAYING', 1400, 61]);
    const { media, activeTrackIds } = tv.told.find(m => m.type === 'LOAD');
    assert.deepEqual([media.contentType, media.tracks.map(t => t.language), activeTrackIds, media.hlsSegmentFormat], ['application/x-mpegurl', ['de', 'en'], [2], undefined]);

    // What the television fetches comes back through the same door.
    const list = await fetch(media.contentId), text = await list.text(), secret = new URL(media.contentId).pathname.split('/')[1];
    assert.equal(list.headers.get('access-control-allow-origin'), '*');
    assert.deepEqual(text.match(/\/\S+?\?\w+/g), ['a', 's1', 's2'].map(x => `/${secret}/api/proxy/hls?${x}`));
    const piece = await fetch(new URL(`/${secret}/api/proxy/hls?s1`, media.contentId), { headers: { Range: 'bytes=0-9' } });
    assert.deepEqual([piece.headers.get('content-type'), await piece.text()], ['video/mp2t', 'piece bytes=0-9']);
    for (const path of ['/api/proxy/hls?m', `/${secret}/api/anilist`, `/${secret}/api/downloads`, `/${'0'.repeat(32)}/api/proxy/hls?m`]) {
      assert.equal((await fetch(new URL(path, media.contentId))).status, 404, path);
    }

    assert.equal((await castControl({ action: 'pause' })).state, 'PAUSED');
    assert.equal((await castControl({ action: 'seek', t: 300 })).t, 300);
    await assert.rejects(castControl({ action: 'explode' }), /not ready/);
    tv.say('media', { type: 'MEDIA_STATUS', status: [{ mediaSessionId: 4, playerState: 'IDLE', idleReason: 'FINISHED' }] });
    await new Promise(done => setTimeout(done, 50));
    assert.equal(castStatus().ended, true);

    // The next episode uses the connection that is already there.
    assert.equal((await play({ t: 0 })).ended, false);
    assert.equal(tv.told.filter(m => m.type === 'LAUNCH').length, 1);

    // With the phone asleep the television goes on by itself: 4 dubbed, 5 not dubbed yet, and then it is over.
    const over = async () => { tv.say('media', { type: 'MEDIA_STATUS', status: [{ mediaSessionId: 4, playerState: 'IDLE', idleReason: 'FINISHED' }] }); await new Promise(done => setTimeout(done, 300)); return castStatus(); };
    const next = { id: 154587, type: 'dub', dubLang: 'de', cc: null, ccLang: 'en', episodes: [{ ep: 4 }, { ep: 5 }] };
    await play({ t: 0, ep: 3, next: { ...next, episodes: [] } });
    castNext({ ep: 2, next: { ...next, episodes: [{ ep: 9 }] } }); // about another episode
    castNext({ ep: 3, next });
    let state = await over();
    assert.deepEqual([state.ep, state.done, state.ended, state.state], [4, [3], false, 'PLAYING']);
    assert.deepEqual([tv.told.at(-1).media.metadata.subtitle, tv.told.at(-1).activeTrackIds], ['Episode 4', undefined]);
    state = await over();
    assert.deepEqual([state.ep, state.done, tv.told.at(-1).activeTrackIds], [5, [3, 4], [2]]);
    assert.deepEqual(asked, ['154587 4 dub de', '154587 5 dub de', '154587 5 sub']);
    const loads = tv.told.length;
    assert.equal((await over()).ended, true);
    assert.equal(tv.told.length, loads);

    // Someone opens another app on the television.
    tv.say('receiver', { type: 'RECEIVER_STATUS', status: { applications: [{ appId: 'other', transportId: 'web-2' }] } });
    await new Promise(done => setTimeout(done, 50));
    assert.deepEqual(castStatus(), { active: false });
    await assert.rejects(fetch(media.contentId), 'the door is shut again');
    await assert.rejects(castControl({ action: 'play' }), /Nothing is playing/);

    await play();
    assert.deepEqual(await castControl({ action: 'stop' }), { active: false });
    await new Promise(done => setTimeout(done, 50));
    assert.equal(tv.told.at(-1).type, 'STOP');
  } finally {
    if (before === undefined) delete process.env.PORT; else process.env.PORT = before;
    koma.close(); koma.closeAllConnections(); tv.server.close();
  }
});
