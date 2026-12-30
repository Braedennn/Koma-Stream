// MangaDex catalogue and chapter reader. The browser only talks to Koma's
// fixed /api/manga routes; page requests never accept an arbitrary upstream URL.
import { atsumaruChapter, atsumaruChapters, atsumaruPage, isAtsumaruChapter } from './atsumaru.js';
import { retry } from './retry.js';
import { isWeebCentralChapter, weebCentralChapter, weebCentralChapters, weebCentralPage } from './weebcentral.js';

const API = 'https://api.mangadex.org';
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cache = new Map();
const CACHE_CAP = 120;
const USER_AGENT = 'Koma/1.10.2 (https://github.com/Braedennn/Koma-Stream)';

function problem(message, status = 502, retryAfter = 0) {
  return Object.assign(new Error(message), { status, retryAfter });
}
function assertId(id) {
  if (!ID.test(String(id || ''))) throw problem('That manga or chapter link is not valid.', 400);
}
function integer(value, fallback, min, max) {
  if (value == null || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw problem(`Expected a whole number from ${min} to ${max}.`, 400);
  return number;
}
function parameters(values = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value == null || value === '') continue;
    for (const item of Array.isArray(value) ? value : [value]) query.append(key, String(item));
  }
  return query;
}

async function request(path, values = {}, ttl = 60) {
  const url = `${API}${path}?${parameters(values)}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl * 1000) return hit.promise;
  if (hit) cache.delete(url);
  const promise = (async () => {
    let response, text;
    try {
      [response, text] = await retry(async () => {
        const answer = await fetch(url, {
          headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
          signal: AbortSignal.timeout(20000),
        });
        return [answer, await answer.text()];
      });
    } catch (error) {
      throw problem(`Couldn't reach MangaDex (${error.cause?.code || error.name}).`, 503);
    }
    let body = {};
    try { body = JSON.parse(text); } catch { /* an error page */ }
    if (!response.ok || body.result === 'error') {
      const retryAfter = Number(response.headers.get('retry-after')) || 0;
      const detail = body.errors?.map(error => error.detail || error.title).filter(Boolean)[0];
      throw problem(detail || `MangaDex answered with status ${response.status}.`, response.status === 404 ? 404 : response.status === 429 ? 429 : 502, retryAfter);
    }
    return body;
  })();
  if (cache.size >= CACHE_CAP) cache.delete(cache.keys().next().value);
  cache.set(url, { at: Date.now(), promise });
  promise.catch(() => cache.delete(url));
  return promise;
}

const preferred = (object, languages = ['en', 'ja-ro', 'ko-ro', 'zh-ro']) => {
  if (!object || typeof object !== 'object') return '';
  for (const language of languages) if (object[language]) return String(object[language]);
  const first = Object.values(object).find(Boolean);
  return first ? String(first) : '';
};
const relationship = (item, type) => (item.relationships || []).find(entry => entry.type === type);
const coverFile = item => relationship(item, 'cover_art')?.attributes?.fileName || '';
const validCoverFile = file => /^[A-Za-z0-9._-]{1,240}$/.test(String(file || ''));
const remoteCover = (id, file, size) => validCoverFile(file) ? `https://uploads.mangadex.org/covers/${id}/${file}.${size}.jpg` : '';
// MangaDex's cover responses are blocked by Chrome's Opaque Response Blocking
// on some clients. The browser loads the same validated image through Koma.
const cover = (id, file, size) => validCoverFile(file) ? `/api/manga/cover/${id}/${size}/${file}` : '';

export function mapManga(item) {
  const a = item?.attributes || {};
  const file = coverFile(item);
  const originalTitle = preferred(a.title);
  const englishTitle = String(a.title?.en || '') || preferred((a.altTitles || []).find(title => title.en));
  return {
    id: item.id,
    title: englishTitle || originalTitle,
    altTitle: englishTitle && originalTitle !== englishTitle ? originalTitle : '',
    description: preferred(a.description),
    status: a.status || '',
    year: Number(a.year) || null,
    lastChapter: a.lastChapter || '',
    lastVolume: a.lastVolume || '',
    contentRating: a.contentRating || 'safe',
    tags: (a.tags || []).map(tag => preferred(tag?.attributes?.name)).filter(Boolean),
    cover: cover(item.id, file, 512),
    coverSmall: cover(item.id, file, 256),
    coverExternal: remoteCover(item.id, file, 512),
  };
}

// Left out of the filter: the anime tags leave the same kind out.
const HIDDEN_TAGS = new Set(['Incest', 'Loli', 'Shota', 'Sexual Violence']);
async function tagIds() {
  const { data } = await request('/manga/tag', {}, 86400);
  return new Map((data || []).map(tag => [preferred(tag.attributes?.name), tag.id])
    .filter(([name]) => name && !HIDDEN_TAGS.has(name)).sort(([a], [b]) => a.localeCompare(b)));
}

export async function mangaTags() {
  return { tags: [...(await tagIds()).keys()] };
}

