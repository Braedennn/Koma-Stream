// Plays an episode on a television with Google Cast built in: Google TV, Android
// TV, Chromecast. The television runs Google's own player and fetches the video
// from this device, so Koma has to stay running while it plays.
//
// Cast is a TLS connection carrying small protobuf messages with JSON inside.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import { isIPv4 } from 'node:net';
import tls from 'node:tls';
import { lanAddresses } from './room.js';

const PLAYER = 'CC1AD845'; // Google's Default Media Receiver
const NS = { link: 'tp.connection', beat: 'tp.heartbeat', receiver: 'receiver', media: 'media' };
const full = ns => `urn:x-cast:com.google.cast.${ns}`;
const wrong = (message, status = 502) => Object.assign(new Error(message), { status });
const isLocal = ip => isIPv4(ip) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(ip);

/* ---------- finding televisions ---------- */

async function ask(ip) {
  const r = await fetch(`http://${ip}:8008/setup/eureka_info?params=name,device_info`, { signal: AbortSignal.timeout(2500) });
  const { name, device_info: info } = await r.json();
  if (info?.capabilities?.display_supported === false) return null; // a speaker
  return { host: ip, name: String(name || `TV at ${ip}`).slice(0, 80) };
}

/** `from` is this device's own address, where the app knows it better than Node does. */
export async function findDevices(from = '') {
  // ponytail: looks at the 254 addresses around ours, which is every home network;
  // announcements (mDNS) would reach larger ones, but phones and routers filter those.
  const own = [...new Set([from, ...lanAddresses()])].filter(ip => isLocal(ip) && !ip.startsWith('127.'));
  const around = [...new Set(own.map(ip => ip.slice(0, ip.lastIndexOf('.') + 1)))].slice(0, 3)
    .flatMap(net => Array.from({ length: 254 }, (_, i) => net + (i + 1)));
  const found = await Promise.all(around.map(ip => ask(ip).catch(() => null)));
  return { devices: found.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name)) };
}

/* ---------- the messages ---------- */

const varint = n => { const out = []; for (; n > 127; n = Math.floor(n / 128)) out.push((n % 128) | 128); return Buffer.from([...out, n]); };
const field = (id, value) => { const text = Buffer.from(value); return Buffer.concat([Buffer.from([id << 3 | 2]), varint(text.length), text]); };

export function encode({ from = 'sender-0', to, ns, data }) {
  const body = Buffer.concat([Buffer.from([1 << 3, 0]), field(2, from), field(3, to), field(4, ns), Buffer.from([5 << 3, 0]), field(6, JSON.stringify(data))]);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, body]);
}

export function decode(body) {
  const parts = {};
  let at = 0;
  const read = () => { let n = 0, scale = 1, byte; do { byte = body[at++]; n += (byte & 127) * scale; scale *= 128; } while (byte & 128); return n; };
  while (at < body.length) {
    const tag = read(), length = read();
    if ((tag & 7) === 2) { parts[tag >> 3] = body.toString('utf8', at, at + length); at += length; }
  }
  let data = {};
  try { data = JSON.parse(parts[6]); } catch { /* not for us */ }
  return { from: parts[2], to: parts[3], ns: parts[4], data };
}

// Televisions sign their own certificates, so there is nothing to check them against.
const dial = host => tls.connect({ host, port: 8009, rejectUnauthorized: false, timeout: 6000 });

function connect(host, open) {
  return new Promise((resolve, reject) => {
    const waiting = new Map(); // requestId -> { done, fail }
    let serial = 0, rest = Buffer.alloc(0), heard = Date.now();
    const socket = open(host);
    const line = {
      socket, onMessage() {}, onClose() {},
      send: (to, ns, data) => { if (!socket.destroyed) socket.write(encode({ to, ns: full(ns), data })); },
      ask: (to, ns, data, ms = 15000) => new Promise((done, fail) => {
        const requestId = ++serial;
        const timer = setTimeout(() => { waiting.delete(requestId); fail(wrong('The TV did not answer.', 504)); }, ms);
        const settle = then => value => { clearTimeout(timer); waiting.delete(requestId); then(value); };
        waiting.set(requestId, { done: settle(done), fail: settle(fail) });
        line.send(to, ns, { ...data, requestId });
      }),
      close: () => socket.end(),
    };
    const beat = setInterval(() => {
      if (Date.now() - heard > 20000) return socket.destroy(); // the television is gone
      line.send('receiver-0', NS.beat, { type: 'PING' });
    }, 5000);
    socket.once(socket.encrypted ? 'secureConnect' : 'connect', () => { socket.setTimeout(0); line.send('receiver-0', NS.link, { type: 'CONNECT' }); resolve(line); });
    socket.on('timeout', () => socket.destroy());
    socket.on('error', () => {});
    socket.on('close', () => {
      clearInterval(beat);
      const gone = wrong('The TV could not be reached. Check that it is on and on the same Wi-Fi.');
      for (const { fail } of [...waiting.values()]) fail(gone);
      reject(gone);
      line.onClose();
    });
    socket.on('data', chunk => {
      heard = Date.now();
      rest = Buffer.concat([rest, chunk]);
      while (rest.length >= 4) {
        const size = rest.readUInt32BE(0);
        if (size > 1 << 20) return socket.destroy();
        if (rest.length < 4 + size) return;
        const message = decode(rest.subarray(4, 4 + size));
        rest = rest.subarray(4 + size);
        if (message.data.type === 'PING') { line.send(message.from, NS.beat, { type: 'PONG' }); continue; }
        line.onMessage(message);
        waiting.get(message.data.requestId)?.done(message.data);
      }
    });
  });
}

