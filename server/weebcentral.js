// Hosted English chapters for MangaDex titles whose own feed has no readable
// pages. Public Koma IDs identify the manga and chapter; upstream URLs stay here.
const ORIGIN = 'https://weebcentral.com';
// It spreads chapters over several servers of these three domains, and adds new ones.
const IMAGE_HOSTS = /\.(?:planeptune|lowee|lastation)\.us$/;
const USER_AGENT = 'Koma/1.10.2 (https://github.com/Braedennn/Koma-Stream)';
const ULID = '[0-9A-HJKMNP-TV-Z]{26}';
const SOURCE_ID = new RegExp(`^${ULID}$`, 'i');
const CHAPTER_ID = new RegExp(`^wc-([0-9a-f]{32})-(${ULID})$`, 'i');
const cache = new Map();
const chapterMetadata = new Map();

function problem(message, status = 502, retryAfter = 0) {
  return Object.assign(new Error(message), { status, retryAfter });
}

async function request(path, ttl = 300) {
  const url = new URL(path, ORIGIN).href;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttl * 1000) return hit.promise;
  if (hit) cache.delete(url);
  const promise = (async () => {
    let response;
    try {
      response = await fetch(url, {
        headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(20000),
      });
    } catch (error) {
      throw problem(`Couldn't reach the chapter service (${error.cause?.code || error.name}).`, 503);
    }
    const retryAfter = Number(response.headers.get('retry-after')) || 0;
    if (!response.ok) throw problem(`The chapter service answered with status ${response.status}.`, response.status === 404 ? 404 : response.status === 429 ? 429 : 502, retryAfter);
    const size = Number(response.headers.get('content-length')) || 0;
    if (size > 8 * 1024 * 1024) throw problem('The chapter service returned too much data.', 502);
    const html = await response.text();
    if (html.length > 8 * 1024 * 1024) throw problem('The chapter service returned too much data.', 502);
    return html;
  })();
  if (cache.size >= 100) cache.delete(cache.keys().next().value);
  cache.set(url, { at: Date.now(), promise });
  promise.catch(() => cache.delete(url));
  return promise;
}

function decodeHtml(value) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return String(value || '').replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (entity, decimal, hexadecimal, name) => {
    if (decimal) return String.fromCodePoint(Math.min(0x10ffff, Number(decimal)));
    if (hexadecimal) return String.fromCodePoint(Math.min(0x10ffff, Number.parseInt(hexadecimal, 16)));
    return named[name.toLowerCase()] ?? entity;
  });
}

