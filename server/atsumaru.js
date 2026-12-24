// Atsumaru's chapters, for titles whose MangaDex list has gaps. Public Koma IDs
// identify the manga and chapter; upstream URLs stay here.
import { normalizeTitle } from './weebcentral.js';

const ORIGIN = 'https://atsu.moe';
const IMAGES = 'https://cdn.atsu.moe';
const USER_AGENT = 'Koma/1.10.2 (https://github.com/Braedennn/Koma-Stream)';
// The number is the length of Atsumaru's manga id: both of its ids may hold dashes.
const CHAPTER_ID = /^at-([0-9a-f]{32})-(\d{1,2})-([A-Za-z0-9_-]{2,40})$/;
const cache = new Map();

function problem(message, status = 502, retryAfter = 0) {
  return Object.assign(new Error(message), { status, retryAfter });
}

async function request(path, values, ttl) {
  const url = `${ORIGIN}${path}?${new URLSearchParams(values)}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl * 1000) return hit.promise;
  const promise = (async () => {
    let response;
    try {
      response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10000) });
    } catch (error) {
      throw problem(`Couldn't reach Atsumaru (${error.cause?.code || error.name}).`, 503);
    }
    if (!response.ok) {
      throw problem(`Atsumaru answered with status ${response.status}.`, [404, 429].includes(response.status) ? response.status : 502,
        Number(response.headers.get('retry-after')) || 0);
    }
    return response.json().catch(() => { throw problem('Atsumaru returned an unreadable answer.'); });
  })();
  if (cache.size >= 100) cache.delete(cache.keys().next().value);
  cache.set(url, { at: Date.now(), promise });
  promise.catch(() => cache.delete(url));
  return promise;
}

export const isAtsumaruChapter = id => String(id || '').startsWith('at-');

function parseChapterId(id) {
  const [, hex, length, ids] = CHAPTER_ID.exec(String(id || '')) || [];
  if (!hex || !(length > 0 && length < ids.length)) throw problem('That manga chapter link is not valid.', 400);
  return {
    mangaId: hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5'),
    series: ids.slice(0, length),
    sourceId: ids.slice(length),
  };
}

const mapChapter = (id, item, group = '') => {
  const number = String(item.number ?? '');
  const title = String(item.title || '').replace(/^chapter\s+[\d.]+\s*[:\-–]?\s*/i, '');
  return { id, chapter: number, volume: '', title, pages: Number(item.pageCount) || item.pages?.length || 0,
    publishAt: item.createdAt ? new Date(item.createdAt).toISOString() : '', group, language: 'en' };
};

/** Newest first, one release of every chapter. */
export async function atsumaruChapters(manga) {
  const titles = [...new Set([manga.title, manga.altTitle, ...(manga.aliases || [])].filter(Boolean))];
  const wanted = new Set(titles.map(normalizeTitle).filter(Boolean));
  let series = null;
  for (const title of titles.filter(normalizeTitle).slice(0, 3)) {
    const found = await request('/collections/manga/documents/search', {
      q: title, query_by: 'title,englishTitle,otherNames', per_page: 10, include_fields: 'id,title,englishTitle,otherNames,medium,isAdult',
    }, 6 * 3600);
    const matches = (found.hits || []).map(hit => hit.document).filter(item => item && item.medium !== 'Novel' && !item.isAdult
      && [item.title, item.englishTitle, ...(item.otherNames || [])].some(name => wanted.has(normalizeTitle(name))));
    // An edition in colour can list the plain title among its other names.
    series = matches.find(item => wanted.has(normalizeTitle(item.title))) || matches[0];
    if (series) break;
  }
  if (!series) return [];
  const { chapters = [] } = await request('/api/manga/allChapters', { mangaId: series.id }, 300);
  const sizes = {};
  for (const item of chapters) sizes[item.scanlationMangaId] = (sizes[item.scanlationMangaId] || 0) + 1;
  const byNumber = new Map();
  // The group with the most chapters comes first, so the style changes as little as possible.
  for (const item of [...chapters].sort((a, b) => sizes[b.scanlationMangaId] - sizes[a.scanlationMangaId])) {
    if (!Number.isFinite(item.number) || byNumber.has(item.number)) continue;
    byNumber.set(item.number, mapChapter(`at-${manga.id.replace(/-/g, '')}-${series.id.length}-${series.id}${item.id}`, item, 'Atsumaru'));
  }
  return [...byNumber.values()].sort((a, b) => b.chapter - a.chapter);
}

export async function atsumaruChapter(id) {
  const { mangaId, series, sourceId } = parseChapterId(id);
  const { readChapter } = await request('/api/read/chapter', { mangaId: series, chapterId: sourceId }, 480);
  const urls = (readChapter?.pages || []).map(page => {
    const url = new URL(String(page.image || ''), IMAGES);
    if (url.origin !== IMAGES || !url.pathname.startsWith('/static/')) throw problem('Atsumaru returned an untrusted page server.');
    return url;
  });
  if (!urls.length) throw problem('This chapter has no readable pages.', 404);
  return { mangaId, chapter: mapChapter(id, readChapter, 'Atsumaru'), urls };
}

export async function atsumaruPage(id, index) {
  const { urls } = await atsumaruChapter(id);
  if (index < 1 || index > urls.length) throw problem('That manga page does not exist.', 404);
  return urls[index - 1];
}
