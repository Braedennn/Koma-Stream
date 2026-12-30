// German dubs, from aniworld.to.
//
// The usual sources rarely carry one. AniWorld files a whole franchise under
// one name with its own season split, so the show is found by name and the
// place where our part starts by episode titles. Titles that do not line up
// mean no answer: a wrong episode is worse than an English one.
//
// Only Vidmoly is played: it hands its playlist to any visitor. The other
// hosts hide theirs or check for bots, and Koma does not work around that.

import { rest, takeTurn } from './site-limit.js';
import { generic, plain, searchTitle, seriesWords } from './part-map.js';
import { destination } from './provider-media.js';

const HOST = 'aniworld.to';
const SITE = `https://${HOST}`;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const TTL = 6 * 3600e3;

function read(path, referer = `${SITE}/`) {
  return takeTurn(HOST, async () => {
    const res = await fetch(SITE + path, { headers: { 'User-Agent': UA, Referer: referer }, signal: AbortSignal.timeout(8000) });
    if (res.status === 429 || res.status === 403) rest(HOST, res.headers.get('retry-after'));
    if (!res.ok) throw new Error(`${new URL(res.url || SITE).hostname} answered ${res.status}`);
    return { text: await res.text(), url: res.url };
  }, seconds => new Error(`${HOST} asked for a break (${seconds}s left)`));
}

const entities = t => String(t || '').replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');

const kept = new Map(); // what was read -> { at, job }
function keep(key, work) {
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.job;
  const job = work();
  if (kept.size >= 32) kept.delete(kept.keys().next().value);
  kept.set(key, { at: Date.now(), job });
  job.catch(() => kept.delete(key));
  return job;
}

/** Every show on the site: { slug, names }, with the names it has in other languages. */
export const parseShows = html => [...html.matchAll(/data-search="([^"]*)">\s*<a href="\/anime\/([a-z0-9-]+)">\s*([^<]*)/g)]
  .map(([, others, slug, name]) => ({ slug, names: [name, ...others.split(', ')].map(n => seriesWords(entities(n))).filter(n => n.length > 2) }));

/** The show our part belongs to: the longest name our title starts with. */
export function pickShow(shows, title) {
  const ours = [title?.english, title?.romaji].filter(Boolean).map(t => seriesWords(searchTitle(t)));
  let best = null;
  for (const { slug, names } of shows) for (const name of names) {
    if (name.length > (best?.name.length || 0) && ours.some(o => o === name || o.startsWith(`${name} `))) best = { slug, name };
  }
  return best?.slug || null;
}

export const parseEpisodes = html => [...html.matchAll(/class="episode-row[^>]*'(\/anime\/[a-z0-9-]+\/staffel-\d+\/episode-\d+)'[\s\S]*?episode-title-eng" title="([^"]*)"/g)]
  .map(([, path, title]) => ({ path, title: entities(title) }));

const said = title => (generic(title) ? '' : plain(title));

/** Two translations of one title: the same, one inside the other, or half their words shared. */
function alike(a, b) {
  if (!a || !b) return false;
  if (a.includes(b) || b.includes(a)) return true;
  const x = new Set(a.split(' ')), y = new Set(b.split(' '));
  const shared = [...x].filter(w => y.has(w)).length;
  return shared > 1 && shared >= Math.max(x.size, y.size) / 2;
}

/**
 * How many episodes the site lists before the first one of our part, or -1.
 *
 * One start for the whole part, not a match per episode: a list with one title
 * missing names every later episode wrong while its numbers are still right.
 */
export function partStart(mine, theirs) {
  const ours = mine.map(e => [Number(e.num), said(e.title)]).filter(([num, title]) => num > 0 && title);
  const titles = theirs.map(e => said(e.title));
  let start = -1, most = Math.max(3, ours.length / 2) - 1;
  for (let at = 0; at < titles.length; at++) {
    const hits = ours.filter(([num, title]) => alike(title, titles[at + num - 1])).length;
    if (hits > most) { most = hits; start = at; }
  }
  return start;
}

/** The German playlist of one episode: { url, referer, server }, or null when there is none to play. */
export async function germanDub(media, ep, titles) {
  const slug = pickShow(await keep('shows', () => read('/animes').then(r => parseShows(r.text))), media?.title);
  if (!slug) return null;
  const list = await keep(slug, async () => {
    const { text } = await read(`/anime/${slug}`);
    const seasons = [...new Set([...text.matchAll(/\/staffel-(\d+)"/g)].map(m => Number(m[1])))].filter(Boolean).sort((a, b) => a - b);
    return (await Promise.all(seasons.map(n => read(`/anime/${slug}/staffel-${n}`)))).flatMap(r => parseEpisodes(r.text));
  });
  const start = partStart(titles || [], list);
  const episode = start < 0 ? null : list[start + ep - 1];
  if (!episode) return null;

  const page = await read(episode.path);
  // The site can ask visitors to prove they are human before a link opens.
  if (/data-redirect-gate-tier="(?!none")/.test(page.text)) return null;
  const link = page.text.match(/data-play-url="(\/r\?[^"]+)"[^>]*data-provider-name="Vidmoly"[^>]*data-track-key="de"/)?.[1];
  if (!link) return null;
  const player = await read(entities(link), SITE + episode.path);
  const url = player.text.match(/https:\/\/[^"'\s]+\.m3u8[^"'\s]*/)?.[0];
  return url ? { url: destination(url).href, referer: `${new URL(player.url).origin}/`, server: 'Vidmoly' } : null;
}
