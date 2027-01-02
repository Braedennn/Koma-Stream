// Saves one episode as an ordinary video file: the stream's pieces, in order, as
// one download. Everything is asked of Koma's own routes, so a download gets the
// same checked stream, limits and link signing as the player.
//
// Most streams come as .ts pieces. They are repacked as .mp4 on the way, without
// touching the picture or sound; the few that can't be stay a .ts file.
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';
import { createDecipheriv } from 'node:crypto';
import { rememberSkips } from './library.js';
import { showData } from './show-data.js';
import { canRepack, Mp4 } from './mp4.js';
import { cues, toAss } from './subtitle-file.js';
import { audioLanguageName, audioTracks, normalizeDubLang } from './audio-lang.js';

const AHEAD = 3;     // pieces fetched at the same time
const AT_ONCE = 2;   // downloads at the same time
let running = 0;
const totals = new Map(); // episode → expected size in bytes, while it downloads

const failed = (message, status = 502) => Object.assign(new Error(message), { status });

/** The pieces of a media playlist in order, with the header piece when it has one. A piece that needs a key names it after a #. */
export function pieces(playlist, base) {
  const list = [];
  let ended = false, lock = '';
  for (const raw of playlist.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXT-X-KEY:')) {
      const [, key, iv] = /METHOD=AES-128,URI="([^"]+)",IV=0x([0-9a-f]{32})$/i.exec(line) || [];
      if (!key && !line.includes('METHOD=NONE')) throw failed('This stream can’t be saved as a file.');
      lock = key ? `#${new URLSearchParams({ key: new URL(key, base).href, iv })}` : '';
    }
    if (line.startsWith('#EXT-X-BYTERANGE')) throw failed('This stream can’t be saved as a file.');
    const map = /^#EXT-X-MAP:.*URI="([^"]+)"/.exec(line);
    if (map && (list.length || /BYTERANGE/.test(line))) throw failed('This stream can’t be saved as a file.');
    if (map) list.push(new URL(map[1], base).href);
    if (line === '#EXT-X-ENDLIST') ended = true;
    if (line && !line.startsWith('#')) list.push(new URL(line, base).href + lock);
  }
  if (!list.length || !ended) throw failed('This stream can’t be saved as a file.');
  return { list, ext: /^#EXT-X-MAP:/m.test(playlist) ? 'mp4' : 'ts' };
}

/** The best picture a master playlist offers, or the best that is no taller than `quality`. */
export function bestVariant(master, base, quality = Infinity) {
  const lines = master.split(/\r?\n/).map(line => line.trim());
  const all = [];
  lines.forEach((line, i) => {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) return;
    const uri = lines.slice(i + 1).find(next => next && !next.startsWith('#'));
    const rate = Number(/[:,]BANDWIDTH=(\d+)/.exec(line)?.[1]) || 0;
    // A wide film is 1920x800 and still 1080p.
    const [, w, h] = /[:,]RESOLUTION=(\d+)x(\d+)/.exec(line) || [];
    if (uri) all.push({ rate, height: w ? Math.max(Number(h), Math.round(w * 9 / 16)) : 0, url: new URL(uri, base).href });
  });
  const fits = all.filter(v => v.height && v.height <= quality * 1.02).sort((a, b) => b.rate - a.rate);
  if (quality < Infinity) return fits[0] || all.sort((a, b) => a.height - b.height || a.rate - b.rate)[0] || null;
  return all.sort((a, b) => b.rate - a.rate)[0] || null;
}

/** Pictures and sound that come apart, piece by piece. The sound goes first: Mp4 follows the picture's clock. */
export function together(video, audio) {
  if (audio.ext !== 'ts' || video.ext !== 'ts' || Math.abs(audio.list.length - video.list.length) > 1) throw failed('This stream can’t be saved as a file.');
  return Array.from({ length: Math.max(audio.list.length, video.list.length) }, (_, i) => [audio.list[i], video.list[i]]).flat().filter(Boolean);
}

/** WebVTT as SubRip, which video players load by themselves when it has the video's name. */
export function toSrt(vtt) {
  return cues(vtt).map(({ from, to, text }, i) => `${i + 1}\n${from.replace('.', ',')} --> ${to.replace('.', ',')}\n${text}\n`).join('\n');
}