export async function browseManga(query) {
  const page = integer(query.get('page'), 1, 1, 400);
  const limit = integer(query.get('limit'), 24, 1, 48);
  const search = String(query.get('search') || '').trim().slice(0, 100);
  const sort = String(query.get('sort') || '');
  const orders = {
    popular: ['order[followedCount]', 'desc'],
    latest: ['order[latestUploadedChapter]', 'desc'],
    updated: ['order[updatedAt]', 'desc'],
    title: ['order[title]', 'asc'],
  };
  if (sort && !orders[sort]) throw problem('Unknown manga sort order.', 400);
  const order = orders[sort] || (!search ? orders.popular : null);
  const tags = String(query.get('tag') || '').split(',').map(tag => tag.trim()).filter(Boolean).slice(0, 10);
  const known = tags.length ? await tagIds() : null;
  if (tags.some(tag => !known.has(tag))) throw problem('Unknown manga tag.', 400);
  const data = await request('/manga', {
    limit,
    offset: (page - 1) * limit,
    title: search,
    'includes[]': ['cover_art'],
    'contentRating[]': ['safe', 'suggestive'],
    'includedTags[]': tags.map(tag => known.get(tag)),
    ...(order ? { [order[0]]: order[1] } : {}),
  }, search ? 45 : 180);
  const total = Number(data.total) || 0;
  return {
    media: (data.data || []).map(mapManga),
    pageInfo: {
      total,
      currentPage: page,
      hasNextPage: (Number(data.offset) || 0) + (Number(data.limit) || limit) < total,
      next: page + 1,
    },
  };
}

export async function suggestManga(query) {
  const params = new URLSearchParams();
  params.set('search', String(query.get('q') || '').trim().slice(0, 100));
  params.set('limit', '8');
  return browseManga(params);
}

export async function mangaDetails(id) {
  assertId(id);
  const data = await request(`/manga/${id}`, { 'includes[]': ['cover_art'] }, 300);
  if (!data.data || !['safe', 'suggestive'].includes(data.data.attributes?.contentRating)) {
    throw problem('That manga could not be found.', 404);
  }
  const mapped = mapManga(data.data);
  const attributes = data.data.attributes || {};
  mapped.aliases = [...new Set([attributes.title, ...(attributes.altTitles || [])]
    .flatMap(title => ['en', 'ja-ro', 'ko-ro', 'zh-ro', 'ja', 'ko', 'zh'].map(language => title?.[language]))
    .filter(Boolean).map(String))];
  return mapped;
}

function mapChapter(item) {
  const a = item?.attributes || {};
  return {
    id: item.id,
    chapter: a.chapter || '',
    volume: a.volume || '',
    title: a.title || '',
    pages: Number(a.pages) || 0,
    publishAt: a.publishAt || a.readableAt || '',
    group: relationship(item, 'scanlation_group')?.attributes?.name || '',
    language: a.translatedLanguage || 'en',
  };
}

async function mangaDexChapters(id) {
  const chapters = [];
  let total = 0;
  for (let offset = 0; offset < 1000; offset += 100) {
    const data = await request(`/manga/${id}/feed`, {
      limit: 100,
      offset,
      'translatedLanguage[]': ['en'],
      'includes[]': ['scanlation_group'],
      'contentRating[]': ['safe', 'suggestive'],
      'order[chapter]': 'desc',
    }, 120);
    for (const item of data.data || []) {
      const a = item.attributes || {};
      if (a.isUnavailable || !ID.test(item.id)) continue;
      if (Number(a.pages) > 0 && !a.externalUrl) chapters.push(mapChapter(item));
    }
    total = Number(data.total) || (data.data || []).length;
    if ((data.data || []).length < 100 || offset + 100 >= total) break;
  }
  return chapters;
}

const SOURCES = {
  mangadex: mangaDexChapters,
  weebcentral: async id => weebCentralChapters(await mangaDetails(id)),
  atsumaru: async id => atsumaruChapters(await mangaDetails(id)),
};

/** One source's chapters, or with "auto" MangaDex's with the missing ones filled in. */
export async function mangaChapters(id, source = 'auto') {
  assertId(id);
  if (source !== 'auto') {
    if (!Object.hasOwn(SOURCES, source)) throw problem('Unknown manga source.', 400);
    const chapters = await SOURCES[source](id);
    return { chapters, total: chapters.length };
  }
  const [main, extra] = await Promise.all([
    SOURCES.mangadex(id).then(async found => (found.length ? found : SOURCES.weebcentral(id))).catch(error => error),
    SOURCES.atsumaru(id).catch(() => []),
  ]);
  if (main instanceof Error && !extra.length) throw main;
  const chapters = main instanceof Error ? [] : main;
  const have = new Set(chapters.map(item => Number(item.chapter || NaN)));
  const missing = extra.filter(item => !have.has(Number(item.chapter)));
  if (missing.length) {
    chapters.push(...missing);
    chapters.sort((a, b) => Number(b.chapter) - Number(a.chapter)); // newest first, oneshots last
  }
  return { chapters, total: chapters.length };
}

