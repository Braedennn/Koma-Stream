// Dubs from sites that are good at one language: Spanish, Italian, French and Russian.
//
// Each site is matched on something exact - a show id, the first air date or the
// length of the season. No match means no answer: a wrong episode is worse than
// an English one. Only players that hand their video to any visitor are used;
// hosts that check for bots are left alone.

import { rest, takeTurn } from './site-limit.js';
import { parseTitle, sameSeries, searchTitle, seriesWords } from './part-map.js';
import { airDate } from './kickassanime.js';
import { destination } from './provider-media.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const TTL = 6 * 3600e3;
const DAY = 864e5;

function read(url, { body, referer } = {}) {
  const { host, origin } = new URL(url);
  return takeTurn(host, async () => {
    const res = await fetch(url, { ...(body && { method: 'POST', body }), headers: { 'User-Agent': UA, Referer: referer || `${origin}/` }, signal: AbortSignal.timeout(8000) });
    if (res.status === 429 || res.status === 403) rest(host, res.headers.get('retry-after'));
    if (!res.ok) throw new Error(`${host} answered ${res.status}`);
    return res.text();
  }, seconds => new Error(`${host} asked for a break (${seconds}s left)`));
}

const entities = t => String(t || '').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
const names = media => [...new Set([media.title?.romaji, media.title?.english].filter(Boolean))];
const words = name => seriesWords(String(name).replace(/['’]/g, ''));
/** The names to search for: without the season, and also without a subtitle ("Frieren: Beyond Journey's End"). */
const series = media => [...new Set(names(media).map(searchTitle).flatMap(n => [n, n.split(/:\s| -/)[0].trim()]).filter(n => words(n).length > 2))];
const isSeries = media => ['TV', 'TV_SHORT', 'ONA'].includes(media.format);

/* ---------- Spanish: latanime.org ---------- */

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const LATANIME = 'https://latanime.org';

/** The dubbed pages a search names, Latin American Spanish before Castilian. */
export const spanishPages = html => [...new Set([...html.matchAll(/href="https:\/\/latanime\.org\/anime\/([a-z0-9-]+-(?:latino|castellano))"/g)].map(m => m[1]))]
  .sort((a, b) => b.endsWith('-latino') - a.endsWith('-latino'));

/** The day a page says its show first aired. */
export function spanishDate(html) {
  const [, day, month, year] = html.match(/Estreno:\s*(\d+) de (\S+) de (\d{4})/) || [];
  const at = MONTHS.indexOf(String(month).toLowerCase());
  return at < 0 ? 0 : Date.UTC(Number(year), at, Number(day));
}

export async function spanishDub(media, ep) {
  const aired = airDate(media);
  if (!aired) return null;
  for (const name of series(media)) {
    const pages = spanishPages(await read(`${LATANIME}/buscar?q=${encodeURIComponent(name)}`))
      .filter(slug => sameSeries(name, slug.replace(/-(latino|castellano)$/, ''))).slice(0, 12);
    const ours = (await Promise.all(pages.map(async slug => {
      const html = await read(`${LATANIME}/anime/${slug}`).catch(() => '');
      return Math.abs(spanishDate(html) - aired) <= DAY && html.includes(`/ver/${slug}-episodio-${ep}"`) && slug;
    }))).filter(Boolean);
    for (const slug of ours) {
      const html = await read(`${LATANIME}/ver/${slug}-episodio-${ep}`);
      const players = [...html.matchAll(/data-player="([^"]+)"/g)].map(m => Buffer.from(m[1], 'base64').toString());
      const player = players.find(u => /^https:\/\/(www\.)?mp4upload\.com\/embed-\w+\.html$/.test(u));
      const url = player && (await read(player, { referer: `${LATANIME}/` })).match(/https:\/\/[a-z0-9]+\.mp4upload\.com(?::\d+)?\/[^"'\s]+\.mp4/)?.[0];
      if (url) return { url, referer: 'https://www.mp4upload.com/', server: 'Mp4upload', mp4: true };
    }
    if (ours.length) return null;
  }
  return null;
}

/* ---------- Italian: animeunity ---------- */

const UNITY = 'https://animeunity.cv';
const kept = new Map(); // address -> { at, job }
function keep(url) {
  const hit = kept.get(url);
  if (hit && Date.now() - hit.at < TTL) return hit.job;
  const job = read(url);
  kept.set(url, { at: Date.now(), job });
  job.catch(() => kept.delete(url));
  return job;
}
const pageData = html => JSON.parse(entities(html.match(/data-page="([^"]*)"/)?.[1]) || '{}').props || {};

/** The pages that could be our show, the closest name first. */
export function italianPages(sitemap, media) {
  const ours = [...series(media), ...names(media)].map(words);
  const exact = names(media).map(words);
  return [...sitemap.matchAll(/\/anime\/(\d+-([a-z0-9-]+))</g)]
    .map(([, page, slug]) => ({ page, name: seriesWords(slug) }))
    .filter(({ name }) => ours.some(o => name === o || name.startsWith(`${o} `)))
    .sort((a, b) => exact.includes(b.name) - exact.includes(a.name) || a.name.length - b.name.length)
    .slice(0, 12).map(({ page }) => page);
}

export async function italianDub(media, ep) {
  const pages = italianPages(await keep(`${UNITY}/sitemaps/anime-1.xml`), media);
  const ours = await Promise.any(pages.map(async page => {
    const data = pageData(await read(`${UNITY}/anime/${page}`));
    if (Number(data.anime?.anilist_id) !== Number(media.id)) throw new Error('Another show');
    return { page, data };
  })).catch(() => null);
  // ponytail: the page lists 120 episodes, so later ones of a long show are not found.
  const video = ours?.data.loadedEpisodes?.episodes?.find(e => Number(e.number) === ep)?.videos?.find(v => v.language === 'ita');
  if (!video) return null;
  const { embedUrl, video: shown } = pageData(await read(`${UNITY}/anime/${ours.page}/${video.id}`));
  if (shown?.id !== video.id || !embedUrl) return null;
  const player = destination(embedUrl);
  const html = await read(player.href, { referer: `${UNITY}/` });
  const part = name => html.match(new RegExp(`['"]?${name}['"]?:\\s*'([^']+)'`))?.[1];
  const url = html.match(/masterPlaylist[\s\S]*?url:\s*'([^']+)'/)?.[1];
  if (!url || !part('token') || !part('expires')) return null;
  const list = destination(url);
  list.searchParams.set('token', part('token'));
  list.searchParams.set('expires', part('expires'));
  if (/canPlayFHD\s*=\s*true/.test(html)) list.searchParams.set('h', '1');
  return { url: list.href, referer: `${player.origin}/`, server: 'AnimeUnity' };
}

/* ---------- French: anime-sama ---------- */

const SAMA = 'https://anime-sama.tv';
const SAMA_PLAYERS = /(^|\.)(ansembed|vidmoly)\.\w+$/; // Vidmoly, also under the site's own name

/** The episode links of a season page, one list per player. */
export const frenchLists = html => [...html.matchAll(/var eps\d+ = (\[[^\]]*\])/g)].map(m => JSON.parse(m[1].replace(/,\s*\]/, ']')));

/**
 * How many episodes come before ours in the site's season, or -1.
 * The seasons here have no dates, so a first one needs the right year and a later one the right length.
 */
export function frenchStart(media, listed, year) {
  const { season, part } = parseTitle(media.title?.english || media.title?.romaji);
  const before = (media.relations?.edges || []).find(e => e.relationType === 'PREQUEL' && e.node?.type === 'ANIME' && isSeries(e.node))?.node;
  if (!media.episodes) return -1;
  if (!before) return (season ?? 1) === 1 && (part ?? 1) === 1 && year === media.startDate?.year && listed >= media.episodes ? 0 : -1;
  // A later season that does not say its number could be any of them.
  if (season === null && part === null) return -1;
  if (listed === media.episodes) return 0;
  return part === 2 && before.episodes && listed === before.episodes + media.episodes ? before.episodes : -1;
}

export async function frenchDub(media, ep) {
  if (!isSeries(media)) return null;
  const season = parseTitle(media.title?.english || media.title?.romaji).season ?? parseTitle(media.title?.romaji).season ?? 1;
  for (const name of series(media)) {
    const found = await read(`${SAMA}/template-php/defaut/fetch.php`, { body: new URLSearchParams({ query: name }) });
    const hit = [...found.matchAll(/href="https:\/\/anime-sama\.tv\/catalogue\/([a-z0-9-]+)\/?"[\s\S]*?asn-search-result-title">([\s\S]*?)<\/h3>[\s\S]*?asn-search-meta">([^<]*)/g)]
      .find(([, slug, title]) => series(media).map(words).some(ours => ours === seriesWords(slug) || ours === words(entities(title.replace(/<[^>]*>/g, '')))));
    if (!hit) continue;
    const slug = hit[1], year = Number(hit[3].match(/\d{4}/)?.[0]);
    const [sub, dub] = await Promise.all(['vostfr', 'vf'].map(kind => read(`${SAMA}/catalogue/${slug}/saison${season}/${kind}/`)));
    const start = frenchStart(media, Math.max(0, ...frenchLists(sub).map(l => l.length)), year);
    if (start < 0) return null;
    const hosts = JSON.parse(dub.match(/epsMeta = (\{[^}]*\})/)?.[1] || '{}');
    const token = dub.match(/epsJeton = "([^"]+)"/)?.[1];
    for (const link of frenchLists(dub).map(list => list[start + ep - 1])) {
      const id = String(link).match(/^lien:(\d+)$/)?.[1];
      if (!id || !token || !SAMA_PLAYERS.test(hosts[id]?.[0])) continue;
      const answer = JSON.parse(await read(`${SAMA}/api/lien.php?j=${encodeURIComponent(token)}&l=${id}`, { referer: `${SAMA}/catalogue/${slug}/saison${season}/vf/` }));
      const player = answer.u && destination(answer.u);
      if (!player || !SAMA_PLAYERS.test(player.hostname)) continue;
      const url = (await read(player.href, { referer: `${SAMA}/` })).match(/https:\/\/[^"'\s]+\.m3u8[^"'\s]*/)?.[0];
      if (url) return { url: destination(url).href, referer: `${player.origin}/`, server: 'Vidmoly' };
    }
    return null;
  }
  return null;
}

/* ---------- Russian: the public AniLiberty API ---------- */

const LIBERTY = 'https://aniliberty.top/api/v1';

export async function russianDub(media, ep) {
  if (!media.idMal) return null;
  for (const name of names(media)) {
    const found = JSON.parse(await read(`${LIBERTY}/app/search/releases?query=${encodeURIComponent(name)}`));
    const release = Array.isArray(found) && found.find(r => Number(r.mal?.id || r.shikimori?.id) === Number(media.idMal)); // Shikimori uses the same ids
    if (!release) continue;
    const { episodes = [] } = JSON.parse(await read(`${LIBERTY}/anime/releases/${Number(release.id)}`));
    const episode = episodes.find(e => e.ordinal === ep);
    const qualities = [1080, 720, 480].filter(height => episode?.[`hls_${height}`])
      .map(height => ({ height, url: destination(episode[`hls_${height}`]).href }));
    return qualities.length ? { url: qualities[0].url, qualities, referer: 'https://aniliberty.top/', server: 'AniLiberty' } : null;
  }
  return null;
}