/** A name every system accepts. */
export function fileName(title, ep, type, lang = 'en', height = 0) {
  const clean = String(title).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
  return `${clean || 'Anime'} - Episode ${ep} (${type === 'dub' ? `${lang === 'en' ? '' : `${audioLanguageName(lang)} `}Dub` : 'Sub'}${height ? `, ${height}p` : ''})`;
}

let lastKey = {}; // one key usually opens a whole episode
/** A piece of the video, opened with its key when it has one. */
export async function piece(url, options) {
  const [from, lock] = url.split('#');
  const bytes = await get(from, options);
  if (!lock) return bytes;
  const q = new URLSearchParams(lock);
  if (lastKey.url !== q.get('key')) lastKey = { url: q.get('key'), bytes: await get(q.get('key'), options) };
  const open = createDecipheriv('aes-128-cbc', lastKey.bytes, Buffer.from(q.get('iv'), 'hex'));
  return Buffer.concat([open.update(bytes), open.final()]);
}

async function get(url, options = {}, tries = 4) {
  for (let i = 1; ; i++) {
    const signal = AbortSignal.any ? AbortSignal.any([AbortSignal.timeout(30000), options.signal].filter(Boolean)) : AbortSignal.timeout(30000);
    try {
      const r = await fetch(url, { ...options, signal });
      if (!r.ok) throw Object.assign(failed(`The video host answered with status ${r.status}.`), { wait: Number(r.headers.get('retry-after')) || 0 });
      return Buffer.from(await r.arrayBuffer());
    } catch (error) {
      if (i >= tries || options.signal?.aborted) throw error;
      await sleep(Math.min(60, error.wait || 2 ** i) * 1000);
    }
  }
}

