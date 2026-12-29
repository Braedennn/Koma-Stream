// Saves one episode as an ordinary video file: the stream's pieces, in order, as
// one download. Everything is asked of Koma's own routes, so a download gets the
// same checked stream, limits and link signing as the player.
//
// Most streams come as .ts pieces. They are repacked as .mp4 on the way, without
// touching the picture or sound; the few that can't be stay a .ts file.
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';
import { rememberSkips } from './library.js';
import { showData } from './show-data.js';
import { canRepack, Mp4 } from './mp4.js';
import { audioLanguageName, audioTracks, normalizeDubLang } from './audio-lang.js';

const AHEAD = 3;     // pieces fetched at the same time
const AT_ONCE = 2;   // downloads at the same time
let running = 0;
const totals = new Map(); // episode → expected size in bytes, while it downloads

const failed = (message, status = 502) => Object.assign(new Error(message), { status });

/** The pieces of a media playlist in order, with the header piece when it has one. */
export function pieces(playlist, base) {
  const list = [];
  let ended = false;
  for (const raw of playlist.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^#EXT-X-KEY:(?!.*METHOD=NONE)/.test(line) || line.startsWith('#EXT-X-BYTERANGE')) throw failed('This stream can’t be saved as a file.');
    const map = /^#EXT-X-MAP:.*URI="([^"]+)"/.exec(line);
    if (map && (list.length || /BYTERANGE/.test(line))) throw failed('This stream can’t be saved as a file.');
    if (map) list.push(new URL(map[1], base).href);
    if (line === '#EXT-X-ENDLIST') ended = true;
    if (line && !line.startsWith('#')) list.push(new URL(line, base).href);
  }
  if (!list.length || !ended) throw failed('This stream can’t be saved as a file.');
  return { list, ext: /^#EXT-X-MAP:/m.test(playlist) ? 'mp4' : 'ts' };
}

/** The best picture a master playlist offers. */
export function bestVariant(master, base) {
  const lines = master.split(/\r?\n/).map(line => line.trim());
  let best = null;
  lines.forEach((line, i) => {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) return;
    const uri = lines.slice(i + 1).find(next => next && !next.startsWith('#'));
    const rate = Number(/[:,]BANDWIDTH=(\d+)/.exec(line)?.[1]) || 0;
    if (uri && (!best || rate > best.rate)) best = { rate, url: new URL(uri, base).href };
  });
  return best?.url || null;
}

/** Pictures and sound that come apart, piece by piece. The sound goes first: Mp4 follows the picture's clock. */
export function together(video, audio) {
  if (audio.ext !== 'ts' || video.ext !== 'ts' || Math.abs(audio.list.length - video.list.length) > 1) throw failed('This stream can’t be saved as a file.');
  return Array.from({ length: Math.max(audio.list.length, video.list.length) }, (_, i) => [audio.list[i], video.list[i]]).flat().filter(Boolean);
}

/** WebVTT as SubRip, which video players load by themselves when it has the video's name. */
export function toSrt(vtt) {
  const time = value => (value.split(':').length < 3 ? `00:${value}` : value).replace('.', ',');
  let n = 0;
  return vtt.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n{2,}/).map(block => {
    const lines = block.split('\n');
    const at = lines.findIndex(line => line.includes('-->'));
    const [, from, to] = /^\s*([\d:.]+)\s+-->\s+([\d:.]+)/.exec(lines[at] || '') || [];
    const text = lines.slice(at + 1).join('\n').trim();
    return from && text ? `${++n}\n${time(from)} --> ${time(to)}\n${text}\n` : '';
  }).filter(Boolean).join('\n');
}

/** A name every system accepts. */
export function fileName(title, ep, type, lang = 'en') {
  const clean = String(title).replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
  return `${clean || 'Anime'} - Episode ${ep} (${type === 'dub' ? `${lang === 'en' ? '' : `${audioLanguageName(lang)} `}Dub` : 'Sub'})`;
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
    const name = fileName(media?.title?.english || media?.title?.romaji || `Anime ${id}`, ep, type, stream.dubLang);
    const english = (stream.subtitles || []).filter(track => /^en/i.test(track.lang || track.label || ''));
    const subtitle = type === 'sub' && (english.find(track => !/sign|song/i.test(track.label || '')) || english[0]);
    if (part === 'subtitles') {
      if (!subtitle?.url) return json(404, { error: 'This episode has no separate subtitles.' });
      const text = toSrt((await get(new URL(subtitle.url, own), { signal: stop.signal })).toString());
      res.writeHead(200, { 'Content-Type': 'application/x-subrip; charset=utf-8', ...attachment(`${name}.srt`) });
      return res.end(text);
    }

    let list = null, ext = 'mp4', mp4 = null;
    const file = stream.mp4ProxyUrl;
    if (!file) {
      if (!stream.hlsProxyUrl) throw failed('This stream can’t be saved as a file.');
      const url = new URL(stream.hlsProxyUrl, own).href;
      const text = (await get(url, { signal: stop.signal })).toString();
      const read = async at => pieces((await get(at, { signal: stop.signal })).toString(), at);
      const variant = bestVariant(text, url);
      // The player's link leaves one language in the playlist.
      const sound = audioTracks(text).find(track => track.uri);
      const video = variant ? await read(variant) : pieces(text, url);
      ({ list, ext } = video);
      if (ext === 'ts' && canRepack(await get(list[0], { signal: stop.signal }))) { ext = 'mp4'; mp4 = new Mp4(); }
      if (sound) {
        if (!mp4) throw failed('This stream can’t be saved as a file.');
        list = together(video, await read(new URL(sound.uri, url).href));
      }
    }
    if (part === 'info') {
      const heard = type === 'dub' ? normalizeDubLang(stream.dubLang) : '';
      rememberSkips(id, ep, type, heard, stream);
      // `saved` is what the app hands back, with the files, once they are written.
      return json(200, { name: `${name}.${ext}`, subtitles: subtitle?.url ? `${name}.srt` : null, saved: { anilistId: id, ep, type, dubLang: heard } });
    }

    if (running >= AT_ONCE) return json(503, { error: 'Two episodes are downloading already. Try again when one is done.' }, { 'Retry-After': '60' });
    running++; counted = true;
    const head = { 'Content-Type': ext === 'ts' ? 'video/mp2t' : 'video/mp4', 'Cache-Control': 'no-store', ...attachment(`${name}.${ext}`) };
    if (file) {
      const source = await fetch(new URL(file, own), { signal: stop.signal });
      if (!source.ok) throw failed(`The video host answered with status ${source.status}.`);
      const size = source.headers.get('content-length');
      if (size) totals.set(key, Number(size));
      res.writeHead(200, { ...head, ...(size ? { 'Content-Length': size } : {}) });
      for await (const chunk of source.body) if (!res.write(chunk)) await once(res, 'drain', { signal: stop.signal });
      return res.end();
    }
    const ahead = [];
    let next = 0, sent = 0;
    const fill = () => {
      while (ahead.length < AHEAD && next < list.length) {
        const job = get(list[next++], { signal: stop.signal });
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
