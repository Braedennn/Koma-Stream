// The episodes saved on this device. The app that saved a file says where it
// is; from then on the watch page plays that file instead of a stream, also
// without internet. What a show is called and looks like is kept along with it.
import { createReadStream, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { readFile, stat, unlink, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { showData } from './show-data.js';
import { audioLanguageName, normalizeDubLang } from './audio-lang.js';
import { desktopMediaHeaders } from './provider-media.js';
import { assToVtt } from './subtitle-file.js';

const root = process.env.KOMA_DATA_DIR?.trim() ? resolve(process.env.KOMA_DATA_DIR.trim()) : fileURLToPath(new URL('../.data/', import.meta.url));
const FILE = join(root, 'downloads.json');
const cover = id => join(root, `download-cover-${id}`);
const wrong = (message, status = 400) => Object.assign(new Error(message), { status });

let shelf = { episodes: {}, shows: {} };
try {
  const read = JSON.parse(readFileSync(FILE, 'utf8'));
  if (read?.episodes && read?.shows) shelf = read;
  // An iPhone moves the app's folder with every update.
  const folder = process.env.KOMA_DOWNLOADS_DIR;
  if (folder) for (const e of Object.values(shelf.episodes)) for (const kind of ['file', 'subtitles']) if (e[kind]) e[kind] = join(folder, basename(e[kind]));
} catch { /* nothing saved yet */ }

function save() {
  mkdirSync(root, { recursive: true });
  writeFileSync(`${FILE}.new`, JSON.stringify(shelf)); // a crash halfway must not lose the list
  renameSync(`${FILE}.new`, FILE);
}

const keyOf = (id, ep, type, lang) => `${id}-${ep}-${type === 'dub' ? `dub-${lang}` : 'sub'}`;
const sizeOf = file => stat(file).then(info => (info.isFile() ? info.size : 0), () => 0);

// Openings and endings come with the stream, not with the file.
const skips = new Map();
export function rememberSkips(id, ep, type, lang, { intro, outro }) {
  if (skips.size >= 200) skips.delete(skips.keys().next().value);
  skips.set(keyOf(id, ep, type, lang), { intro: intro || null, outro: outro || null });
}

/** { anilistId, ep, type, dubLang, files: [video, subtitles?] } */
export async function addDownload(body) {
  const id = Number(body?.anilistId), ep = Number(body?.ep);
  if (!Number.isInteger(id) || id < 1 || id > 1e8 || !Number.isInteger(ep) || ep < 0 || ep > 1e5) throw wrong('That episode is not valid.');
  const type = body.type === 'dub' ? 'dub' : 'sub', lang = type === 'dub' ? normalizeDubLang(body.dubLang) : '';
  const [file, subtitles = ''] = Array.isArray(body.files) ? body.files.map(String) : [];
  const fits = (path, kinds) => isAbsolute(path) && kinds.includes(extname(path).toLowerCase());
  if (!file || !fits(file, ['.mp4', '.ts']) || (subtitles && !fits(subtitles, ['.srt', '.ass']))) throw wrong('That file is not an episode.');
  if (!await sizeOf(file)) throw wrong('That file is not there.', 404);
  const key = keyOf(id, ep, type, lang);
  const media = (await showData(id).catch(() => null))?.Media;
  if (media) shelf.shows[id] = media;
  shelf.episodes[key] = { key, id, ep, type, lang, file, subtitles, at: Date.now(), ...skips.get(key) };
  save();
  const picture = media?.coverImage?.large;
  if (picture && !await sizeOf(cover(id))) {
    await fetch(picture, { signal: AbortSignal.timeout(15000) }).then(async r => r.ok && writeFile(cover(id), Buffer.from(await r.arrayBuffer()))).catch(() => {});
  }
  return { key };
}

/** What is saved and still there, by show. */
export async function listDownloads() {
  const found = await Promise.all(Object.values(shelf.episodes).map(async e => ({ ...e, size: await sizeOf(e.file) })));
  const shows = new Map();
  for (const { id, key, ep, type, lang, size, file, at } of found.filter(e => e.size).sort((a, b) => a.ep - b.ep)) {
    const title = shelf.shows[id]?.title;
    if (!shows.has(id)) shows.set(id, { id, title: title?.english || title?.romaji || `Anime ${id}`, cover: `/api/downloads/cover/${id}`, at: 0, episodes: [] });
    const show = shows.get(id);
    show.at = Math.max(show.at, at);
    show.episodes.push({ key, ep, type, dubLang: lang, audio: type === 'dub' ? `${lang === 'en' ? '' : `${audioLanguageName(lang)} `}Dub` : 'Sub', size, playable: /\.mp4$/i.test(file) });
  }
  return { shows: [...shows.values()].sort((a, b) => b.at - a.at) };
}

/** Deletes the files too. */
export async function removeDownload(key) {
  const item = Object.hasOwn(shelf.episodes, String(key)) && shelf.episodes[key];
  if (!item) throw wrong('That episode is not in your downloads.', 404);
  try { await unlink(item.file); }
  catch (error) { if (error.code !== 'ENOENT') throw wrong('The file could not be deleted. It may be open in another program.', 409); }
  if (item.subtitles) await unlink(item.subtitles).catch(() => {});
  delete shelf.episodes[key];
  if (!Object.values(shelf.episodes).some(e => e.id === item.id)) {
    delete shelf.shows[item.id];
    await unlink(cover(item.id)).catch(() => {});
  }
  save();
  return { ok: true };
}

/** The show as it was when its first episode was saved, for a device that is offline. */
export const savedShow = id => shelf.shows[id] || null;

/** The answer to "find me this stream" when the episode is saved here. */
export async function savedStream(q) {
  const type = q.get('type') === 'dub' ? 'dub' : 'sub';
  const item = shelf.episodes[keyOf(q.get('anilistId'), q.get('ep'), type, normalizeDubLang(q.get('dubLang')))];
  if (!item || !/\.mp4$/i.test(item.file) || !await sizeOf(item.file)) return null;
  return {
    playbackMode: 'mp4', mp4ProxyUrl: `/api/downloads/video/${item.key}`, server: 'Saved on this device',
    type, ...(type === 'dub' ? { dubLang: item.lang, dubLangs: [item.lang] } : {}), intro: item.intro || null, outro: item.outro || null,
    subtitles: item.subtitles ? [{ url: `/api/downloads/subtitles/${item.key}`, lang: 'en', label: 'English', default: true }] : [],
  };
}

export const fileOf = key => (Object.hasOwn(shelf.episodes, key) ? shelf.episodes[key].file : '');

const toVtt = text => (text.includes('[Script Info]') ? assToVtt(text) : `WEBVTT\n\n${text.replace(/^\uFEFF/, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`);

/** Sends a file, or the part of it a player asks for. */
export async function sendVideo(req, res, file, headers = {}) {
  const size = file ? await sizeOf(file) : 0;
  if (!size) { res.writeHead(404, headers); return res.end(); }
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '') || [];
  let start = 0, end = size - 1;
  const part = Boolean(from || to);
  if (from) { start = Number(from); if (to) end = Math.min(end, Number(to)); }
  else if (to) start = Math.max(0, size - Number(to));
  if (part && (start > end || start >= size)) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` }); return res.end(); }
  res.writeHead(part ? 206 : 200, { ...headers, 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    'Content-Length': end - start + 1, ...(part ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}) });
  if (req.method === 'HEAD') return res.end();
  const stream = createReadStream(file, { start, end });
  stream.on('error', () => res.destroy());
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

/** /api/downloads/video|subtitles|cover/… */
export async function sendDownload(req, res, kind, key) {
  const headers = desktopMediaHeaders(req.headers.origin);
  if (kind === 'video') return sendVideo(req, res, fileOf(key), headers);
  const data = await (kind === 'cover' ? readFile(cover(Number(key) || 0))
    : readFile(shelf.episodes[key]?.subtitles || '', 'utf8').then(toVtt)).catch(() => null);
  res.writeHead(data ? 200 : 404, { ...headers, 'Cache-Control': 'no-store', ...(data ? { 'Content-Type': kind === 'cover' ? 'image/jpeg' : 'text/vtt; charset=utf-8' } : {}) });
  res.end(data || '');
}