/* ---------- the door the television fetches the video through ---------- */

const ALLOWED = /^\/api\/(?:proxy\/(?:hls|video|subtitle)|provider-media\/|downloads\/(?:video|subtitles)\/)/;

/** Open to this one television, for the media it was told about and nothing else. */
function openDoor(address, television) {
  const secret = randomBytes(16).toString('hex');
  const open = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges' };
  const door = http.createServer((req, res) => {
    const path = req.url.startsWith(`/${secret}/`) ? req.url.slice(secret.length + 1) : '';
    if (plain(req.socket.remoteAddress) !== television || !ALLOWED.test(new URL(path || '/', 'http://x').pathname)) { res.writeHead(404); return res.end(); }
    if (req.method === 'OPTIONS') { res.writeHead(204, open); return res.end(); }
    const inner = http.request({ host: '127.0.0.1', port: process.env.PORT || 4000, path, method: req.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: req.headers.range ? { Range: req.headers.range } : {} }, async answer => {
      const headers = { ...open };
      for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges']) if (answer.headers[name]) headers[name] = answer.headers[name];
      if (!/mpegurl/i.test(headers['content-type'])) {
        // Video hosts disguise their pieces as pictures, scripts and what not, and a television believes them.
        if (path.startsWith('/api/proxy/hls') && !/^(?:video|audio)\//i.test(headers['content-type'])) headers['content-type'] = door.pieces;
        res.writeHead(answer.statusCode, headers);
        answer.on('error', () => res.destroy());
        return answer.pipe(res);
      }
      let text = '';
      try { for await (const chunk of answer.setEncoding('utf8')) text += chunk; } catch { return res.destroy(); }
      // Everything a playlist names has to come through this door as well.
      const out = Buffer.from(text.replace(/(^|["'])(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)?\/api\//gm, `$1/${secret}/api/`));
      res.writeHead(answer.statusCode, { ...headers, 'content-length': out.length });
      res.end(out);
    });
    inner.on('error', () => { if (res.headersSent) res.destroy(); else { res.writeHead(502, open); res.end(); } });
    res.on('close', () => inner.destroy());
    inner.end();
  });
  door.pieces = 'video/mp2t';
  return new Promise((resolve, reject) => {
    door.once('error', () => reject(wrong('Koma could not open a connection for the TV.')));
    door.listen(0, address, () => resolve({
      url: path => new URL(`/${secret}${path}`, `http://${address}:${door.address().port}`).href,
      fragmented: yes => { door.pieces = yes ? 'video/mp4' : 'video/mp2t'; },
      close: () => { door.close(); door.closeAllConnections?.(); },
    }));
  });
}
const plain = address => String(address || '').replace(/^::ffff:/, '');

/* ---------- playing ---------- */

let now = null; // { host, name, line, door, transport, media, item }

function end(session = now) {
  if (!session || session.over) return;
  session.over = true;
  session.door?.close();
  session.line.close();
}

function hear(session, { ns, data }) {
  if (ns === full(NS.media) && data.type === 'MEDIA_STATUS' && data.status?.[0]) {
    const next = data.status[0];
    session.media = { ...session.media, ...next, duration: next.media?.duration || session.media?.duration || 0, at: Date.now() };
    if (next.playerState !== 'IDLE') session.media.idleReason = '';
    if (finished(session) && session.next?.episodes.length && !session.going) goOn(session);
  }
  // Someone picked another app on the television, or stopped this one there.
  if (data.type === 'RECEIVER_STATUS' && session.transport && !(data.status?.applications || []).some(app => app.transportId === session.transport)) end(session);
}

/** Does the video come in fragmented MP4 pieces? The television has to be told. */
async function fragmented(src) {
  let url = new URL(src, `http://127.0.0.1:${process.env.PORT || 4000}`).href;
  for (let i = 0; i < 2; i++) {
    const text = await fetch(url, { signal: AbortSignal.timeout(15000) }).then(r => r.text());
    if (/#EXT-X-MAP/.test(text)) return true;
    const next = /#EXT-X-STREAM-INF/.test(text) && text.split('\n').find(row => row.trim() && !row.startsWith('#'));
    if (!next) return false;
    url = new URL(next.trim(), url).href;
  }
  return false;
}

/* ---------- the next episode ---------- */

const finished = ({ media }) => media?.playerState === 'IDLE' && media.idleReason === 'FINISHED';
const inside = path => typeof path === 'string' && path.length < 8000 && /^\/[^/]/.test(path) && ALLOWED.test(new URL(path, 'http://x').pathname);

/** What plays after this episode: { id, type, dubLang, cc, ccLang, episodes: [{ ep, poster }] }. */
function upNext(next) {
  const episodes = (Array.isArray(next?.episodes) ? next.episodes : []).slice(0, 50).filter(e => Number.isInteger(e?.ep));
  return { ...next, episodes: Number.isInteger(next?.id) ? episodes : [] };
}

/** Asks for an episode the way the player on the phone does. */
async function lookUp({ id, type, dubLang = 'en', cc, ccLang }, { ep, poster }, title, fresh) {
  const get = async kind => {
    const ask = new URLSearchParams({ source: 'anikoto', anilistId: id, ep, type: kind, fallback: 'animeheaven', ...(kind === 'dub' ? { dubLang } : {}), ...(fresh ? { fresh: 1 } : {}) });
    const r = await fetch(`http://127.0.0.1:${process.env.PORT || 4000}/api/stream/watch?${ask}`, { signal: AbortSignal.timeout(65000), headers: { 'x-koma-deadline': '60000' } });
    return { kind, status: r.status, ...(r.ok ? await r.json() : {}) };
  };
  let found = await get(type === 'dub' ? 'dub' : 'sub');
  if (found.kind === 'dub' && found.status === 404) found = await get('sub'); // not dubbed yet
  const path = link => String(link || '').replace(/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?=\/)/, '');
  const src = path(found.hlsProxyUrl || found.mp4ProxyUrl);
  if (!inside(src)) throw wrong('No stream was found for the next episode.');
  const subtitles = (found.subtitles || []).filter(s => s?.url && !/thumbnails?|sprite|\/preview\//i.test(`${s.url} ${s.lang || s.label || ''}`)).slice(0, 4)
    .map(s => ({ url: path(s.url), label: s.lang || s.label, lang: s.code || s.lang }));
  const speaks = lang => lang && subtitles.find(s => `${s.lang} ${s.label}`.toLowerCase().split(' ').some(word => word.startsWith(lang)));
  const shown = (cc ?? found.kind === 'sub') && (speaks(String(ccLang || '').toLowerCase()) || speaks('en') || subtitles[0]);
  return { src, mode: found.hlsProxyUrl ? 'hls' : 'mp4', title, subtitle: `Episode ${ep}`, poster, subtitles, active: shown ? shown.url : '', t: 0 };
}

/** The page on the phone sleeps while the screen is off. This does not, so the next episode starts here. */
async function goOn(session) {
  const { next, turn } = session, [coming, ...rest] = next.episodes;
  const stale = () => session.over || session.turn !== turn; // something else was picked meanwhile
  session.going = true;
  for (let tries = 0; tries < 3 && !stale(); tries++) {
    try {
      const item = await lookUp(next, coming, session.title, tries > 0);
      if (stale()) return;
      if (session.ep !== coming.ep) {
        session.done.push(session.ep);
        session.ep = coming.ep;
        session.next = { ...session.next, episodes: rest };
      }
      await load(session, item);
      session.going = false;
      return;
    } catch { await new Promise(done => setTimeout(done, 3000)); }
  }
  if (stale()) return;
  // The page takes over: it knows how to tell what went wrong.
  session.going = false;
  if (session.ep === coming.ep) session.media = { playerState: 'IDLE', idleReason: 'ERROR' };
  else session.next = upNext();
}

/** Settings such as autoplay can change while an episode plays. */
export function castNext({ ep, next }) {
  if (now && !now.over && now.ep === ep && !now.going) now.next = upNext(next);
  return castStatus();
}

/** item: { src, mode, title, subtitle, poster, subtitles: [{ url, label, lang }], active, t, ep, next } */
export async function castPlay({ host, name = 'TV', item }, open = dial) {
  if (!isLocal(host)) throw wrong('That is not a TV on this network.', 400);
  if (!inside(item?.src)) throw wrong('This stream cannot be played on a TV.', 400);
  if (now && (now.over || now.host !== host)) { end(); now = null; }
  if (!now) {
    const line = await connect(host, open);
    const session = { host, name: String(name).slice(0, 80), line, over: false };
    line.onMessage = message => hear(session, message);
    line.onClose = () => end(session);
    try {
      session.door = await openDoor(plain(line.socket.localAddress), host);
      const status = await line.ask('receiver-0', NS.receiver, { type: 'LAUNCH', appId: PLAYER }, 30000);
      const app = status.status?.applications?.find(x => x.appId === PLAYER);
      if (!app) throw wrong('The TV would not open its player.');
      session.transport = app.transportId;
      session.app = app.sessionId;
      line.send(session.transport, NS.link, { type: 'CONNECT' });
    } catch (error) { end(session); throw error; }
    now = session;
  }
  Object.assign(now, { turn: (now.turn || 0) + 1, going: false, done: [], ep: item.ep, title: item.title, next: upNext(item.next) });
  return load(now, item);
}

async function load(session, item) {
  const hls = item.mode !== 'mp4';
  const tracks = (Array.isArray(item.subtitles) ? item.subtitles : []).filter(track => inside(track?.url)).slice(0, 20)
    .map((track, i) => ({ trackId: i + 1, type: 'TEXT', subtype: 'SUBTITLES', trackContentType: 'text/vtt', url: track.url,
      trackContentId: session.door.url(track.url), name: String(track.label || 'Subtitles').slice(0, 60), language: String(track.lang || 'en').slice(0, 12) }));
  const active = tracks.find(track => track.url === item.active);
  for (const track of tracks) delete track.url;
  session.media = null;
  const fmp4 = hls && await fragmented(item.src).catch(() => false);
  session.door.fragmented(fmp4);
  const answer = await session.line.ask(session.transport, NS.media, {
    type: 'LOAD', autoplay: true, currentTime: Math.max(0, Number(item.t) || 0), ...(active ? { activeTrackIds: [active.trackId] } : {}),
    media: {
      contentId: session.door.url(item.src), contentType: hls ? 'application/x-mpegurl' : 'video/mp4', streamType: 'BUFFERED', tracks,
      ...(fmp4 ? { hlsSegmentFormat: 'fmp4', hlsVideoSegmentFormat: 'fmp4' } : {}),
      textTrackStyle: { foregroundColor: '#FFFFFFFF', backgroundColor: '#00000000', edgeType: 'OUTLINE', edgeColor: '#000000FF', fontScale: 1.05 },
      metadata: { metadataType: 0, title: String(item.title || '').slice(0, 200), subtitle: String(item.subtitle || '').slice(0, 200),
        ...(/^https:\/\//.test(item.poster || '') ? { images: [{ url: item.poster }] } : {}) },
    },
  }, 45000);
  if (answer.type !== 'MEDIA_STATUS') throw wrong('The TV could not play this stream.');
  return castStatus();
}

export function castStatus() {
  if (!now || now.over) return { active: false };
  const { media, name, host } = now;
  const playing = media?.playerState === 'PLAYING';
  return {
    active: true, name, host, state: now.going ? 'LOADING' : media?.playerState || 'BUFFERING', dur: media?.duration || 0,
    ep: now.ep, done: now.done, // the episodes that ended while the page may have been asleep
    t: Math.max(0, (media?.currentTime || 0) + (playing ? (Date.now() - media.at) / 1000 : 0)),
    ended: !now.going && finished(now),
    failed: !now.going && media?.playerState === 'IDLE' && media.idleReason === 'ERROR',
  };
}

export async function castControl({ action, t }) {
  if (!now || now.over) throw wrong('Nothing is playing on a TV.', 409);
  const { line, transport, media } = now;
  if (action === 'stop') {
    line.send('receiver-0', NS.receiver, { type: 'STOP', sessionId: now.app, requestId: 0 });
    end();
    return castStatus();
  }
  const type = { play: 'PLAY', pause: 'PAUSE', seek: 'SEEK' }[action];
  if (!type || !media?.mediaSessionId) throw wrong('The TV is not ready for that yet.', 409);
  await line.ask(transport, NS.media, { type, mediaSessionId: media.mediaSessionId, ...(type === 'SEEK' ? { currentTime: Math.max(0, Number(t) || 0) } : {}) });
  return castStatus();
}
