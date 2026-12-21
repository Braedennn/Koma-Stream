import https from 'node:https';
import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import { randomBytes } from 'node:crypto';
import { AUDIO_LANG, chooseAudio } from './audio-lang.js';

// Restrict the actual connection, including DNS changes and every redirect.
// IPv4 only until we can enforce equivalent special-range checks on IPv6.
export function publicAddress(ip) {
  if (isIP(ip) !== 4) return false;
  const [a,b,c] = ip.split('.').map(Number);
  return a > 0 && a < 224 && a !== 10 && a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) && !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || b === 0 || b === 88 && c === 99)) &&
    !(a === 198 && (b === 18 || b === 19 || b === 51 && c === 100)) &&
    !(a === 203 && b === 0 && c === 113) && ip !== '168.63.129.16';
}

function publicLookup(host, _, callback) {
  lookup(host, { family: 4 }, (err, ip) => {
    if (err || !publicAddress(ip)) return callback(new Error('Blocked address'));
    callback(null, ip, 4);
  });
}

export function destination(raw, base) {
  const u = new URL(raw, base);
  if (u.protocol !== 'https:' || u.username || u.password || u.port ||
      u.href.length > 8192 || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(u.hostname) ||
      /\.(local|internal|localhost|home|lan)$/i.test(u.hostname)) throw new Error('Blocked destination');
  return u;
}

const agent = new https.Agent({ keepAlive: true, maxSockets: 6, maxTotalSockets: 16, maxFreeSockets: 2 });
const anigatoHosts = new Set(['anigato.lol', 'totallynotsegments.site', 'beta.zanora.xyz',
  'cdnx.aniwatchtv.site', 'megaplays.se', 'proxy.megaplays.se', 'nekotube.cc', 'player.kototv.to', 'relay.lfmx.app']);

function approved(raw, referer, base) {
  const u = destination(raw, base);
  const allowed = new URL(referer).hostname === 'xanime.me'
    ? /^(xanime\.me|xanivsrc\d{1,2}\.org)$/.test(u.hostname)
    : anigatoHosts.has(u.hostname);
  if (!allowed) throw new Error('Unexpected media host');
  return u;
}

export async function download(url, { signal, referer, range, metadata = false, probe = false }, hops = 0) {
  const u = approved(url, referer);
  const headers = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
    Accept: metadata ? 'application/json' : '*/*', Referer: referer, Origin: new URL(referer).origin };
  if (range) headers.Range = range;
  const res = await new Promise((resolve, reject) => {
    https.get(u, { headers, signal, agent, family: 4, lookup: publicLookup }, resolve).on('error', reject);
  });
  const status = res.statusCode;
  if ([301,302,303,307,308].includes(status) && res.headers.location && hops < 3) {
    res.destroy();
    const next = destination(res.headers.location, u);
    if (metadata && next.origin !== u.origin) throw new Error('Unexpected provider redirect');
    return download(next, { signal, referer, range, metadata, probe }, hops + 1);
  }
  if (![200,206].includes(status) || /^text\/html/i.test(res.headers['content-type'] || '')) {
    res.destroy();
    throw Object.assign(new Error('Unavailable stream'), { status });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > (metadata ? 3 : 16) * 1024 * 1024) throw new Error('Oversized response');
    chunks.push(chunk);
    if (probe && size >= 1024) break;
  }
  return { bytes: Buffer.concat(chunks), url: u.href, status, range: res.headers['content-range'] };
}

const sessions = new Map();
const prefix = '/api/provider-media/';
const lifetime = 3 * 60 * 60 * 1000;
function video(bytes) {
  return bytes[0] === 0x47 && bytes[188] === 0x47 ||
    ['styp','ftyp','moof','sidx','mdat'].includes(bytes.toString('ascii', 4, 8));
}

