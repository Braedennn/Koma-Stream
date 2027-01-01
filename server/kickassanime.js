// Subs and dubs from kaa.al (KickAssAnime), for when the usual sources have
// nothing to play. It has its own video host, so it does not go down with them.
//
// Every season is an entry of its own here. An entry is only taken when its
// name and its first air date are both ours: a wrong season is worse than none.

import { rest, takeTurn } from './site-limit.js';
import { sameSeries, searchTitle } from './part-map.js';
import { destination } from './provider-media.js';

const HOST = 'kaa.al';
const SITE = `https://${HOST}`;
const PLAYER = 'krussdomi.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const DAY = 864e5;

function read(url, init = {}) {
  const { host } = new URL(url);
  return takeTurn(host, async () => {
    const res = await fetch(url, { ...init, headers: { 'User-Agent': UA, Referer: `${SITE}/`, ...init.headers }, signal: AbortSignal.timeout(8000) });
    if (res.status === 429 || res.status === 403) rest(host, res.headers.get('retry-after'));
    if (!res.ok) throw new Error(`${host} answered ${res.status}`);
    return res;
  }, seconds => new Error(`${host} asked for a break (${seconds}s left)`));
}
const json = async (path, init) => (await read(`${SITE}/api${path}`, init)).json();

/** The day a show first aired, or 0 when the catalog does not know it. */
export function airDate(media) {
  const { year, month, day } = media?.startDate || {};
  return year && month && day ? Date.UTC(year, month - 1, day) : 0;
}

/** The entry that is our season: one of our names, and the same first air date (a day off is a time zone). */
export function pickSeason(entries, media) {
  const aired = airDate(media);
  if (!aired) return null;
  const ours = [media.title?.english, media.title?.romaji].filter(Boolean);
  return (Array.isArray(entries) ? entries : []).find(e => /^[\w-]+$/.test(e?.slug)
    && Math.abs(Date.parse(e.start_date) - aired) <= DAY
    && [e.title, e.title_en].some(theirs => ours.some(name => sameSeries(name, theirs))))?.slug || null;
}

const entities = t => t.replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');

const isEnglish = subtitle => /^english/i.test(subtitle.lang);

/** The playlist and the subtitles a player page names, English first. */
export function parsePlayer(html) {
  const text = entities(html);
  const url = text.match(/"manifest":\[0,"([^"]+)"/)?.[1];
  if (!url) return null;
  const subtitles = [...text.matchAll(/"name":\[0,"([^"]*)"\](?:,"source":\[0,"[^"]*"\])?,"src":\[0,"([^"]+)"/g)]
    .map(([, lang, src]) => ({ lang, url: destination(src, `https://${PLAYER}/`).href }))
    .sort((a, b) => isEnglish(b) - isEnglish(a)); // the player shows only the first few
  return { url: destination(url, `https://${PLAYER}/`).href, subtitles };
}

/** The player page of one episode in one language, or null. An episode can be listed with nothing behind it. */
async function playerOf(slug, ep, lang) {
  const list = await json(`/show/${slug}/episodes?ep=${ep}&lang=${lang}`);
  const episode = list?.result?.find(e => e.episode_number === ep);
  if (!episode) return null;
  const page = await json(`/show/${slug}/episode/${encodeURIComponent(`ep-${episode.episode_string}-${episode.slug}`)}`);
  if (page?.language !== lang) return null;
  // The site's third player, BirdStream, names playlists that are gone.
  const src = ['VidStreaming', 'CatStream'].map(name => page.servers?.find(s => s.name === name)?.src).find(Boolean);
  return src && destination(src).hostname === PLAYER ? src : null;
}

/**
 * One episode, as an English dub ('en-US') or in Japanese with English subtitles
 * ('ja-JP'): { url, referer, server, subtitles, ownVideo }, or null when there is none.
 *
 * `ownVideo` answers whether this language is a file of its own: then one
 * unnamed audio track can only be this language.
 */
export async function kickAssEpisode(media, ep, lang) {
  const slug = await slugOf(media);
  return slug ? episodeOf(slug, ep, lang) : null;
}

/** The site's own spelling of the languages that can be a file of their own. */
const OWN_FILES = { es: ['es-419', 'es-ES'] };

/**
 * One episode in any other dub language. Most shows keep all their dubs in one
 * playlist, so there the caller has to find a track of that language.
 */
export async function kickAssDub(media, ep, dub) {
  const slug = await slugOf(media);
  if (!slug) return null;
  const { result: langs = [] } = await json(`/show/${slug}/language`);
  for (const lang of OWN_FILES[dub] || []) {
    const found = langs.includes(lang) && await episodeOf(slug, ep, lang);
    if (found) return found;
  }
  for (const lang of ['en-US', 'ja-JP']) {
    const found = langs.includes(lang) && await episodeOf(slug, ep, lang);
    if (found) return { ...found, ownVideo: async () => false };
  }
  return null;
}

async function slugOf(media) {
  if (!airDate(media)) return null;
  let slug = null;
  const names = [media.title?.romaji, media.title?.english].filter(Boolean);
  // The site finds nothing for "Solo Leveling Season 2 -Arise from the Shadow-", so the plain series name comes last.
  for (const query of new Set([...names, ...names.map(n => searchTitle(n).split(/:\s| -/)[0].trim())].filter(Boolean))) {
    slug = pickSeason(await json('/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) }), media);
    if (slug) break;
  }
  return slug;
}

async function episodeOf(slug, ep, lang) {
  const src = await playerOf(slug, ep, lang);
  if (!src) return null;
  const found = parsePlayer(await (await read(src)).text());
  if (!found || lang === 'ja-JP' && !found.subtitles.some(isEnglish)) return null;
  const id = link => new URL(link).searchParams.get('id');
  const ownVideo = async () => {
    const other = await playerOf(slug, ep, lang === 'ja-JP' ? 'en-US' : 'ja-JP');
    return other ? id(other) !== id(src) : lang === 'ja-JP';
  };
  return { ...found, referer: `https://${PLAYER}/`, server: 'KickAssAnime', ownVideo };
}
