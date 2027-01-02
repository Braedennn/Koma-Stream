// Proxy to the local AniVault streaming server (anivault-scraper).
// The browser only ever talks to Koma (same-origin): the API key stays on
// this side of the fence, and media flows through /api/proxy/*. AniVault
// builds its proxy URLs with the host it was called on, and since Node's
// fetch won't let us override the Host header, we rewrite every absolute
// http://…:3000 URL it embeds (JSON fields, m3u8 playlists, vtt links) into
// same-origin relative paths instead.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { gql } from './anilist.js';
import { savedStream } from './library.js';
import { showData } from './show-data.js';
import { withProviders, providerWatch } from './stream-providers.js';
import { addressOf, rest as restSite } from './site-limit.js';
import { germanDub } from './aniworld.js';
import { frenchDub, italianDub, russianDub, spanishDub } from './dub-sites.js';
import { kickAssDub, kickAssEpisode } from './kickassanime.js';
import { AUDIO_LANG, audioLanguageName, audioTracks, chooseAudio, dubLangs, normalizeDubLang, trackLang } from './audio-lang.js';
import { anikotoCandidates, anikotoEntry, anikotoEpisodes, findProven, generic, heavenSearch, matchOffset, parseTitle, pickPart, samePart, searchTitle } from './part-map.js';

import { streamingBase as BASE } from './backend-ports.js';
// The streaming server's port. It is 3000 unless the app shell had to move it
// (something else was already on that port), so the addresses it hands out are
// rewritten with the port it is actually on.
const BASE_PORT = (() => { try { return new URL(BASE).port || '80'; } catch { return '3000'; } })();

function loadKey() {
  if (process.env.KOMA_ANIVAULT_KEY) return process.env.KOMA_ANIVAULT_KEY;
  const envPath = fileURLToPath(new URL('../servers/anivault-scraper/.env', import.meta.url));
  return readFile(envPath, 'utf8')
    .then(t => t.match(/^ANIVAULT_API_KEY=(.+)$/m)?.[1]?.trim() || '')
    .catch(() => '');
}
const keyPromise = loadKey();
// Restoring a watch page can reach the proxy before the bundled scraper binds.
const startupDeadline = process.env.KOMA_DESKTOP_BUNDLE === '1' ? Date.now() + 10000 : 0;

const OFFLINE = '{"error":"The streaming server isn\'t running. Start it with the start-servers.ps1 script in the Servers folder, then reload."}';
const FORWARDED = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified', 'cache-control'];

async function call(path, search, req, { signal } = {}) {
  const key = await keyPromise;
  if (!key) throw Object.assign(new Error('No AniVault API key configured.'), { status: 500 });
  const options = {
    headers: {
      'x-anivault-api-key': key,
      ...(req?.headers?.range ? { Range: req.headers.range } : {}),
      ...(req?.headers?.accept ? { Accept: req.headers.accept } : {}),
    },
    signal,
  };
  for (;;) {
    try {
      return await fetch(`${BASE}${path}${search || ''}`, options);
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED' || Date.now() >= startupDeadline) throw error;
      await delay(120, undefined, { signal });
    }
  }
}

const rewrite = text => text
  .replaceAll(`http://127.0.0.1:${BASE_PORT}`, '')
  .replaceAll(`http://localhost:${BASE_PORT}`, '');

// The playlists and files the player itself loads are served by the streaming
// server directly when it lives on this same machine: the player's segment
// then takes one hop instead of crossing Koma's Node a second time, which is
// the whole difference on a small processor. A remote streaming server stays
// behind the same fence as everything else.
const BASE_ORIGIN = (() => { try { return new URL(BASE).origin; } catch { return BASE; } })();
const DIRECT = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(BASE_ORIGIN) ? BASE_ORIGIN : '';
const absoluteMedia = text => DIRECT
  ? text.replaceAll(`http://127.0.0.1:${BASE_PORT}`, DIRECT).replaceAll(`http://localhost:${BASE_PORT}`, DIRECT)
  : text;

function sendJson(res, status, body, extra = null) {
  const buf = Buffer.from(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': buf.length, 'Cache-Control': 'no-store', ...(extra || {}) });
  res.end(buf);
}
const retryHeaders = r => r?.retryAfter ? { 'Retry-After': String(r.retryAfter) } : null;

/** JSON API passthrough: /api/stream/<rest> -> AniVault /api/<rest>. */
const watchCache = new Map(); // "path?search" -> { at, status, body } — watch resolves take seconds upstream
const inflight = new Map();   // same key -> pending { status, body }, so a prefetch and the real request share one resolve
const WATCH_TTL = 20e3, WATCH_CAP = 64; // signed links can expire after 90 seconds

// The whole watch resolution has a budget. The browser gives up after two
// minutes (public/js/streaming.js), and a player that says "couldn't get a
// stream" while the server is still working says nothing useful: the reason
// never reaches the screen. So the server finishes inside its own budget and
// names what stopped it.
const WATCH_BUDGET = 90e3;

// AniVault tries a source's video servers one after another, and a dead one can burn 8-16s on
// timeouts before it moves on. So Koma remembers which server last worked (per source + sub/dub)
// and asks for it first (AniVault still falls back to the others if it fails).
// ponytail: one request per lookup on purpose. Racing all servers in parallel looked faster, but
// every AniVault request re-runs its site lookups (DesiDub's queue is one-at-a-time), so parallel
// requests just queue up behind each other.
const goodServer = new Map(); // "anikoto:sub" -> "HD-1"

// Thumbnail-sprite WebVTT files are listed beside real subtitles by some
// embed hosts. They are not captions; showing one prints image references as
// subtitle text.
const THUMBNAIL_TRACK = /(?:\/preview\/|thumbnails?\.vtt|sprite_)/i;
function isSubtitleTrack(track) {
  if (!track || typeof track !== 'object') return false;
  const url = String(track.url || track.file || track.src || '');
  const label = String(track.label || track.lang || track.language || '');
  const kind = String(track.kind || '').toLowerCase();
  if (kind && !/subtitle|caption/.test(kind)) return false;
  if (THUMBNAIL_TRACK.test(url)) return false;
  if (/thumbnails?|sprite/i.test(label)) return false;
  return true;
}

async function upstreamJson(rest, search, req, ms) {
  const r = await call(`/api${rest}`, search, req, { signal: AbortSignal.timeout(ms) });
  let body = rewrite(await r.text().catch(() => '{"error":"The streaming server sent an unreadable response."}'));
  let data = null;
  try { data = JSON.parse(body); } catch { /* leave null */ }
  if (data && Array.isArray(data.subtitles)) {
    const kept = data.subtitles.filter(isSubtitleTrack);
    if (kept.length !== data.subtitles.length) {
      data = { ...data, subtitles: kept };
      body = JSON.stringify(data);
    }
  }
  // A 429 carries how long the limiter wants to be left alone; the watch
  // page turns that into an automatic retry instead of a dead end.
  return { status: r.status, body, data, retryAfter: Number(r.headers.get('retry-after')) || 0 };
}

/* ---------- which language is the stream in? ----------
 *
 * The sites put several audio tracks into one playlist and mark the first as
 * the default, so the player takes Hindi when English was asked for. The
 * playlist says which track is which, and the track that was asked for is the
 * one that gets played — or, when the stream has no track in that language,
 * the stream is passed over for another one.
 */

const masters = new Map(); // search -> { at, text } — the master playlist of a stream
const MASTER_TTL = 10 * 60e3;

/**
 * The master playlist of a stream, as the streaming server proxies it.
 *
 * It is needed twice: once to see which languages the stream offers, and once
 * to hand it to the player. Keeping it here makes the second one a copy
 * instead of another trip to the site.
 */
async function masterPlaylist(search, ms = 30000) {
  const hit = masters.get(search);
  if (hit && Date.now() - hit.at < MASTER_TTL) return hit.text;
  const r = await call('/api/proxy/hls', search, null, { signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw Object.assign(new Error(`The playlist could not be read (${r.status}).`), { body: (await r.text().catch(() => '')).slice(0, 200) });
  const text = await r.text();
  if (text.trimStart().startsWith('#EXTM3U') && (!text.includes('#EXTINF') || text.includes('#EXT-X-ENDLIST'))) {
    keepMaster(search, text);
  }
  return text;
}
function keepMaster(search, text) {
  if (masters.size >= 128) masters.delete(masters.keys().next().value);
  masters.set(search, { at: Date.now(), text });
}

/** The query behind a watch answer's playlist URL. */
function playlistQuery(r) {
  const url = r?.data?.hlsProxyUrl;
  if (!url) return '';
  const query = String(url).split('?')[1] || '';
  return query ? `?${query}` : '';
}

/**
 * Read the playlist the player is about to load.
 *
 * Null when the host refused it (a 502) or sent something that is not a
 * playlist at all. This is the file the viewer waits for, so a dead one has
 * to be caught here rather than in the player's spinner.
 */
async function readPlaylist(r, ms = 30000) {
  const search = playlistQuery(r);
  if (!search) return null;
  const text = await masterPlaylist(search, ms).catch(err => {
    console.error('[stream] the playlist did not load:', err?.message, '|', err?.body || '');
    return null;
  });
  if (!text || !text.trimStart().startsWith('#EXTM3U')) {
    console.error('[stream] the host did not send a playlist');
    return null;
  }
  return text;
}

/** The first variant in a master playlist, or nothing when this is already a media playlist. */
function variantUri(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trimStart().startsWith('#EXT-X-STREAM-INF')) continue;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j].trim();
      if (line && !line.startsWith('#')) return line;
    }
  }
  return '';
}

/** The first media file in a media playlist. */
function segmentUri(text) {
  return String(text || '').split(/\r?\n/).map(line => line.trim()).find(line => line && !line.startsWith('#')) || '';
}