// Never give the player a provider URL or accept a URL from a browser.
export function playback(referer, type, load = download) {
  const id = randomBytes(20).toString('hex');
  const entries = new Map();
  const paths = new Map();
  let total = 0;
  function register(raw, base, kind) {
    const url = approved(raw, referer, base).href;
    const key = kind + url;
    if (paths.has(key)) return paths.get(key);
    total += url.length;
    if (entries.size >= 6000 || total > 2000000) throw new Error('Oversized playlist');
    const path = prefix + id + '/' + entries.size + (kind === 'playlist' ? '.m3u8' : '');
    entries.set(path, { url, kind });
    paths.set(key, path);
    return path;
  }
  async function read(path, signal, range, probe = false) {
    const entry = entries.get(path);
    if (!entry) throw new Error('Unknown resource');
    if (entry.cached) return entry.cached;
    const { kind } = entry;
    const r = await load(entry.url, { signal, referer, range, probe });
    if (kind === 'playlist') {
      if (r.bytes.length > 1024 * 1024) throw new Error('Oversized playlist');
      const text = r.bytes.toString().trim();
      if (!/^#EXTM3U\r?\n/.test(text)) throw new Error('Invalid playlist');
      const audio = chooseAudio(text, AUDIO_LANG[type]);
      if (!audio.ok) throw new Error('Wrong audio');
      const master = /^#EXT-X-STREAM-INF:/m.test(text);
      const lines = audio.master.split(/\r?\n/).map(raw => {
        const line = raw.trim();
        if (!line) return '';
        if (!line.startsWith('#')) return register(line, r.url, master ? 'playlist' : 'segment');
        if (/^#EXT-X-(CONTENT-STEERING|DEFINE|SESSION-DATA|DATERANGE|PRELOAD-HINT|RENDITION-REPORT|PART|IMAGE-STREAM-INF)/i.test(line)) return '';
        const child = /^#EXT-X-(MEDIA:|I-FRAME-STREAM-INF:)/.test(line) ? 'playlist'
          : /^#EXT-X-(SESSION-)?KEY:/.test(line) ? 'key' : 'segment';
        const rewritten = line.replace(/\bURI="([^"]+)"/gi, (_, value) => 'URI="' + register(value, r.url, child) + '"');
        if (/URI\s*=/i.test(rewritten.replaceAll(/URI="\/api\/provider-media\/[a-f0-9]+\/\d+(?:\.m3u8)?"/g, ''))) throw new Error('Invalid URI');
        return rewritten;
      });
      const result = { bytes: Buffer.from(lines.join('\n') + '\n'), mime: 'application/vnd.apple.mpegurl',
        next: lines.find(line => line && !line.startsWith('#')), master };
      if (master || lines.includes('#EXT-X-ENDLIST')) {
        total += result.bytes.length;
        if (total > 4000000) throw new Error('Oversized playlist');
        entry.cached = result;
      }
      return result;
    }
    const vtt = /^WEBVTT\b/.test(r.bytes.toString('utf8', 0, 16).trimStart());
    if (kind === 'subtitle' && !vtt || kind === 'key' && r.bytes.length !== 16 ||
        probe && !video(r.bytes) || !r.bytes.length) throw new Error('Invalid media');
    return { ...r, mime: vtt ? 'text/vtt' : 'application/octet-stream' };
  }
  return async (source, signal) => {
    const hlsProxyUrl = register(source.url, referer, 'playlist');
    let list = await read(hlsProxyUrl, signal);
    if (list.master) list = await read(list.next, signal);
    if (list.master || !list.next) throw new Error('No segments');
    await read(list.next, signal, undefined, true);
    const subtitles = [];
    for (const sub of (source.subtitles || []).slice(0, 4)) {
      try {
        if (sub.url) subtitles.push({ lang: sub.lang, url: register(sub.url, referer, 'subtitle') });
      } catch { /* omit unsupported tracks */ }
    }
    for (const [key, value] of sessions) if (value.expires < Date.now()) sessions.delete(key);
    if (sessions.size >= 12) sessions.delete(sessions.keys().next().value);
    sessions.set(id, { read, expires: Date.now() + lifetime });
    return { playbackMode: 'hls', hlsProxyUrl, subtitles, type };
  };
}

export function desktopMediaHeaders(origin) {
  if (!['http://dioxus.index.html', 'https://dioxus.index.html', 'dioxus://index.html'].includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Expose-Headers': 'Content-Range, Accept-Ranges',
    Vary: 'Origin',
  };
}

export async function providerMedia(req, res, path) {
  const id = path.slice(prefix.length).split('/')[0];
  const session = sessions.get(id);
  const cors = desktopMediaHeaders(req.headers.origin);
  if (req.method === 'OPTIONS' && cors['Access-Control-Allow-Origin']) {
    res.writeHead(204, { ...cors, 'Access-Control-Allow-Methods': 'GET, HEAD',
      'Access-Control-Allow-Headers': 'Range' });
    return res.end();
  }
  if (!session || session.expires < Date.now() || !['GET', 'HEAD'].includes(req.method)) {
    res.writeHead(404, cors);
    return res.end();
  }
  sessions.delete(id);
  sessions.set(id, session);
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, 20000);
  res.once('close', stop);
  try {
    const range = req.headers.range;
    if (range && !/^bytes=\d{1,16}-\d{0,16}$/.test(range)) throw new Error('Bad range');
    const r = await session.read(path, controller.signal, range);
    res.writeHead(r.status || 200, { ...cors, 'Content-Type': r.mime, 'Content-Length': r.bytes.length,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      ...(r.status === 206 && r.range ? { 'Content-Range': r.range } : {}) });
    res.end(req.method === 'HEAD' ? undefined : r.bytes);
  } catch {
    if (!res.headersSent) res.writeHead(502, cors);
    res.end();
  } finally {
    clearTimeout(timer);
    res.off('close', stop);
  }
}