function attributes(source) {
  const result = {};
  for (const match of String(source || '').matchAll(/([:\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    result[match[1].toLowerCase()] = decodeHtml(match[2] ?? match[3] ?? '');
  }
  return result;
}

const text = html => decodeHtml(String(html || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const anchors = html => [...String(html || '').matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)]
  .map(match => ({ attributes: attributes(match[1]), html: match[2] }));
export const normalizeTitle = title => String(title || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
const releaseNumber = label => String(label || '').match(/\b(?:Chapter|Episode|Punch|Mag Version|Official Scans)\s+(\d+(?:\.\d+)?)\b/i)?.[1] || '';
const releaseKind = label => String(label || '').match(/\b(Chapter|Episode|Punch|Mag Version|Official Scans)\s+\d+(?:\.\d+)?\b/i)?.[1]?.toLowerCase() || '';

async function search(title) {
  const query = new URLSearchParams({
    text: title,
    sort: 'Best Match',
    order: 'Descending',
    official: 'Any',
    display_mode: 'Full Display',
  });
  const html = await request(`/search/data?${query}`, 6 * 3600);
  const results = [];
  for (const anchor of anchors(html)) {
    if (!/\bline-clamp-1\b/.test(anchor.attributes.class || '')) continue;
    let url;
    try { url = new URL(anchor.attributes.href || '', ORIGIN); } catch { continue; }
    const match = url.origin === ORIGIN ? url.pathname.match(new RegExp(`^/series/(${ULID})(?:/|$)`, 'i')) : null;
    const name = text(anchor.html);
    if (!match || !name || results.some(result => result.id === match[1])) continue;
    results.push({ id: match[1].toUpperCase(), title: name });
  }
  if (!results.length && /<article\b/i.test(html)) throw problem('The chapter service returned an unreadable title list.', 502);
  return results;
}

function publicId(mangaId, sourceId) {
  return `wc-${mangaId.replace(/-/g, '')}-${sourceId}`;
}

function rememberChapter(chapter) {
  chapterMetadata.delete(chapter.id);
  chapterMetadata.set(chapter.id, chapter);
  if (chapterMetadata.size > 4000) chapterMetadata.delete(chapterMetadata.keys().next().value);
  return chapter;
}

export const isWeebCentralChapter = id => String(id || '').startsWith('wc-');

function parseChapterId(id) {
  const match = CHAPTER_ID.exec(String(id || ''));
  if (!match) throw problem('That manga chapter link is not valid.', 400);
  const hex = match[1].toLowerCase();
  return {
    mangaId: `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
    sourceId: match[2].toUpperCase(),
  };
}

export async function weebCentralChapters(manga) {
  const titles = [...new Set([manga.title, manga.altTitle, ...(manga.aliases || [])]
    .map(title => String(title || '').trim()).filter(Boolean))];
  const wanted = new Set(titles.map(normalizeTitle).filter(Boolean));
  const queries = [...new Set(titles.flatMap(title => [title, title.replace(/\bo\b/gi, 'wo').replace(/\bha\b/gi, 'wa')]))];
  let series = null;
  for (const query of queries) {
    series = (await search(query)).find(result => wanted.has(normalizeTitle(result.title))) || null;
    if (series) break;
  }
  if (!series) {
    const keywords = [...new Set(titles.flatMap(title => title.match(/[A-Za-z]{5,}/g) || []))]
      .sort((a, b) => b.length - a.length).slice(0, 3);
    for (const keyword of keywords) {
      series = (await search(keyword)).find(result => wanted.has(normalizeTitle(result.title))) || null;
      if (series) break;
    }
  }
  if (!series) return [];
  const html = await request(`/series/${series.id}/full-chapter-list`, 300);
  const releases = new Map();
  for (const anchor of anchors(html)) {
    let url;
    try { url = new URL(anchor.attributes.href || '', ORIGIN); } catch { continue; }
    const match = url.origin === ORIGIN ? url.pathname.match(new RegExp(`^/chapters/(${ULID})/?$`, 'i')) : null;
    const label = match ? text(anchor.html) : '';
    const number = releaseNumber(label);
    const kind = releaseKind(label);
    if (!number || !kind) continue;
    const id = publicId(manga.id, match[1].toUpperCase());
    const chapter = {
      id,
      chapter: number,
      volume: '',
      title: '',
      pages: 0,
      publishAt: anchor.html.match(/<time\b[^>]*\bdatetime="([^"]+)"/i)?.[1] || '',
      group: '',
      language: 'en',
    };
    const group = releases.get(kind) || [];
    if (!group.some(item => item.id === id)) group.push(rememberChapter(chapter));
    releases.set(kind, group);
  }
  if (!releases.size && html.trim()) throw problem('The chapter service returned an unreadable chapter list.', 502);
  const priority = ['chapter', 'episode', 'punch', 'official scans', 'mag version'];
  const chapters = [...releases.entries()].sort((a, b) => b[1].length - a[1].length
    || priority.indexOf(a[0]) - priority.indexOf(b[0]))[0]?.[1] || [];
  return chapters.sort((a, b) => Number(b.chapter) - Number(a.chapter));
}

async function pageUrls(sourceId) {
  if (!SOURCE_ID.test(sourceId)) throw problem('That manga chapter link is not valid.', 400);
  const html = await request(`/chapters/${sourceId}/images?is_prev=False&current_page=1&reading_style=long_strip`, 480);
  const urls = [];
  for (const match of html.matchAll(/<img\b([^>]*)>/gi)) {
    const image = attributes(match[1]);
    if (!/^Page\s+\d+$/i.test(image.alt || '')) continue;
    let url;
    try { url = new URL(image.src || ''); } catch { throw problem('The chapter service returned an invalid page address.', 502); }
    if (url.protocol !== 'https:' || !IMAGE_HOSTS.test(url.hostname) || url.username || url.password) {
      throw problem('The chapter service returned an untrusted page server.', 502);
    }
    urls.push(url);
  }
  if (!urls.length) throw problem('This chapter has no readable pages.', 404);
  return urls;
}

export async function weebCentralChapter(id) {
  const { mangaId, sourceId } = parseChapterId(id);
  const saved = chapterMetadata.get(id);
  const [urls, html] = await Promise.all([
    pageUrls(sourceId),
    saved ? Promise.resolve('') : request(`/chapters/${sourceId}`, 480),
  ]);
  const number = saved?.chapter || releaseNumber(text(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1]));
  if (!number) throw problem('The chapter service returned unreadable chapter metadata.', 502);
  const chapter = rememberChapter({ ...(saved || {
    id, chapter: number, volume: '', title: '', publishAt: '', group: '', language: 'en',
  }), pages: urls.length });
  return { mangaId, chapter, urls };
}

export async function weebCentralPage(id, index) {
  const { sourceId } = parseChapterId(id);
  const urls = await pageUrls(sourceId);
  if (index < 1 || index > urls.length) throw problem('That manga page does not exist.', 404);
  return urls[index - 1];
}