export async function download(req, res, part, query) {
  const json = (status, body, extra) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    res.end(JSON.stringify(body));
  };
  const stop = new AbortController();
  res.once('close', () => stop.abort());
  const [id, ep] = [query.get('anilistId'), query.get('ep')];
  const type = query.get('type') === 'dub' ? 'dub' : 'sub';
  if (!/^\d{1,8}$/.test(id || '') || !/^\d{1,5}$/.test(ep || '')) return json(400, { error: 'That episode link is not valid.' });
  const dubLang = normalizeDubLang(query.get('dubLang'));
  const quality = Number(query.get('quality')) || Infinity;
  // Left out by apps from before there was a choice. Those get none with a dub.
  const subs = ['none', 'ass'].includes(query.get('subs')) ? query.get('subs') : 'srt';
  const key = `${id}:${ep}:${type}:${dubLang}`;
  if (part === 'progress') return json(200, { total: totals.get(key) || null });
  const own = `http://127.0.0.1:${req.socket.localPort}`;
  let counted = false;
  try {
    // Exactly the player's request, so an episode that is playing is answered at once.
    const ask = new URLSearchParams({ source: 'anikoto', anilistId: id, ep, type, fallback: 'animeheaven', saved: '0', ...(type === 'dub' ? { dubLang } : {}) });
    const answer = await fetch(`${own}/api/stream/watch?${ask}`, { signal: stop.signal, headers: { 'x-koma-deadline': '60000' } });
    const stream = await answer.json().catch(() => ({}));
    if (!answer.ok) return json(answer.status, { error: stream.error || 'No stream was found for this episode.' });

    const media = (await showData(Number(id)).catch(() => null))?.Media;
    const named = height => fileName(media?.title?.english || media?.title?.romaji || `Anime ${id}`, ep, type, stream.dubLang, height);
    const english = (stream.subtitles || []).filter(track => /^en/i.test(track.lang || track.label || ''));
    const subtitle = (type === 'sub' || query.has('subs')) && subs !== 'none' && (english.find(track => !/sign|song/i.test(`${track.lang} ${track.label}`)) || english[0]);
    if (part === 'subtitles') {
      if (!subtitle?.url) return json(404, { error: 'This episode has no separate subtitles.' });
      const vtt = (await get(new URL(subtitle.url, own), { signal: stop.signal })).toString();
      res.writeHead(200, { 'Content-Type': `${subs === 'ass' ? 'text/x-ssa' : 'application/x-subrip'}; charset=utf-8`, ...attachment(`${named()}.${subs}`) });
      return res.end(subs === 'ass' ? toAss(vtt, Object.fromEntries(query)) : toSrt(vtt));
    }

    let list = null, ext = 'mp4', mp4 = null, height = 0;
    const file = stream.mp4ProxyUrl;
    if (!file) {
      if (!stream.hlsProxyUrl) throw failed('This stream can’t be saved as a file.');
      const url = new URL(stream.hlsProxyUrl, own).href;
      const text = (await get(url, { signal: stop.signal })).toString();
      const read = async at => pieces((await get(at, { signal: stop.signal })).toString(), at);
      const variant = bestVariant(text, url, quality);
      height = variant?.height || 0;
      // The player's link leaves one language in the playlist.
      const sound = audioTracks(text).find(track => track.uri);
      const video = variant ? await read(variant.url) : pieces(text, url);
      ({ list, ext } = video);
      if (ext === 'ts' && canRepack(await piece(list[0], { signal: stop.signal }))) { ext = 'mp4'; mp4 = new Mp4(); }
      if (sound) {
        if (!mp4) throw failed('This stream can’t be saved as a file.');
        list = together(video, await read(new URL(sound.uri, url).href));
      }
    }
    // Named after its quality only when one was picked, so both can be kept.
    const name = named(quality < Infinity ? height : 0);
    if (part === 'info') {
      const heard = type === 'dub' ? normalizeDubLang(stream.dubLang) : '';
      rememberSkips(id, ep, type, heard, stream);
      // `saved` is what the app hands back, with the files, once they are written.
      return json(200, { name: `${name}.${ext}`, subtitles: subtitle?.url ? `${name}.${subs}` : null, height, saved: { anilistId: id, ep, type, dubLang: heard } });
    }

    if (running >= AT_ONCE) return json(503, { error: 'Two episodes are downloading already. Try again when one is done.' }, { 'Retry-After': '60' });
    running++; counted = true;
    const head = { 'Content-Type': ext === 'ts' ? 'video/mp2t' : 'video/mp4', 'Cache-Control': 'no-store', ...attachment(`${name}.${ext}`) };
    if (file) {
      let size = 0, sent = 0;
      for (let tries = 0; ; tries++) {
        const source = await fetch(new URL(file, own), { signal: stop.signal, headers: sent ? { Range: `bytes=${sent}-` } : {} });
        if (!source.ok || sent && source.status !== 206) throw failed(`The video host answered with status ${source.status}.`);
        if (!sent) {
          size = Number(source.headers.get('content-length'));
          if (size) totals.set(key, size);
          if (!res.headersSent) res.writeHead(200, { ...head, ...(size ? { 'Content-Length': size } : {}) });
        }
        try {
          for await (const chunk of source.body) {
            sent += chunk.length;
            if (!res.write(chunk)) await once(res, 'drain', { signal: stop.signal });
          }
          return res.end();
        } catch (error) {
          // The host hung up halfway: go on from there.
          if (stop.signal.aborted || !size || tries === 3) throw error;
          if (sent >= size) return res.end();
        }
      }
    }
    const ahead = [];
    let next = 0, sent = 0;
    const fill = () => {
      while (ahead.length < AHEAD && next < list.length) {
        const job = piece(list[next++], { signal: stop.signal });
        job.catch(() => {}); // reported when its turn comes
        ahead.push(job);
      }
    };
    fill();
    while (ahead.length) {
      const bytes = await ahead.shift();
      if (!res.headersSent) res.writeHead(200, head); // only once there is video to send
      const out = mp4 ? mp4.push(bytes) : bytes;
      sent += out.length;
      // No playlist tells its size, so it is guessed from the pieces so far. Pieces differ,
      // and a total that moves with each one is only distracting: small corrections wait.
      const guess = Math.round(sent / (next - ahead.length) * list.length), known = totals.get(key);
      if (!known || Math.abs(guess - known) > known * 0.05) totals.set(key, guess);
      if (!res.write(out)) await once(res, 'drain', { signal: stop.signal });
      fill();
    }
    res.end(mp4?.end());
  } catch (error) {
    if (stop.signal.aborted) return;
    console.error('[download]', error.message);
    // Half a file must not look like a finished one.
    if (res.headersSent) res.destroy();
    else json(error.status || 502, { error: error.status ? error.message : 'The episode could not be downloaded.' });
  } finally {
    if (counted) { running--; totals.delete(key); }
  }
}

function attachment(name) {
  const plain = name.replace(/[^\x20-\x7e]/g, '_');
  return { 'Content-Disposition': `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16)}`)}` };
}