export async function mangaChapter(id) {
  if (isWeebCentralChapter(id) || isAtsumaruChapter(id)) {
    const { mangaId, chapter, urls } = await (isAtsumaruChapter(id) ? atsumaruChapter(id) : weebCentralChapter(id));
    return { mangaId, chapter, pages: urls.length, pageBase: `/api/manga/page/${id}/` };
  }
  assertId(id);
  const [metadata, atHome] = await Promise.all([
    request(`/chapter/${id}`, { 'includes[]': ['manga', 'scanlation_group'] }, 120),
    request(`/at-home/server/${id}`, {}, 480),
  ]);
  const attributes = metadata.data?.attributes || {};
  if (!metadata.data || !atHome.chapter?.hash || attributes.translatedLanguage !== 'en'
    || attributes.externalUrl || attributes.isUnavailable || !(Number(attributes.pages) > 0)) {
    throw problem('This chapter is not available to read.', 404);
  }
  const manga = relationship(metadata.data, 'manga');
  const files = Array.isArray(atHome.chapter.data) ? atHome.chapter.data : [];
  const saved = Array.isArray(atHome.chapter.dataSaver) ? atHome.chapter.dataSaver : [];
  if (!files.length && !saved.length) throw problem('This chapter has no readable pages.', 404);
  return {
    mangaId: manga?.id || '',
    chapter: mapChapter(metadata.data),
    pages: Math.max(files.length, saved.length),
    pageBase: `/api/manga/page/${id}/`,
  };
}

async function pageLocation(id, index, quality) {
  assertId(id);
  if (!['data', 'data-saver'].includes(quality)) throw problem('Unknown page quality.', 400);
  const data = await request(`/at-home/server/${id}`, {}, 480);
  const base = new URL(data.baseUrl);
  const owned = (hostname, suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`);
  if (base.protocol !== 'https:' || (!owned(base.hostname, 'mangadex.org') && !owned(base.hostname, 'mangadex.network'))) {
    throw problem('MangaDex returned an untrusted page server.', 502);
  }
  const files = quality === 'data' ? data.chapter?.data : data.chapter?.dataSaver;
  if (!Array.isArray(files) || index < 1 || index > files.length) throw problem('That manga page does not exist.', 404);
  const file = String(files[index - 1] || '');
  if (!/^[A-Za-z0-9._-]{1,240}$/.test(file)) throw problem('MangaDex returned an invalid page name.', 502);
  base.pathname = `${base.pathname.replace(/\/$/, '')}/${quality}/${data.chapter.hash}/${file}`;
  return base;
}

async function downloadImage(url, source) {
  let response;
  try {
    response = await retry(() => fetch(url, {
      headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(30000),
    }));
  } catch (error) {
    throw problem(`Couldn't reach the ${source} (${error.cause?.code || error.name}).`, 503);
  }
  if (!response.ok) throw problem(`The ${source} answered with status ${response.status}.`, response.status === 404 ? 404 : 502);
  const type = String(response.headers.get('content-type') || '').split(';', 1)[0].toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(type)) throw problem(`The ${source} did not return an image.`, 502);
  const size = Number(response.headers.get('content-length')) || 0;
  if (size > 25 * 1024 * 1024) throw problem('That manga image is too large to load.', 502);
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > 25 * 1024 * 1024) throw problem('That manga image is too large to load.', 502);
  // Some CDNs label JPEG bytes as PNG. Serve the actual payload type so strict
  // WebViews do not reject an otherwise valid reader page.
  let actualType = type;
  if (body.length >= 3 && body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) actualType = 'image/jpeg';
  else if (body.length >= 8 && body.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) actualType = 'image/png';
  else if (body.length >= 12 && body.subarray(0, 4).toString() === 'RIFF' && body.subarray(8, 12).toString() === 'WEBP') actualType = 'image/webp';
  else if (body.length >= 12 && body.subarray(4, 8).toString() === 'ftyp' && ['avif', 'avis'].includes(body.subarray(8, 12).toString())) actualType = 'image/avif';
  return { body, type: actualType };
}

export async function mangaCover(id, file, size = '512') {
  assertId(id);
  if (!validCoverFile(file) || !['256', '512'].includes(String(size))) throw problem('That manga cover link is not valid.', 400);
  return downloadImage(new URL(remoteCover(id, file, Number(size))), 'MangaDex cover server');
}

export async function mangaPage(id, rawIndex, quality = 'data') {
  const index = integer(rawIndex, 1, 1, 2000);
  if (!['data', 'data-saver'].includes(quality)) throw problem('Unknown page quality.', 400);
  const fallback = isWeebCentralChapter(id) || isAtsumaruChapter(id);
  const url = isAtsumaruChapter(id) ? await atsumaruPage(id, index)
    : fallback ? await weebCentralPage(id, index) : await pageLocation(id, index, quality);
  return downloadImage(url, fallback ? 'chapter page server' : 'MangaDex page server');
}