/** A playlist URI becomes the query for the same AniVault proxy, wherever the playlist was loaded from. */
function nestedSearch(value, parentSearch) {
  const parent = new URL(`${BASE}/api/proxy/hls${parentSearch}`);
  const url = new URL(value, parent);
  if (url.pathname === '/api/proxy/hls') return url.search;
  const q = new URLSearchParams(parent.search);
  q.set('url', url.href);
  q.delete('lang');
  return `?${q}`;
}

/**
 * A master playlist can answer perfectly while every video segment is on a
 * dead CDN. Read one variant and a few bytes of its first segment before
 * calling the mirror playable, so the walk reaches a mirror that really plays.
 */
async function mediaPlays(master, search, ms = 20000) {
  const until = Date.now() + ms;
  const left = () => Math.max(1, until - Date.now());
  try {
    let media = master, mediaSearch = search;
    const variant = variantUri(master);
    if (variant) {
      mediaSearch = nestedSearch(variant, search);
      media = await masterPlaylist(mediaSearch, left());
    }
    const segment = segmentUri(media);
    if (!segment || Date.now() >= until) return false;
    const r = await call('/api/proxy/hls', nestedSearch(segment, mediaSearch), {
      headers: { range: 'bytes=0-4095', accept: '*/*' },
    }, { signal: AbortSignal.timeout(left()) });
    if (!r.ok || !r.body) { r.body?.cancel().catch(() => {}); return false; }
    const reader = r.body.getReader();
    const { value } = await reader.read();
    await reader.cancel().catch(() => {});
    if (!value?.length) return false;
    const head = Buffer.from(value).slice(0, 512).toString('latin1').trimStart();
    return !head.startsWith('#EXTM3U') && !/^(?:<!doctype|<html|\{\s*"error")/i.test(head);
  } catch (err) {
    console.error('[stream] the first media segment did not load:', err?.message || err);
    return false;
  }
}

/** One playlist for the same video in several qualities. */
export const qualityPlaylist = (qualities, ref) => ['#EXTM3U', ...qualities.flatMap(({ height, url }) => [
  `#EXT-X-STREAM-INF:BANDWIDTH=${height * 3000},RESOLUTION=${Math.round(height * 16 / 9)}x${height}`,
  `/api/proxy/hls?${new URLSearchParams({ url, ref })}`,
]), ''].join('\n');

/** A video file that answers with something other than an error page. */
async function filePlays(search) {
  try {
    const r = await call('/api/proxy/video', search, { headers: { range: 'bytes=0-4095', accept: '*/*' } }, { signal: AbortSignal.timeout(9000) });
    const reader = r.body?.getReader();
    const { value } = await reader?.read() || {};
    await reader?.cancel().catch(() => {});
    return r.ok && Buffer.from(value || []).toString('latin1', 4, 8) === 'ftyp';
  } catch (err) {
    console.error('[stream] the video file did not load:', err?.message || err);
    return false;
  }
}

/** Language declared by the selected source server, when the site provides it. */
function declaredLanguage(r) {
  const data = r?.data || {};
  return trackLang({ lang: data.dubGroup, name: data.dubGroup })
    || trackLang({ name: data.server })
    || (Array.isArray(data.audioTracks) && data.audioTracks.length === 1 ? trackLang(data.audioTracks[0]) : '');
}

/** The language the stream has to be in for the type that was asked for. */
function languageCheck(r, type, master, want = AUDIO_LANG[type]) {
  const mode = r?.data?.playbackMode;
  if (!want || r.status !== 200 || !['hls', 'mp4', 'iframe'].includes(mode)) return null;
  // English/sub sources historically carry one undocumented mixed track, so
  // their existing behavior stays intact. An explicit non-English dub must be
  // verified; otherwise an English source could silently win the request.
  const strict = type === 'dub' && want !== 'en';
  if (!strict && (mode === 'mp4' || mode === 'iframe')) return null;
  if (mode !== 'hls' || !r.data?.hlsProxyUrl) {
    const declared = declaredLanguage(r);
    return {
      ok: declared === want, want, tracks: [], unverified: !declared,
    };
  }
  if (!master) {
    const declared = strict ? declaredLanguage(r) : '';
    return strict ? { ok: declared === want, want, tracks: [], unverified: !declared } : null;
  }
  const chosen = chooseAudio(master, want, { strict });
  // DesiDub's direct playlists often have one muxed track and no EXT-X-MEDIA
  // tags. Its selected server can still explicitly name that track's language.
  if (strict && !chosen.tracks.length) {
    const declared = declaredLanguage(r);
    if (declared === want) return { ok: true, master, lang: null, tracks: [], want, verified: true };
    return { ...chosen, ok: false, want, unverified: !declared };
  }
  return { ...chosen, want };
}

function languageFailure(want, unverified = false) {
  const language = audioLanguageName(want);
  const error = unverified ? `This stream's ${language} audio could not be verified.` : `This stream has no ${language} audio.`;
  return { status: 404, body: JSON.stringify({ error }), data: { error }, langMismatch: true };
}


/* ---------- which part of a show is this? ----------
 *
 * A show split into cours is several AniList entries, and the streaming
 * server picks the site entry by scoring titles — "Cour 2" on AniList is
 * "Part 2" on the site, so the second cour can land on the first cour's
 * entry and play it again. Koma works out which entry really holds the part
 * that was asked for, and refuses to play anything it cannot confirm.
 */
async function mediaOf(id) {
  // A busy AniList is asked three times with a pause in between, and a viewer
  // cannot wait for that. The answer still lands in the cache for the next try.
  const d = await firstAnswer(showData(Number(id)), 8000, null);
  return d?.Media || null;
}

/** What Koma already knows about a show, sent along so the streaming server does not ask AniList too. */
function known(media) {
  const { english, romaji } = media?.title || {};
  if (!english && !romaji) return {};
  return { title: english || romaji, ...(english && romaji && english !== romaji ? { altTitle: romaji } : {}), ...(media.idMal ? { knownMal: media.idMal } : {}) };
}

/** A failure that passes by itself. The player waits a moment and tries again. */
export function tryAgainSoon(error) {
  return { status: 429, retryAfter: 5, body: JSON.stringify({ error }), data: { error } };
}

const SEASON_FORMATS = ['TV', 'TV_SHORT', 'ONA'];

/** How many episodes of this season come before this part. */
async function franchiseOffset(media) {
  let total = 0, m = media;
  for (let hop = 0; hop < 8; hop++) {
    const edge = (m.relations?.edges || []).find(e =>
      e.relationType === 'PREQUEL' && e.node?.type === 'ANIME' && SEASON_FORMATS.includes(e.node.format));
    if (!edge) break;
    const prev = await gql(`query($id:Int){Media(id:$id,type:ANIME){id format episodes
      relations{edges{relationType node{id type format episodes title{romaji english}}}}}}`, { id: edge.node.id }, 3600)
      .then(d => d?.Media).catch(() => null);
    if (!prev) break;
    total += prev.episodes || 0;
    m = prev;
  }
  return total;
}

/**
 * Anikoto's own entry for this part: the entry and the episodes it holds.
 *
 * The title says which entry looks right; the site says which one is right.
 * Anikoto stamps every episode with the MAL id of the part it belongs to, so
 * when the names do not line up ("Rocky Joe 2" for "Tomorrow's Joe 2") the
 * stamp still proves which entry holds our part.
 */
async function ourPart(media, want, count, candidates) {
  // Search every title variant: a special or movie is sometimes listed under
  // the romaji name while the English name finds only the series. The
  // per-variant batches are kept so the MAL scan still checks a full window
  // of each variant's results.
  const searchTitles = [...new Set([media.title.english, media.title.romaji, media.title.native].filter(Boolean))];
  const batches = candidates
    ? [candidates]
    : await Promise.all(searchTitles.map(title => anikotoCandidates(title).catch(() => [])));
  const seen = new Map();
  for (const batch of batches) for (const c of batch) if (!seen.has(c.slug)) seen.set(c.slug, c);
  const list = [...seen.values()];

  const pick = pickPart(list, want, count);
  if (pick?.animeId) {
    const episodes = await anikotoEpisodes(pick.animeId, pick.slug).catch(() => []);
    if (episodes.length) {
      const mals = episodes.filter(e => e.mal).map(e => e.mal);
      if (!mals.length || !media.idMal || mals.includes(media.idMal)) {
        return { slug: pick.slug, episodes, proven: !!(media.idMal && mals.includes(media.idMal)) };
      }
    }
  }

  // The title says nothing useful. Ask the site which entry holds our part.
  let hit = null;
  for (const batch of batches) {
    hit = await findProven(batch, media.idMal).catch(() => null);
    if (hit) break;
  }
  return hit ? { slug: hit.slug, episodes: hit.episodes, proven: true } : null;
}

/**
 * Our part's episode titles, as the episode database has them.
 *
 * The sites copy their titles from there, so this is the common ground for
 * telling which episode of a merged season is ours.
 */
async function malEpisodes(malId) {
  if (!malId) return [];
  const r = await upstreamJson(`/mal/anime/${malId}/episodes`, '', null, 60000).catch(() => null);
  const rows = r?.data?.data || [];
  return rows.map(e => ({ num: Number(e.malId) || 0, title: e.title || '' })).filter(e => e.num > 0);
}

/**
 * Our part's episode titles, in our numbering.
 *
 * The sites copy their titles from the episode database, so it is the common
 * ground for telling which episode of a merged season is ours. Where the
 * site's own list says nothing ("Episode 12"), the database's title is used
 * instead — a title that says nothing cannot be matched against anything.
 */
async function ourTitles(media, siteEpisodes) {
  const titles = new Map();
  for (const e of siteEpisodes || []) if (e?.num) titles.set(Number(e.num), e);
  const named = titles.size && [...titles.values()].every(e => !generic(e.title));
  if (!named) {
    const mal = await malEpisodes(media.idMal).catch(() => []);
    for (const e of mal) {
      const cur = titles.get(Number(e.num));
      if (!cur) titles.set(Number(e.num), e);
      else if (generic(cur.title) && !generic(e.title)) titles.set(Number(e.num), { ...cur, title: e.title });
    }
  }
  return [...titles.values()].sort((a, b) => a.num - b.num);
}

/**
 * Animeheaven's entry for this part — one entry per part, and the streaming
 * server takes its id.
 *
 * Two things have to agree before an entry is ours: its name and its number
 * of episodes. The name alone points at the wrong show ("My Hero Academia:
 * Vigilantes" is not "My Hero Academia Season 3"), and the count alone points
 * at the wrong season ("One Punch Man" and "One Punch Man 2" both hold
 * twelve).
 */
async function heavenPart(media, want, count) {
  // Search every title variant, the same as Anikoto, and merge by id.
  const searchTitles = [...new Set([media.title.english, media.title.romaji, media.title.native].filter(Boolean))];
  const batches = await Promise.all(searchTitles.map(title => heavenSearch(searchTitle(title)).catch(() => [])));
  const named = namedLikePart(want, batches.flat());
  if (!named.length) return null;

  const checked = await Promise.all(named.map(async c => {
    const eps = await upstreamJson('/episodes', `?anilistId=${media.id}&source=animeheaven&heavenId=${c.id}`, null, 60000).catch(() => null);
    return { ...c, count: eps?.data?.count || 0, episodes: eps?.data?.episodes || [] };
  }));

  // The part holds as many episodes as the episode list says.
  return (count ? checked.find(c => c.count === count) : checked[0]) || null;
}

/** The entries that name our part. One entry comes back under its English and
 *  its Japanese name, so the names are compared before duplicates are dropped. */
export function namedLikePart(want, rows) {
  return [...new Map(rows.filter(c => samePart(want, parseTitle(c.title))).map(c => [c.id, c])).values()];
}

/** Formats that AniList gives one episode of their own (a film, a special). */
const ONE_EPISODE_FORMATS = new Set(['MOVIE', 'SPECIAL', 'OVA', 'ONA']);
export const oneEpisodeFormat = format => ONE_EPISODE_FORMATS.has(format);

/** Does a proven Anikoto entry hold the whole AniList part from episode 1? */
export function entryHoldsPart(media, entry) {
  if (!entry?.proven) return false;
  const episodes = entry.episodes || [];
  const count = Number(media?.episodes) || 0;
  // No declared length: a one-off title is only proven by a single-episode
  // entry; a whole season keeps the previous proof-based acceptance.
  if (!count) return !oneEpisodeFormat(media?.format) || episodes.length === 1;
  if (episodes.length === count) return true;
  // AniList can split specials/movies/OVAs into one-episode entries while
  // Anikoto keeps them together. The first episode's own MAL stamp proves
  // where ours starts; a match later in a merged entry would need an offset.
  return count === 1 && oneEpisodeFormat(media?.format) && episodes.length > count
    && Number(episodes[0]?.mal) === Number(media?.idMal);
}

/** Where a MAL-less numbered special starts after its proven Special 1 prequel. */
export function continuedSpecialOffset(media, prequel, entry) {
  const title = media?.title?.english || media?.title?.romaji || media?.title?.native || '';
  const ordinal = Number(title.match(/\bspecial\s+(\d+)\b/i)?.[1] || 0);
  if (media?.idMal || media?.format !== 'SPECIAL' || Number(media?.episodes) !== 1 || ordinal < 2) return -1;
  if (prequel?.format !== 'SPECIAL' || Number(prequel?.episodes) !== 1 || !prequel?.idMal) return -1;
  // Exactly one source episode per AniList special is required. Without that,
  // the next episode could belong to the main season rather than this special.
  if (!entry?.proven || entry.episodes?.length !== ordinal) return -1;
  if (Number(entry.episodes[0]?.mal) !== Number(prequel.idMal)) return -1;
  return ordinal - 1;
}

/**
 * Where a later part of a season starts inside the previous part's entry, or -1.
 *
 * Anikoto can hold a split season in one entry, with every episode stamped as
 * the first part. The entry is only used when both titles name the same season
 * and it is exactly as long as the two parts together.
 */
export function continuedSeasonOffset(media, prequel, episodes) {
  const mine = parseTitle(media?.title?.english || media?.title?.romaji);
  const before = parseTitle(prequel?.title?.english || prequel?.title?.romaji);
  const count = Number(media?.episodes) || 0;
  const start = Number(prequel?.episodes) || 0;
  if (!count || !start || !prequel.idMal || mine.part !== 2 || (before.part ?? 1) !== 1) return -1;
  if (!samePart({ ...mine, part: null }, { ...before, part: null })) return -1;
  if (episodes?.length !== start + count) return -1;
  return episodes.every((e, i) => Number(e.num) === i + 1 && Number(e.mal) === Number(prequel.idMal)) ? start : -1;
}

/** The previous part's entry when it holds our part too. `own` is the entry already read. */
async function continuedSeasonPart(media, own) {
  if (parseTitle(media.title.english || media.title.romaji).part !== 2) return null;
  const prequel = (media.relations?.edges || []).find(e =>
    e.relationType === 'PREQUEL' && e.node?.type === 'ANIME' && e.node.format === media.format)?.node;
  if (!prequel?.idMal) return null;
  let entry = own;
  if (continuedSeasonOffset(media, prequel, entry?.episodes) < 0) {
    entry = await ourPart(prequel, parseTitle(prequel.title?.english || prequel.title?.romaji), prequel.episodes);
  }
  const offset = continuedSeasonOffset(media, prequel, entry?.episodes);
  if (offset < 0) return null;
  return { slug: entry.slug, offset, episodes: entry.episodes.slice(offset).map((e, i) => ({ num: i + 1, title: e.title, dub: e.dub })) };
}

/**
 * Where a second entry goes on when the first one stops too early, or -1.
 *
 * AniList can count one season where Anikoto keeps two entries (Tower of God
 * season 2: 13 and 13). The second one is only used when it holds exactly the
 * missing episodes and their titles line up with AniList's.
 */
export function restOffset(media, have, rest) {
  const total = Number(media?.episodes) || 0;
  if (!have?.length || !rest?.length || have.length + rest.length !== total) return -1;
  if (!have.every((e, i) => Number(e.num) === i + 1)) return -1;
  const named = new Map();
  for (const e of media.streamingEpisodes || []) {
    const [, n, title] = e.title.match(/^Episode\s+(\d+)\s*[-:–]\s*(.+)/i) || [];
    if (n && !named.has(Number(n))) named.set(Number(n), title);
  }
  if (named.size !== total) return -1;
  const mine = [...named].sort((a, b) => a[0] - b[0]).map(([, title], i) => ({ num: i + 1, title }));
  return matchOffset(rest, mine) === have.length ? have.length : -1;
}

/** The entry that holds the episodes after `have`. ponytail: one more entry, not a chain of them. */
async function restOfPart(media, have) {
  const missing = (Number(media.episodes) || 0) - (have?.length || 0);
  if (media.status !== 'FINISHED' || !have?.length || missing < 3) return null;
  const found = await anikotoCandidates(media.title.english || media.title.romaji);
  for (const c of found.filter(c => c.count === missing).slice(0, 4)) {
    const episodes = await anikotoEpisodes(c.animeId, c.slug).catch(() => []);
    if (restOffset(media, have, episodes) > 0) return { slug: c.slug, episodes };
  }
  return null;
}

/** Resolve a numbered special whose absent MAL id would otherwise trust any upstream title match. */
async function continuedSpecialPart(media) {
  const title = media.title.english || media.title.romaji || media.title.native || '';
  const ordinal = Number(title.match(/\bspecial\s+(\d+)\b/i)?.[1] || 0);
  if (media.idMal || media.format !== 'SPECIAL' || Number(media.episodes) !== 1 || ordinal < 2) return null;
  const prequel = (media.relations?.edges || []).find(e =>
    e.relationType === 'PREQUEL' && e.node?.type === 'ANIME' && e.node.format === 'SPECIAL')?.node;
  if (!prequel?.idMal || Number(prequel.episodes) !== 1) return null;
  const prequelTitle = prequel.title?.english || prequel.title?.romaji || '';
  const entry = await ourPart(prequel, parseTitle(prequelTitle), prequel.episodes);
  const offset = continuedSpecialOffset(media, prequel, entry);
  if (offset < 0) return null;
  return { slug: entry.slug, offset, episodes: [{ num: 1, title }] };
}

const plans = new Map(); // anilistId -> { at, plan }
const pendingPlans = new Map();
const PLAN_TTL = 30 * 60e3;

/* ---------- can this machine reach the sources at all? ---------- *
 *
 * The source sites are other people's servers. On a network that filters or
 * blocks them, every episode comes back as "not found" with no reason at all,
 * and the app looks broken rather than blocked. So when a watch fails, the
 * sites are asked directly - from this machine - and the answer can name the
 * one that is out of reach.
 *
 * A good answer is remembered for a minute. A bad one only for a few seconds:
 * the site may be back by the next attempt, and must not be reported as gone.
 */
const SOURCE_SITES = process.env.KOMA_SOURCE_SITES
  // A different set of sources can be named, for a mirror or for a test.
  ? process.env.KOMA_SOURCE_SITES.split(',').filter(Boolean).map(s => {
    const [group, name, host] = s.split('|');
    return { group: group || 'catalogue', name: name || host, host: host || name };
  })
  : [
    { group: 'catalogue', name: 'Anikoto', host: 'anikoto.me' },
    { group: 'catalogue', name: 'AnimeHeaven', host: 'animeheaven.me' },
    { group: 'playback', name: 'Megaplay', host: 'megaplay.buzz' },
    { group: 'playback', name: 'Vidwish', host: 'vidwish.live' },
    { group: 'playback', name: 'Vidtube', host: 'vidtube.site' },
  ];
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

let sourceHealth = { at: 0, sites: [] };
async function checkSources() {
  if (Date.now() - sourceHealth.at < (sourceHealth.sites.every(s => s.ok) ? 60e3 : 4e3)) return sourceHealth.sites;
  const sites = await Promise.all(SOURCE_SITES.map(async s => {
    try {
      const r = await fetch(`https://${addressOf(s.host)}/`, {
        method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(6000),
        headers: { 'user-agent': UA, accept: 'text/html,*/*' },
      });
      r.body?.cancel().catch(() => {});
      // The sites that only answer the exact request they are given still
      // count as reachable as soon as they answer at all.
      return { ...s, ok: r.status > 0 && r.status < 400, status: r.status };
    } catch (err) {
      return { ...s, ok: false, error: err.cause?.code || err.name || 'no answer' };
    }
  }));
  sourceHealth = { at: Date.now(), sites };
  return sites;
}

/** What is out of reach, in a sentence that can be shown to the viewer. */
async function sourceProblem(sites = null) {
  const list = sites || await checkSources().catch(() => []);
  const catalogue = list.filter(s => s.group === 'catalogue' && !s.ok);
  const playback = list.filter(s => s.group === 'playback' && !s.ok);
  const parts = [];
  if (catalogue.length) parts.push(`the source sites ${catalogue.map(s => s.name).join(' and ')} could not be reached (${catalogue.map(s => s.error || `answered ${s.status}`).join(', ')})`);
  if (playback.length) parts.push(`the video hosts ${playback.map(s => s.name).join(' and ')} could not be reached (${playback.map(s => s.error || `answered ${s.status}`).join(', ')})`);
  // A plain page where a secure one belongs: something in between answers for the site.
  const text = parts.join('; ').replaceAll('TimeoutError', 'timed out').replaceAll('ERR_SSL_WRONG_VERSION_NUMBER', 'this network, a VPN or an antivirus seems to block it');
  return text && ` ${text[0].toUpperCase()}${text.slice(1)}.`;
}

/**
 * The plan for one show: which entries really hold the part that was asked
 * for, and how their episodes are numbered.
 *
 * More than one option when the part is not where the streaming server looked:
 * Anikoto and AnimeHeaven can split a show into different entries. Which of
 * them has subs or English dubs is the streaming server's business — the watch
 * tries them in turn.
 */
async function buildPlan(anilistId) {
  const media = await mediaOf(anilistId).catch(() => null);
  // The catalog could not be reached, so nothing about the part can be checked.
  // This plan is weak: it is never kept, so the next attempt tries again.
  if (!media) return { ok: true, weak: true, blind: true, options: [{ source: 'anikoto', offset: 0 }], episodes: [] };
  const title = media.title.english || media.title.romaji || media.title.native || '';
  const want = parseTitle(title);
  const count = media.episodes || 0;
  const oneOff = oneEpisodeFormat(media.format);

  // With no MAL id, AniVault's title-only answer is not proof: Special 2 can
  // otherwise be sent to episode 1 of the original series. A proven Special 1
  // prequel in an exactly-sized merged entry supplies the missing offset.
  const continuedSequel = !media.idMal && media.format === 'SPECIAL' && count === 1
    && Number(title.match(/\bspecial\s+(\d+)\b/i)?.[1] || 0) > 1;
  // A MAL-less movie/special/OVA with a single logical episode is only
  // trusted when the site entry actually holds one episode: a title-only
  // match otherwise points at the parent TV series.
  const titleOnly = !media.idMal && oneOff && count <= 1;
  const show = known(media);
  const continued = await continuedSpecialPart(media);
  if (continued) return {
    ok: true,
    show,
    options: [{ source: 'anikoto', anikotoId: continued.slug, siteId: continued.slug, offset: continued.offset }],
    episodes: continued.episodes,
    fixed: true,
  };

  const anik = await upstreamJson('/episodes', `?${new URLSearchParams({ anilistId, source: 'anikoto', ...show })}`, null, 60000).catch(() => null);
  const entry = anik?.data;
  // Anikoto asked for a break. Leave it alone here too, and do not keep a plan
  // that was made without it.
  const resting = anik?.status === 429;
  const down = !anik || anik.status >= 500;
  if (resting) restSite('anikoto.me', anik.retryAfter);
  // The episodes AniVault already fetched carry their source number and MAL
  // stamp in their id ("slug::num::ids::mal::timestamp"), so the entry can be
  // checked without fetching the Anikoto page a second time. Only when the
  // listing is empty/unreadable is the page read directly.
  const entryEpisodes = (entry?.episodes || []).map(episode => ({
    ...episode,
    num: Number(episode.num),
    mal: Number(String(episode.id || '').split('::')[3]) || 0,
  }));
  const own = entry?.siteId
    ? entryEpisodes.length
      ? { slug: entry.siteId, episodes: entryEpisodes, mals: [...new Set(entryEpisodes.map(e => e.mal).filter(Boolean))] }
      : await anikotoEntry(entry.siteId).catch(() => null)
    : null;

  // The entry is this part — or the site would not say — so play it as it is.
  // A MAL-less numbered sequel has no such proof and must never fall back to
  // AniVault's title-only guess when its continued-special lookup fails.
  const ownMals = own?.mals || (own?.mal ? [own.mal] : []);
  const ownMatches = !own || !ownMals.length || !media.idMal || ownMals.includes(media.idMal);
  const titleOnlyProof = !titleOnly || own?.episodes?.length === 1;
  if (!continuedSequel && entry?.siteId && ownMatches && titleOnlyProof) {
    // The site could not be read to check the entry, or came back empty. That
    // is a weak answer: it is not kept, so the next attempt reads the site
    // again instead of living with it for half an hour.
    const weak = !own || !entry.episodes?.length;
    // The site's own list often says nothing but "Episode 12" — the episode
    // database names them, and a grid of numbers is not a list of episodes.
    // The episode grid wants titles, but playback already has a verified mapping.
    let episodes = entry.episodes || [];
    let offset = 0;
    const merged = oneOff && Number(media.episodes || 0) <= 1 && media.idMal && (own?.episodes?.length || 0) > 1;
    if (merged) {
      // A one-episode special or movie can sit inside a merged entry with the
      // main season. Its own MAL stamp says which source episode it is, and
      // playback asks for that number; episode 1 of the entry would be wrong.
      const target = own.episodes.find(e => Number(e.mal) === Number(media.idMal));
      if (!target || !Number.isFinite(Number(target.num))) {
        // The entry holds a different part after all; fall through to the
        // site-part search rather than playing episode 1 of the wrong part.
        episodes = null;
      } else {
        offset = Math.max(0, Number(target.num) - 1);
        const source = episodes.find(e => Number(e.num) === Number(target.num));
        episodes = [{ num: 1, title: source?.title || target.title || '', dub: source?.dub }];
      }
    }
    if (episodes) {
      const options = [{ source: 'anikoto', siteId: entry.siteId, offset }];
      const rest = merged ? null : await restOfPart(media, own?.episodes).catch(() => null);
      if (rest) {
        const start = own.episodes.length;
        options[0].count = start;
        options.push({ source: 'anikoto', anikotoId: rest.slug, siteId: rest.slug, offset: -start, count: rest.episodes.length });
        episodes = [...episodes, ...rest.episodes.map(e => ({ ...e, num: Number(e.num) + start }))];
      }
      const titles = merged ? Promise.resolve(episodes) : ourTitles(media, episodes).catch(() => episodes);
      return { ok: true, weak, show, options, episodes, titles };
    }
  }

  // The entry belongs to another part - or the streaming server has no entry
  // for this show at all. Find the ones that hold ours.
  // The other source is asked at the same time: when Anikoto hangs, this is the answer.
  const heavenJob = heavenPart(media, want, count).catch(() => null);
  // It was just asked: more searches there would only be more waiting.
  const later = down ? null : await continuedSeasonPart(media, own);
  const mine = later || (down ? null : await ourPart(media, want, count));
  // Our part's episode titles, from whoever names them the same way the sites
  // do - the site's own entry first, then the episode list the database has.
  // The naming lookup runs in the background so it never holds up playback.
  const titles = ourTitles(media, mine?.episodes || []).catch(() => mine?.episodes || []);
  const siteTitles = mine?.episodes || [];
  const options = [];

  // The entry that proves it holds our part, played by name. The streaming
  // server picks its entry by comparing titles, which is how a second cour
  // ended up on the first one's entry; this is the entry the site itself
  // stamps as ours, and it is handed over instead of guessed at.
  //
  // The entry has to hold the whole part: one that holds only some of its
  // episodes is not this part, and playing it would leave the rest missing.
  // A merged entry is also valid for a one-episode special when its first
  // episode carries this special's MAL id (see entryHoldsPart).
  if (later) {
    options.push({ source: 'anikoto', anikotoId: later.slug, siteId: later.slug, offset: later.offset });
  } else if (entryHoldsPart(media, mine)) {
    options.push({ source: 'anikoto', anikotoId: mine.slug, siteId: mine.slug, offset: 0 });
  }

  // The entry the streaming server found may still hold the whole season -
  // then our part starts further in.
  if (!later && siteTitles.length && entry?.episodes?.length) {
    const offset = matchOffset(siteTitles, entry.episodes);
    if (offset >= 0) options.push({ source: 'anikoto', siteId: entry?.siteId, offset });
  }

  const heaven = await heavenJob;
  if (heaven) options.push({ source: 'animeheaven', heavenId: heaven.id, siteId: heaven.id, offset: 0 });

  if (!options.length && resting) return { ok: false, error: entry?.error, busy: anik };
  if (!options.length) {
    // The sites have this part — we know which entry — but the streaming
    // server is serving another part of the show and cannot be pointed at
    // ours. Say that, instead of pretending the part is not there.
    // And if the sites could not be reached at all, say that too: a network
    // that blocks them looks exactly like a show that is not there.
    const blocked = await sourceProblem();
    // Only a site that answered can say the show is not there.
    if (!mine && (down || blocked)) {
      const busy = tryAgainSoon('The streaming sources did not answer.' + blocked);
      return { ok: false, error: busy.data.error, busy };
    }
    return {
      ok: false,
      error: (mine
        ? 'This part of the show is on the sites, but the streaming server is serving another part of it.'
        : 'This part of the show could not be found on the streaming sources.') + blocked,
    };
  }
  return { ok: true, weak: resting || down, show, options, titles, fixed: true };
}

async function planFor(anilistId) {
  const hit = plans.get(anilistId);
  if (hit && Date.now() - hit.at < PLAN_TTL) return hit.plan;
  if (pendingPlans.has(anilistId)) return pendingPlans.get(anilistId);
  const job = buildPlan(anilistId).then(plan => {
    if (plan.ok && !plan.weak) {
      if (plans.size >= 128) plans.delete(plans.keys().next().value);
      plans.set(anilistId, { at: Date.now(), plan });
    }
    return plan;
  }).catch(err => ({ ok: false, error: err?.message || 'The streaming sources could not be checked.' }))
    .finally(() => pendingPlans.delete(anilistId));
  pendingPlans.set(anilistId, job);
  return job;
}

/** The episode list of this part, with the titles and pictures that belong to it. */
async function partEpisodes(anilistId, plan) {
  const media = await mediaOf(anilistId).catch(() => null);
  const count = media?.episodes || 0;
  const offset = media && (media.streamingEpisodes?.length || 0) > count ? await franchiseOffset(media).catch(() => 0) : 0;
  const listed = new Map();
  for (const e of media?.streamingEpisodes || []) {
    const n = Number(e.title.match(/Episode\s+(\d+)/i)?.[1]);
    // AniList sometimes folds a special into the TV's list as a duplicate
    // "Episode 1"; the first (the real episode) wins.
    if (Number.isFinite(n) && !listed.has(n)) listed.set(n, e);
  }
  const strip = t => String(t || '').replace(/^Episode\s+\d+\s*[-:–]\s*/i, '');
  // A title that says nothing ("Episode 12") does not count as a title.
  const said = t => { const v = strip(t || ''); return v && !generic(v) ? v : ''; };
  const source = new Map(((await plan.titles) || plan.episodes || []).map(e => [Number(e.num), e]));
  const total = count || (oneEpisodeFormat(media?.format) ? 1 : source.size);
  const out = [];
  for (let n = 1; n <= total; n++) {
    const s = source.get(n);
    const l = listed.get(n + offset);
    out.push({
      num: n,
      title: said(s?.title) || said(l?.title) || strip(s?.title || '') || `Episode ${n}`,
      thumb: l?.thumbnail || s?.thumbnail || '',
      ...(s?.dub === undefined ? {} : { dub: s.dub }), // the site's own word, where it gives one
    });
  }
  return { episodes: out, offset };
}


async function resolveWatch(search, req, finished = () => false) {
  const q = new URLSearchParams(search);
  const type = q.get('type') || 'sub';
  const want = type === 'dub' ? normalizeDubLang(q.get('dubLang')) : AUDIO_LANG.sub;
  // Everything below happens inside this budget. A source that hangs must not
  // push the answer past the browser's patience - and the viewer has to be
  // told what stopped it.
  //
  // The browser says how long it is still waiting (x-koma-deadline), so the
  // server finishes a little before the browser gives up. Its answer - with
  // the reason in it - still reaches the screen.
  const askedMs = Number(req?.headers?.['x-koma-deadline']);
  const room = Number.isFinite(askedMs) && askedMs > 0 ? askedMs : WATCH_BUDGET;
  const deadline = Date.now() + Math.max(5000, Math.min(WATCH_BUDGET, room - 8000));
  const options = [];
  let blind = false;
  const anilistId = q.get('anilistId');
  if (anilistId) {
    // The plan says which entries really hold this part of the show, and how
    // their episodes are numbered. Without it a second cour can play the first.
    // It is built by asking the sites, so on a network that filters them it
    // can take minutes - and the viewer cannot wait that long.
    const plan = await firstAnswer(planFor(anilistId), deadline - Date.now(), null);
    if (!plan) return timedOut('The streaming sources took too long to answer from this network.');
    if (plan.busy) return plan.busy;
    if (!plan.ok) return { status: 404, body: JSON.stringify({ error: plan.error }) };
    blind = plan.blind;
    for (const [name, value] of Object.entries(plan.show || {})) q.set(name, value);
    // A season kept in two entries: only the one that holds this episode is asked.
    const holds = o => !o.count || (Number(q.get('ep')) + o.offset >= 1 && Number(q.get('ep')) + o.offset <= o.count);
    options.push(...(plan.options?.length ? plan.options.filter(holds) : [{ source: q.get('source') || 'anikoto', offset: 0 }]));
  } else {
    options.push({ source: q.get('source') || 'anikoto', offset: 0 });
  }
  // The source the page asked for is tried as well: a site that refuses its
  // playlists should not stop the other site from playing the episode.
  const asked = q.get('source');
  if (asked && !options.some(o => o.source === asked)) options.push({ source: asked, offset: 0 });
  if (q.get('fallback') === 'animeheaven' && !options.some(o => o.source === 'animeheaven')) {
    options.push({ source: 'animeheaven', offset: 0 });
  }
  q.delete('fallback');
  if (type === 'dub') {
    // DesiDub refuses automated access: never send an old deep link there.
    const open = options.filter(o => o.source !== 'desidub');
    options.splice(0, options.length, ...(open.length ? open : [{ source: 'anikoto', offset: 0 }]));
  }
  let last = null, mismatch = null, ranOut = false;
  for (const opt of options) {
    if (finished()) return null;
    if (Date.now() >= deadline) { ranOut = true; break; }
    const r = await watchOn(opt, q, req, type, deadline, want, finished, type === 'dub' && want !== 'en');
    if (finished()) return null;
    if (r.status === 200) return r;
    if (r.langMismatch) mismatch = mismatch || r;
    // A later sub-only source saying "no dub" must not hide an earlier host
    // failure. One is a temporary playback problem; the other changes audio.
    // And a source that only asked for a break keeps the last word: waiting helps.
    if (last?.status !== 429 && (r.status !== 404 || !last || last.status === 404)) last = r;
    // 404: this source has no such episode. 502: it has one, but the host
    // refuses to serve it — the next source may still play it. 429: it is resting.
    if (![404, 502, 429].includes(r.status)) break;
  }
  // The sources did not answer in time. That is worth saying plainly, and the
  // sites are asked what was wrong with them - a site that cannot be reached
  // from this network is the reason the answer was late.
  if (ranOut) {
    return timedOut('The streaming sources took too long to answer from this network.');
  }

  // Without AniList the show could not even be looked up: that is not a missing episode.
  if (blind && (!last || last.status === 404)) return tryAgainSoon('AniList is busy, so Koma could not look up this show yet.');

  // Only a checked language mismatch with no playback failure can prove that
  // the requested audio is absent. A broken playlist is not a missing dub.
  if (mismatch && (!last || last.status === 404)) return mismatch;

  // The streaming server's own answer is often a bare "Not found" - it cannot
  // know that the source site is out of reach, because that is a question
  // about this network and only this machine can answer it. So the sites are
  // asked from here, and the answer is put into the message the viewer reads.
  const blocked = await sourceProblem();
  const final = last || { status: 404, data: null };
  if (final.status === 404 || final.status === 502) {
    const said = String(final.data?.error || '').trim();
    const bare = !said || /^(not found|notfound|all servers failed|no source could play that episode\.?)$/i.test(said);
    // The reason is added once: a message that already carries it is left alone.
    const reason = blocked && !said.includes(blocked.trim()) ? blocked : '';
    const error = (bare ? 'This part of the show could not be found on the streaming sources.' : reason ? said.replace(/([^.!?])$/, '$1.') : said) + reason;
    const data = { ...(final.data || {}), error };
    return { ...final, body: JSON.stringify(data), data };
  }
  return final;
}

// The sites that are good at one language; Japanese means with English subtitles. Each takes the show, the episode
// and a way to get our part's titles, and answers { url, referer, server } or null.
const DUB_SITES = {
  de: [async (media, ep, titles) => germanDub(media, ep, await titles())],
  en: [(media, ep) => kickAssEpisode(media, ep, 'en-US')],
  es: [spanishDub],
  fr: [frenchDub],
  it: [italianDub],
  ja: [(media, ep) => kickAssEpisode(media, ep, 'ja-JP')],
  ru: [russianDub],
};
/** KickAssAnime has every other dub too, so it is asked along with the language's own site. */
const dubSites = lang => (['en', 'ja'].includes(lang) ? DUB_SITES[lang] : [...(DUB_SITES[lang] || []), (media, ep) => kickAssDub(media, ep, lang)]);
const DUB_SITE_BUDGET = 15e3;
const BACKUP_AFTER = 6e3; // a source that hangs is not waited for any longer than this

/** Our part's episode titles, also when the usual sources are out of reach: the episode database has them too. */
async function dubTitles(media, anilistId) {
  const plan = await firstAnswer(planFor(anilistId), 5000, null);
  const titles = (await plan?.titles) || plan?.episodes;
  return titles?.length ? titles : ourTitles(media, []);
}

/** The episode from one language's site, once it is known to play - in `want` when its playlist has that too. */
async function dubSiteStream(q, ask, site, want) {
  const anilistId = q.get('anilistId'), ep = Number(q.get('ep'));
  if (q.has('server') || !anilistId || !Number.isInteger(ep) || ep < 1) return null;
  const media = await mediaOf(anilistId);
  if (!media) return null;
  const found = await ask(media, ep, () => dubTitles(media, anilistId));
  if (!found) return null;
  const dub = site !== 'ja';
  const data = {
    anilistId: Number(anilistId), episode: ep, type: dub ? 'dub' : 'sub', ...(dub && { dubLang: site, dubLangs: [site] }),
    source: 'language-site', server: found.server, availableServers: [], playbackMode: 'hls',
    subtitles: (found.subtitles || []).map(s => ({ ...s, url: `/api/proxy/subtitle?${new URLSearchParams({ url: s.url, ref: found.referer })}` })),
    hlsProxyUrl: `/api/proxy/hls?${new URLSearchParams({ url: found.url, ref: found.referer })}`,
  };
  const r = { status: 200, data };
  if (found.mp4) {
    const search = `?${new URLSearchParams({ url: found.url, ref: found.referer })}`;
    Object.assign(data, { playbackMode: 'mp4', hlsProxyUrl: null, mp4ProxyUrl: `/api/proxy/video${search}` });
    return await filePlays(search) ? r : null;
  }
  if (found.qualities) {
    // This site has a playlist per quality and some slow servers. In one playlist the player
    // can go around a slow piece. Its address is the best quality's, for when this copy is gone.
    data.hlsProxyUrl = data.hlsProxyUrl.replace('&ref=', `${encodeURIComponent('#all')}&ref=`);
    keepMaster(playlistQuery(r), qualityPlaylist(found.qualities, found.referer));
  }
  const text = await readPlaylist(r, 8500);
  if (!text || !await mediaPlays(text, playlistQuery(r), 9000)) return null;
  // Several languages in one playlist: the player has to be told which one plays.
  const tracks = audioTracks(text);
  const unnamed = tracks.length === 1 && !trackLang(tracks[0]);
  if (unnamed || !tracks.length && found.ownVideo) {
    if (!await found.ownVideo?.()) return null;
  } else if (tracks.length) {
    const lang = [want, site].find(l => chooseAudio(text, l, { strict: true }).ok);
    if (!lang) return null;
    if (dub) Object.assign(data, { dubLang: lang, dubLangs: dubLangs(text) });
    data.hlsProxyUrl += `&lang=${lang}`;
  }
  return r;
}

/** The first site of a language that has an episode which plays, or null. */
const dubSite = (q, site, want = site) => firstAnswer(Promise.any(dubSites(site).map(async ask => {
  const r = await dubSiteStream(q, ask, site, want).catch(err => {
    console.error(`[stream] a ${site} dub site:`, err?.message || err);
  });
  return r || Promise.reject(new Error('Nothing to play'));
})).catch(() => null), DUB_SITE_BUDGET, null);

/** The usual sources, and the backup site once they fail or hang. The first one that plays wins. */
async function watchOrBackup(search, req, finished, q, want) {
  const usual = resolveWatch(search, req, finished);
  const early = await firstAnswer(usual.catch(() => null), BACKUP_AFTER, null);
  if (early?.status === 200 || finished?.()) return early;
  const plays = work => work.then(r => (r?.status === 200 ? r : Promise.reject(new Error('Nothing to play'))));
  const backup = dubSite(q, want === 'ja' ? 'ja' : 'en', want).then(r => r && { ...r, body: JSON.stringify(r.data) });
  return Promise.any([plays(usual), plays(backup)]).catch(() => usual);
}

/** The usual sources first; the language's own site when they do not have that dub. */
async function resolveDub(search, req, finished) {
  const q = new URLSearchParams(search);
  const want = q.get('type') === 'dub' ? normalizeDubLang(q.get('dubLang')) : 'ja';
  if (['ja', 'en'].includes(want)) return watchOrBackup(search, req, finished, q, want);
  // Asked at the same time, so a viewer does not wait for one after the other.
  const site = dubSite(q, want);
  const r = await watchOrBackup(search, req, finished, q, want);
  if (!r || r.data?.dubLang === want) return r;
  const other = await site;
  if (!other) return r;
  if (r.status === 200) other.data.dubLangs = [...new Set([want, r.data?.dubLang || 'en', ...(r.data?.dubLangs || [])])];
  return { ...other, body: JSON.stringify(other.data) };
}

/** The answer when something did not answer in time - and what was wrong with it. */
async function timedOut(sentence) {
  const error = sentence + await sourceProblem();
  return { status: 504, body: JSON.stringify({ error }), data: { error } };
}

/**
 * The answer has to arrive while the browser is still waiting.
 *
 * The browser says how long it is willing to wait (x-koma-deadline). The work
 * goes on in the background - it fills the caches, and it may still find the
 * stream - but the viewer gets an answer that says what is wrong instead of a
 * spinner that never ends.
 *
 * `late` is the answer for "it took too long". It is a function so that the
 * check of the source sites only runs when it is actually needed.
 */
function firstAnswer(work, ms, late) {
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => resolve(typeof late === 'function' ? late() : late), Math.max(0, ms));
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** The same watch request, pinned to one mirror of the episode. */
function pinnedTo(p, server, fresh = false) {
  const q = new URLSearchParams(String(p));
  q.set('server', server);
  q.set('strict', '1'); // this mirror only — the walk wants to know this one
  if (fresh) q.set('nocache', '1'); // resolve the link from scratch, not from what was kept
  return q;
}

export { checkSources, sourceProblem };

/**
 * One source, one episode — the episode number the way that source counts it.
 *
 * `orEnglish`: a mirror without the wanted dub plays its English one. The mirrors
 * of an episode carry the same tracks, so walking them all first would only make
 * nearly every episode start later.
 */
export async function watchOn(opt, q, req, type, deadline, want = AUDIO_LANG[type] || AUDIO_LANG.sub, finished = () => false, orEnglish = false) {
  // Every call in here is given only the time that is left. A mirror that
  // hangs must not eat the whole budget: the other mirrors and the other
  // sources still have to be tried inside it.
  const until = deadline || (Date.now() + WATCH_BUDGET);
  const left = () => finished() ? 0 : Math.max(0, until - Date.now());
  const p = new URLSearchParams(q);
  const avoidServer = p.get('avoidServer') || '';
  p.delete('avoidServer'); // Koma's recovery hint is not part of AniVault's API.
  p.set('source', opt.source);
  if (opt.heavenId) p.set('heavenId', opt.heavenId); else p.delete('heavenId');
  if (opt.anikotoId) p.set('anikotoId', opt.anikotoId); else p.delete('anikotoId');
  if (opt.desidubId) p.set('desidubId', opt.desidubId); else p.delete('desidubId');
  p.delete('dubLang'); // Koma's preference is not part of AniVault's API.
  const ep = Number(p.get('ep') || 0) + (opt.offset || 0);
  if (Number.isFinite(ep)) p.set('ep', String(ep));
  const key = `${opt.source}:${type}:${want || ''}`;
  const remembered = !p.has('server') && goodServer.get(key);
  if (remembered && remembered !== avoidServer) p.set('server', remembered);
  let r = null, why = '';
  try {
    r = await upstreamJson('/watch', String(p) ? `?${p}` : '', req, Math.min(12000, left() || 1));
  } catch (err) {
    // A refused connection means the server is not there; a timeout means it
    // is there and busy. Those are different problems and get different words.
    why = err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'timeout' : 'down';
  }
  if (!r) {
    if (why === 'down') return { status: 503, body: OFFLINE, data: { error: JSON.parse(OFFLINE).error } };
    if (left() <= 0) return timedOut('The streaming sources took too long to answer from this network.');
    if (remembered) goodServer.delete(key);
    return { status: 502, body: JSON.stringify({ error: 'This source took too long to answer.' }) };
  }
  if (r.status !== 200) {
    if (remembered) goodServer.delete(key);
    return r;
  }

  // Which entry is playing: the one that was proven to hold this part of the
  // show. The streaming server does not say, so it is said here.
  if (r.data && opt.siteId && !r.data.siteId) {
    r.data.siteId = opt.siteId;
    r.body = JSON.stringify(r.data);
  }

  // Direct files retain their historic English/sub behavior. Regional dubs
  // still walk the other mirrors: a later one may be HLS or name its language.
  if ((r.data?.playbackMode === 'mp4' || r.data?.playbackMode === 'iframe') && (type !== 'dub' || want === 'en' || orEnglish) && r.data?.server !== avoidServer) return r;

  // The answer names the playlist the player will load, and a mirror can hand
  // back a link the host then refuses — the playlist answers 502 and the
  // viewer gets a spinner and nothing else. So the playlist is read here, and
  // the other mirrors of the episode are tried until one actually answers.
  const namedMirrors = [...new Set([r.data?.server, ...(r.data?.availableServers || [])].filter(s => typeof s === 'string' && s))];
  // This mirror had the faster CDN path in sustained TV testing. Try it
  // first, but keep the same playlist/media validation as every other one.
  const preferred = remembered && remembered === r.data?.server
    ? namedMirrors : namedMirrors.includes('Vidstream-2')
    ? ['Vidstream-2', ...namedMirrors.filter(s => s !== 'Vidstream-2')]
    : namedMirrors;
  // After a stream breaks mid-episode, give the other mirrors the first chance
  // to resume it. The failed mirror remains last in case it is the only answer.
  const mirrors = avoidServer && preferred.includes(avoidServer)
    ? [...preferred.filter(s => s !== avoidServer), avoidServer]
    : preferred;
  let answer = null, answerLang = null, mismatch = null, playbackFailed = false;
  for (const server of mirrors) {
    if (left() <= 0) break;
    let candidate = server === r.data?.server
      ? r
      : await upstreamJson('/watch', `?${pinnedTo(p, server)}`, req, Math.min(12000, left() || 1)).catch(() => ({ status: 0, body: '', data: null }));
    if (candidate.status !== 200) {
      if (candidate.status !== 404) playbackFailed = true;
      continue;
    }
    const direct = candidate.data?.playbackMode === 'mp4' || candidate.data?.playbackMode === 'iframe';
    if (!direct && !candidate.data?.hlsProxyUrl) { playbackFailed = true; continue; }
    let text = null;
    if (!direct) {
      if (p.has('nocache')) masters.delete(playlistQuery(candidate));
      text = await readPlaylist(candidate, Math.min(8500, left() || 1));
      if (!text) {
        // The host refused the link. It may be the link that was signed with a
        // key the site has since changed, so the mirror is resolved once more
        // from scratch before it is given up on.
        if (left() <= 0) break;
        const again = await upstreamJson('/watch', `?${pinnedTo(p, server, true)}`, req, Math.min(12000, left() || 1)).catch(() => ({ status: 0, body: '', data: null }));
        if (again.status === 200 && again.data?.hlsProxyUrl) {
          candidate = again;
          text = await readPlaylist(again, Math.min(8500, left() || 1));
        }
        if (!text) {
          playbackFailed = true;
          console.error(`[stream] ${server}: the playlist did not load — trying the next mirror`);
          continue;
        }
      }
    }
    // A playable mirror in the wrong language is not a match. Keep walking:
    // another mirror of the same episode may carry the requested track.
    let lang = languageCheck(candidate, type, text, want);
    if (orEnglish && lang && !lang.ok) lang = languageCheck(candidate, type, text, 'en');
    if (lang && !lang.ok) { mismatch = lang; continue; }
    if (!direct && !(await mediaPlays(text, playlistQuery(candidate), Math.min(9000, left() || 1)))) {
      playbackFailed = true;
      console.error(`[stream] ${server}: the first media segment did not load — trying the next mirror`);
      continue;
    }
    answer = candidate;
    answerLang = lang;
    if (type === 'dub') {
      // What plays, and what this episode could play instead.
      Object.assign(answer.data, { dubLang: lang?.want || 'en', dubLangs: dubLangs(text) });
      answer.body = JSON.stringify(answer.data);
    }
    break;
  }
  if (!answer) {
    if (finished()) return null;
    const late = left() <= 0;
    if (!late && !playbackFailed && mismatch) {
      if (remembered) goodServer.delete(key);
      return languageFailure(mismatch.want, mismatch.unverified);
    }
    // The host refused the playlist. When the host itself cannot be reached
    // from this network, that is worth saying: it is not the episode's fault.
    // And when the budget ran out, the mirrors were never all tried - that is
    // the honest reason. Neither means that the requested dub is absent.
    if (remembered) goodServer.delete(key);
    const error = (late
      ? 'The streaming sources took too long to answer from this network.'
      : 'The streaming host refused the playlist for this episode.') + await sourceProblem();
    return { status: late ? 504 : 502, body: JSON.stringify({ error }), data: { error } };
  }
  // Only a playable mirror in the requested language is worth remembering.
  // After a fall back to English that is only sure of the mirror that comes first anyway.
  const sure = !orEnglish || answerLang?.want === want || answer.data?.server === preferred[0];
  if (sure && answer.data?.server && answer.data?.playbackMode !== 'iframe') goodServer.set(key, answer.data.server);
  else goodServer.delete(key);

  // The playlist says which track to play, so the player is told.
  if (answerLang?.ok && !answerLang.verified && answer.data?.hlsProxyUrl) {
    answer.data.hlsProxyUrl += (answer.data.hlsProxyUrl.includes('?') ? '&' : '?') + `lang=${encodeURIComponent(answerLang.want)}`;
    answer.body = JSON.stringify(answer.data);
  }
  return answer;
}

/** The episode list of this part of the show — titles and pictures that belong to it. */
async function partList(search) {
  const q = new URLSearchParams(search || '');
  const anilistId = q.get('anilistId');
  if (!anilistId) return null;
  const plan = await planFor(anilistId);
  if (!plan.ok) return { error: plan.error };
  const { episodes, offset } = await partEpisodes(anilistId, plan);
  return { episodes, offset, count: episodes.length, source: plan.options?.[0]?.source || 'anikoto', fixed: !!plan.fixed };
}

/* ---------- episode thumbnails for the grid ---------- *
 *
 * The sources and AniList only carry pictures for the handful of episodes
 * their own listings name (a Crunchyroll page's latest cour, say), so a long
 * show's grid is numbers instead of pictures. The episode database has a
 * still for every episode, and AniVault reads it per episode — so a page of
 * the grid asks for its own range, and the answers are kept.
 */
const thumbsCache = new Map(); // "anilistId:from:to" -> { at, thumbs }
const THUMBS_TTL = 24 * 60e3;

async function episodeThumbs(search) {
  const q = new URLSearchParams(search || '');
  const anilistId = q.get('anilistId');
  if (!anilistId) return null;
  const from = Math.max(1, Number(q.get('from')) || 1);
  const to = Math.min(3000, Math.max(from, Number(q.get('to')) || from));
  const key = `${anilistId}:${from}:${to}`;
  const hit = thumbsCache.get(key);
  if (hit && Date.now() - hit.at < THUMBS_TTL) return { thumbs: hit.thumbs };
  const media = await mediaOf(anilistId).catch(() => null);
  if (!media?.idMal) return { thumbs: {} };
  const nums = [];
  for (let n = from; n <= to; n++) nums.push(n);
  const thumbs = { ...(hit?.thumbs || {}) };
  await Promise.all(nums.map(async n => {
    if (thumbs[n]) return;
    const r = await upstreamJson('/kitsu/episode-thumb', `?malId=${media.idMal}&ep=${n}`, null, 20000).catch(() => null);
    if (r?.data?.data?.thumbnail) thumbs[n] = r.data.data.thumbnail;
  }));
  thumbsCache.set(key, { at: Date.now(), thumbs });
  return { thumbs };
}

/* ---------- which episodes are filler or a recap ---------- */

const FLAGS_TTL = 6 * 3600e3;
const flagsCache = new Map(); // anilistId -> { at, job }

/** Read every page of the episode database's list. `getPage(n)` answers one page, or nothing when it failed. */
export async function readFlags(getPage) {
  const flags = { filler: [], recap: [], complete: false };
  for (let page = 1; page <= 30; page++) { // 100 episodes a page, and Koma lists 3000 at most
    const data = await getPage(page).catch(() => null);
    if (!Array.isArray(data?.data)) return flags;
    for (const e of data.data) {
      const n = Number(e.malId);
      if (n > 0 && e.filler) flags.filler.push(n);
      if (n > 0 && e.recap) flags.recap.push(n);
    }
    if (!data.pagination?.hasNextPage) break;
  }
  flags.complete = true;
  return flags;
}

function episodeFlags(anilistId) {
  const hit = flagsCache.get(anilistId);
  if (hit && Date.now() - hit.at < FLAGS_TTL) return hit.job;
  const job = mediaOf(anilistId).catch(() => null).then(media => readFlags(async page => (!media ? null
    : !media.idMal ? { data: [] }
      : (await upstreamJson(`/mal/anime/${media.idMal}/episodes`, `?page=${page}`, null, 60000)).data)));
  if (flagsCache.size >= 128) flagsCache.delete(flagsCache.keys().next().value);
  flagsCache.set(anilistId, { at: Date.now(), job });
  // Half a list is still worth showing, but the next visit asks again.
  job.then(flags => { if (!flags.complete) flagsCache.delete(anilistId); });
  return job;
}

// What went wrong with the last few streams, for a problem report.
const failures = [];
export const recentFailures = () => failures.slice();
function noteFailure(q, { status, body }) {
  let error = '';
  try { error = JSON.parse(body).error; } catch { /* not JSON */ }
  const ask = ['anilistId', 'ep', 'type', 'dubLang'].map(k => q.get(k)).filter(Boolean).join(' ');
  failures.push(`${new Date().toISOString().slice(11, 19)} ${ask}: ${status} ${String(error || '').slice(0, 160)}`);
  if (failures.length > 5) failures.shift();
}

export async function proxyJson(req, res, rest, search) {
  if (rest === '/episode-flags') {
    const id = new URLSearchParams(search || '').get('anilistId');
    if (/^\d+$/.test(id || '')) return sendJson(res, 200, JSON.stringify(await episodeFlags(id)));
  }
  // Pictures for a page of the episode grid: asked for lazily, per page.
  if (rest === '/episode-thumbs' && /(^|[?&])anilistId=/.test(search || '')) {
    const t = await episodeThumbs(search).catch(() => null);
    if (t) return sendJson(res, 200, JSON.stringify(t));
  }
  // The episode list of a part of a show comes from Koma, not from the
  // streaming server: only Koma knows which entry holds the part that was
  // asked for, and which titles belong to it.
  if (rest === '/episodes' && /(^|[?&])anilistId=/.test(search || '')) {
    const list = await partList(search).catch(() => null);
    if (list) {
      if (list.error) return sendJson(res, 404, JSON.stringify({ error: list.error }));
      return sendJson(res, 200, JSON.stringify(list));
    }
  }
  const cacheable = rest.startsWith('/watch') && req.method === 'GET';
  // ?fresh=1 (the player asking for a new link after a stream broke) skips the cache and is not forwarded.
  const q = new URLSearchParams(search || '');
  const fresh = q.get('fresh') === '1';
  q.delete('fresh');
  // An episode saved on this device plays from its file, unless that file just failed to play.
  const online = fresh || q.has('avoidServer') || q.get('saved') === '0';
  q.delete('saved');
  if (q.get('type') === 'dub') q.set('dubLang', normalizeDubLang(q.get('dubLang')));
  const local = rest === '/watch' && !online && await savedStream(q);
  if (local) return sendJson(res, 200, JSON.stringify(local));
  if (cacheable) q.sort();
  search = String(q) ? `?${q}` : '';
  const key = `${rest}${search}`;
  if (cacheable && fresh) {
    watchCache.delete(key);
    q.set('nocache', '1');
    search = `?${q}`;
  }
  if (cacheable) {
    const hit = !fresh && watchCache.get(key);
    if (hit && Date.now() - hit.at < WATCH_TTL) return sendJson(res, hit.status, hit.body);
    // Pressing Try again repeatedly joins the retry that is already running. It
    // never joins a normal lookup: that one may answer with the broken link.
    const running = inflight.get(key);
    if (running && (!fresh || running.fresh)) {
      const r = await running.catch(() => null);
      return r ? sendJson(res, r.status, r.body, retryHeaders(r)) : sendJson(res, 503, OFFLINE);
    }
  }
  const job = rest === '/watch' ? withProviders(q,
    finished => resolveDub(search, req, finished),
    (name, params, signal) => providerWatch(name, params, signal, mediaOf))
    : upstreamJson(rest, search, req, 120000);
  if (cacheable) {
    job.fresh = fresh;
    inflight.set(key, job);
    // The inflight entry goes when the work is really done. An answer that
    // was sent early - because the viewer stopped waiting - does not end the
    // work: it may still find the stream, and the next request can have it.
    job.then(r => {
      if (r.status !== 200 || inflight.get(key) !== job) return;
      if (watchCache.size >= WATCH_CAP) watchCache.delete(watchCache.keys().next().value);
      watchCache.set(key, { at: Date.now(), status: r.status, body: r.body });
    }).catch(() => {}).finally(() => { if (inflight.get(key) === job) inflight.delete(key); });
  }
  let r;
  try {
    if (rest !== '/watch') {
      r = await job;
    } else {
      // The browser says how long it is willing to wait. The answer has to be
      // written before that time is up - and the check of the source sites
      // needs a moment of its own.
      const askedMs = Number(req?.headers?.['x-koma-deadline']);
      const room = Number.isFinite(askedMs) && askedMs > 0 ? askedMs : WATCH_BUDGET;
      r = await firstAnswer(job, Math.max(3000, room - 12000), () => timedOut('The streaming sources took too long to answer from this network.'));
    }
  } catch {
    // A watch that threw is a watch that ran out of time: the answer says so,
    // and names the site that is out of reach when there is one.
    if (rest === '/watch') {
      const late = await timedOut('The streaming sources took too long to answer from this network.');
      noteFailure(q, late);
      return sendJson(res, late.status, late.body);
    }
    return sendJson(res, 503, OFFLINE);
  }
  if (rest === '/watch' && r.status !== 200) noteFailure(q, r);
  sendJson(res, r.status, r.body, retryHeaders(r));
}

/** Take one parameter out of a query, leaving the others exactly as they were. */
function withoutParam(search, name) {
  const q = String(search || '').replace(/^\?/, '');
  if (!q) return { value: '', search: '' };
  const kept = [];
  let value = '';
  for (const part of q.split('&')) {
    const key = part.split('=')[0].trim().toLowerCase();
    if (key === name) {
      try { value = decodeURIComponent(part.slice(key.length + 1)); } catch { value = part.slice(key.length + 1); }
    } else kept.push(part);
  }
  return { value, search: kept.length ? `?${kept.join('&')}` : '' };
}

/** Media passthrough: /api/proxy/hls|video|subtitle -> AniVault, streamed.
 * Playlists and subtitles get the host rewrite; everything else is streamed
 * as raw bytes. CDNs sometimes disguise MPEG-TS segments with a text/html
 * content-type, so never trust the content-type alone — peek at the first
 * bytes of hls payloads to tell playlists from media.
 *
 * A playlist that says which language it wants is served with only that
 * language's track in it, so the player cannot pick the wrong one. */
export async function proxyMedia(req, res, path, search) {
  const isHls = path.startsWith('/api/proxy/hls');
  // WebView origins cannot request AniVault segments directly.
  const playlistUrls = /^https?:\/\/(localhost|127\.0\.0\.1):4000$/.test(req.headers.origin || '')
    ? absoluteMedia : rewrite;
  const { value: wantLang, search: forwarded } = withoutParam(search, 'lang');
  const strictLang = Boolean(wantLang) && !['en', 'ja'].includes(normalizeDubLang(wantLang));

  // The master playlist was read when the stream was resolved: serve that
  // copy, narrowed to the language that was asked for.
  if (isHls && !req.headers.range) {
    const hit = masters.get(forwarded);
    if (hit && Date.now() - hit.at < MASTER_TTL) {
      const chosen = wantLang ? chooseAudio(hit.text, wantLang, { strict: strictLang }) : { ok: true, master: hit.text };
      if (chosen.ok) {
        const out = Buffer.from(playlistUrls(chosen.master));
        res.writeHead(200, {
          'Access-Control-Allow-Origin': '*',
          'Content-Type': 'application/vnd.apple.mpegurl',
          'Content-Length': out.length,
          'Cache-Control': 'no-store',
        });
        return res.end(req.method === 'HEAD' ? undefined : out);
      }
    }
  }

  const controller = new AbortController();
  res.once?.('close', () => { if (!res.writableEnded) controller.abort(); });
  let upstream;
  // Only the wait for an answer is limited: a whole video file may take many minutes to arrive.
  const late = setTimeout(() => controller.abort(), 60000);
  try {
    upstream = await call(path, forwarded, req, { signal: controller.signal });
  } catch {
    if (res.destroyed) return;
    return sendJson(res, 503, OFFLINE);
  } finally { clearTimeout(late); }
  const type = String(upstream.headers.get('content-type') || '');
  const headers = { 'Access-Control-Allow-Origin': '*' };
  for (const h of FORWARDED) {
    const v = upstream.headers.get(h);
    if (v && h !== 'content-length') headers[h] = v;
  }

  /** The playlist, with only the language that was asked for left in it. */
  const narrow = text => {
    if (!isHls || !wantLang) return { ok: true, text };
    if (!text.trimStart().startsWith('#EXTM3U')) return { ok: true, text };
    const chosen = chooseAudio(text, wantLang, { strict: strictLang });
    return { ok: chosen.ok, text: chosen.master };
  };
  const noLanguage = () => sendJson(res, 404, JSON.stringify({ error: 'This stream has no audio in the language that was asked for.' }));

  const asText = path.startsWith('/api/proxy/subtitle') || /vtt|mpegurl/i.test(type);
  if (asText) {
    const body = await upstream.text().catch(() => '');
    const narrowed = narrow(body);
    if (!narrowed.ok) return noLanguage();
    // A playlist is the player's to load: its media points at the streaming
    // server itself. A subtitle stays same-origin with the master it rode in.
    const out = Buffer.from(isHls ? playlistUrls(narrowed.text) : rewrite(narrowed.text));
    headers['content-type'] = type || 'application/octet-stream';
    headers['content-length'] = out.length;
    res.writeHead(upstream.status, headers);
    return res.end(req.method === 'HEAD' ? undefined : out);
  }

  const len = upstream.headers.get('content-length');
  if (len) headers['content-length'] = len;
  if (req.method === 'HEAD' || !upstream.body) { res.writeHead(upstream.status, headers); return res.end(); }

  const stream = Readable.fromWeb(upstream.body);
  stream.on('error', () => res.destroy());

  if (!isHls) { res.writeHead(upstream.status, headers); return stream.pipe(res); } // video: pure binary

  // HLS: playlists must be rewritten, media must not. Peek at the first chunk
  // BEFORE sending headers: a rewritten playlist is shorter than the upstream length.
  const first = await new Promise(resolve => {
    stream.once('readable', () => resolve(stream.read()));
    stream.once('end', () => resolve(null));
    stream.once('error', () => resolve(null));
  });
  const head = Buffer.isBuffer(first) ? first : Buffer.alloc(0);
  if (head.slice(0, 512).toString('latin1').trimStart().startsWith('#EXTM3U')) {
    const chunks = [head];
    for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
    const narrowed = narrow(Buffer.concat(chunks).toString('utf8'));
    if (!narrowed.ok) return noLanguage();
    const out = Buffer.from(playlistUrls(narrowed.text));
    headers['content-type'] = 'application/vnd.apple.mpegurl';
    headers['content-length'] = out.length;
    res.writeHead(upstream.status, headers);
    return res.end(out);
  }
  res.writeHead(upstream.status, headers);
  if (!head.length) return res.end();
  res.write(head);
  stream.pipe(res);
}

let pingAt = 0;
let pingOk = false;
/** Is the streaming server up? Cached for 10s so cards don't stampede it. */
export async function ping(force = false) {
  if (!force && Date.now() - pingAt < 10000) return pingOk;
  pingAt = Date.now();
  try {
    const r = await call('/api/health', '', null, { signal: AbortSignal.timeout(5000) });
    pingOk = r.ok;
  } catch {
    pingOk = false;
  }
  return pingOk;
}
