import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browseManga, mapManga, mangaChapters, mangaChapter, mangaCover, mangaDetails, mangaPage, mangaTags } from './manga.js';

const realFetch = globalThis.fetch;
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const json = body => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const html = body => new Response(body, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
const sourceId = n => String(n).padStart(26, '0');

function useFetch(t, handler) {
  globalThis.fetch = handler;
  t.after(() => { globalThis.fetch = realFetch; });
}

const mangaItem = (id, title = 'Test manga') => ({
  id,
  attributes: {
    title: { en: title }, altTitles: [], description: { en: 'A description' }, status: 'ongoing', year: 2024,
    lastChapter: '12', contentRating: 'safe', tags: [],
  },
  relationships: [{ type: 'cover_art', attributes: { fileName: 'cover.jpg' } }],
});

test('catalogue maps MangaDex titles and keeps search parameters manga-specific', async t => {
  let requested;
  useFetch(t, async url => {
    requested = new URL(url);
    return json({ result: 'ok', data: [mangaItem(uuid(1))], total: 49, offset: 24, limit: 24 });
  });
  const result = await browseManga(new URLSearchParams('search=Test&page=2&limit=24'));
  assert.equal(requested.origin, 'https://api.mangadex.org');
  assert.equal(requested.pathname, '/manga');
  assert.equal(requested.searchParams.get('title'), 'Test');
  assert.equal(requested.searchParams.get('offset'), '24');
  assert.equal(requested.searchParams.has('type'), false);
  assert.deepEqual(requested.searchParams.getAll('contentRating[]'), ['safe', 'suggestive']);
  assert.equal(result.media[0].title, 'Test manga');
  assert.equal(result.media[0].cover, `/api/manga/cover/${uuid(1)}/512/cover.jpg`);
  assert.equal(result.media[0].coverSmall, `/api/manga/cover/${uuid(1)}/256/cover.jpg`);
  assert.match(result.media[0].coverExternal, /^https:\/\/uploads\.mangadex\.org\/covers\//);
  assert.equal(result.pageInfo.hasNextPage, true);
  assert.equal(result.pageInfo.next, 3);
});

test('the tag filter asks MangaDex for every picked tag and refuses unknown ones', async t => {
  let requested;
  useFetch(t, async url => {
    if (new URL(url).pathname === '/manga/tag') {
      return json({ result: 'ok', data: ['Romance', 'Action', 'Loli'].map((en, n) => ({ id: uuid(70 + n), attributes: { name: { en } } })) });
    }
    requested = new URL(url);
    return json({ result: 'ok', data: [], total: 0 });
  });
  assert.deepEqual(await mangaTags(), { tags: ['Action', 'Romance'] });
  await browseManga(new URLSearchParams('tag=Action,Romance'));
  assert.deepEqual(requested.searchParams.getAll('includedTags[]'), [uuid(71), uuid(70)]);
  await assert.rejects(browseManga(new URLSearchParams('tag=Nope')), { status: 400 });
});

test('English display titles keep an existing English title and otherwise use the English alternative', () => {
  const original = mangaItem(uuid(10), 'English original');
  original.attributes.altTitles = [{ en: 'A different alternative' }];
  assert.equal(mapManga(original).title, 'English original');
  original.attributes.title = { 'ja-ro': 'Romanized title' };
  assert.equal(mapManga(original).title, 'A different alternative');
  assert.equal(mapManga(original).altTitle, 'Romanized title');
});

test('direct details stay within the safe and suggestive catalogue', async t => {
  const id = uuid(11);
  useFetch(t, async () => {
    const item = mangaItem(id);
    item.attributes.contentRating = 'pornographic';
    return json({ result: 'ok', data: item });
  });
  await assert.rejects(mangaDetails(id), error => error.status === 404);
});

test('manga ids are validated before any upstream request', async t => {
  let calls = 0;
  useFetch(t, async () => { calls++; return json({}); });
  await assert.rejects(mangaDetails('../secret'), error => error.status === 400);
  await assert.rejects(mangaChapters('1'), error => error.status === 400);
  await assert.rejects(mangaChapter('not-a-chapter'), error => error.status === 400);
  await assert.rejects(mangaChapter('wc-not-a-chapter'), error => error.status === 400);
  await assert.rejects(mangaPage('wc-not-a-chapter', 1), error => error.status === 400);
  assert.equal(calls, 0);
});

test('chapter feeds omit external, unavailable, and page-less releases', async t => {
  const id = uuid(2);
  useFetch(t, async url => {
    const requested = new URL(url);
    assert.equal(requested.pathname, `/manga/${id}/feed`);
    assert.deepEqual(requested.searchParams.getAll('translatedLanguage[]'), ['en']);
    const chapter = (chapterId, pages, extra = {}) => ({
      id: chapterId,
      attributes: { chapter: '1', pages, translatedLanguage: 'en', ...extra },
      relationships: [],
    });
    return json({
      result: 'ok', total: 4,
      data: [
        chapter(uuid(21), 20),
        chapter(uuid(22), 20, { externalUrl: 'https://publisher.example/chapter' }),
        chapter(uuid(23), 20, { isUnavailable: true }),
        chapter(uuid(24), 0),
      ],
    });
  });
  const result = await mangaChapters(id);
  assert.deepEqual(result.chapters.map(chapter => chapter.id), [uuid(21)]);
  assert.equal(result.total, 1);
});

test('external-only titles do not expose outbound publisher chapters when no hosted fallback matches', async t => {
  const id = uuid(25);
  useFetch(t, async url => {
    const requested = new URL(url);
    if (requested.hostname === 'weebcentral.com') return html('');
    if (requested.pathname === `/manga/${id}`) return json({ result: 'ok', data: mangaItem(id) });
    return json({
      result: 'ok', total: 2,
      data: [15, 14].map(chapter => ({
        id: uuid(250 + chapter),
        attributes: {
          chapter: String(chapter), pages: 0, translatedLanguage: 'en',
          externalUrl: `https://www.webnovel.com/comic/example/${chapter}`,
        },
        relationships: [],
      })),
    });
  });
  const result = await mangaChapters(id);
  assert.equal(result.total, 0);
  assert.deepEqual(result.chapters, []);
});

test('hosted chapters remain local when external releases share the feed', async t => {
  const id = uuid(26);
  useFetch(t, async () => json({
    result: 'ok', total: 2,
    data: [{
      id: uuid(261), attributes: { chapter: '1', pages: 20, translatedLanguage: 'en' }, relationships: [],
    }, {
      id: uuid(262), attributes: { chapter: '1', pages: 0, translatedLanguage: 'en', externalUrl: 'https://publisher.example/chapter/1' }, relationships: [],
    }],
  }));
  const result = await mangaChapters(id);
  assert.deepEqual(result.chapters.map(chapter => chapter.id), [uuid(261)]);
  assert.equal('externalUrl' in result.chapters[0], false);
});

test('an empty hosted feed recovers exact-title chapters and corrects mislabeled JPEG pages', async t => {
  const id = uuid(27);
  const series = sourceId(100);
  const newest = sourceId(101);
  const oldest = sourceId(102);
  const oldestPublicId = `wc-${id.replaceAll('-', '')}-${oldest}`;
  let wrongSeriesRequested = false;
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  useFetch(t, async url => {
    const requested = new URL(url);
    if (requested.hostname === 'api.mangadex.org') {
      if (requested.pathname === `/manga/${id}`) return json({ result: 'ok', data: mangaItem(id, 'Solo Leveling') });
      assert.equal(requested.pathname, `/manga/${id}/feed`);
      return json({ result: 'ok', total: 0, data: [] });
    }
    if (requested.hostname === 'weebcentral.com') {
      if (requested.pathname === '/search/data') return html(`<article>
        <a href="https://weebcentral.com/series/${sourceId(999)}/Solo-Leveling-Volume" class="line-clamp-1 link">Solo Leveling (Volume)</a>
        <a href="https://weebcentral.com/series/${series}/Solo-Leveling" class="line-clamp-1 link">Solo Leveling</a>
        </article>`);
      if (requested.pathname === `/series/${sourceId(999)}/full-chapter-list`) wrongSeriesRequested = true;
      if (requested.pathname === `/series/${series}/full-chapter-list`) return html(`
        <a href="/chapters/${newest}"><span class="">Chapter 200</span><time datetime="2026-01-02T00:00:00Z"></time></a>
        <a href="/chapters/${oldest}"><span class="">Chapter 0</span><time datetime="2026-01-01T00:00:00Z"></time></a>`);
      if (requested.pathname === `/chapters/${oldest}/images`) return html(`
        <img src="https://hot.planeptune.us/manga/Solo-Leveling/0000-001.png" alt="Page 1">
        <img src="https://scans.lastation.us/manga/Solo-Leveling/0000-002.png" alt="Page 2">`);
    }
    if (['hot.planeptune.us', 'scans.lastation.us'].includes(requested.hostname)) {
      assert.match(requested.pathname, /^\/manga\/Solo-Leveling\/0000-00[12]\.png$/);
      return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  const feed = await mangaChapters(id);
  assert.equal(feed.total, 2);
  assert.equal(feed.chapters[0].chapter, '200');
  assert.equal(feed.chapters[1].id, oldestPublicId);
  assert.equal(wrongSeriesRequested, false);
  const chapter = await mangaChapter(oldestPublicId);
  assert.equal(chapter.mangaId, id);
  assert.equal(chapter.chapter.chapter, '0');
  assert.equal(chapter.pages, 2);
  assert.equal(JSON.stringify(chapter).includes('hot.planeptune.us'), false);
  const image = await mangaPage(oldestPublicId, 1);
  assert.equal(image.type, 'image/jpeg');
  assert.deepEqual(image.body, Buffer.from(bytes));
  const officialImage = await mangaPage(oldestPublicId, 2);
  assert.equal(officialImage.type, 'image/jpeg');
  assert.deepEqual(officialImage.body, Buffer.from(bytes));
});

test('fallback uses aliases without mixing numbered release families', async t => {
  const id = uuid(28);
  const series = sourceId(200);
  useFetch(t, async url => {
    const requested = new URL(url);
    if (requested.hostname === 'api.mangadex.org') {
      if (requested.pathname === `/manga/${id}`) {
        const item = mangaItem(id, 'One-Punch Man');
        item.attributes.title = { 'ja-ro': 'Wanpanman' };
        item.attributes.altTitles = [{ en: 'One-Punch Man' }];
        return json({ result: 'ok', data: item });
      }
      return json({ result: 'ok', total: 0, data: [] });
    }
    if (requested.pathname === '/search/data') {
      if (requested.searchParams.get('text') === 'One-Punch Man') return html('');
      return html(`<article><a href="https://weebcentral.com/series/${series}/Onepunch-Man" class="line-clamp-1">One-Punch Man</a></article>`);
    }
    assert.equal(requested.pathname, `/series/${series}/full-chapter-list`);
    return html(`
      <a href="/chapters/${sourceId(201)}"><span>Mag Version 244</span></a>
      <a href="/chapters/${sourceId(202)}"><span>Punch 2</span></a>
      <a href="/chapters/${sourceId(203)}"><span>Punch 1</span></a>
      <a href="/chapters/${sourceId(204)}"><span>Official Scans 239</span></a>`);
  });
  const feed = await mangaChapters(id);
  assert.deepEqual(feed.chapters.map(chapter => chapter.chapter), ['2', '1']);
  assert.equal(feed.chapters.every(chapter => chapter.id.startsWith(`wc-${id.replaceAll('-', '')}-`)), true);
});

test('a hosted fallback reader link works without a previously cached chapter feed', async t => {
  const mangaId = uuid(29);
  const source = sourceId(300);
  const id = `wc-${mangaId.replaceAll('-', '')}-${source}`;
  useFetch(t, async url => {
    const requested = new URL(url);
    assert.equal(requested.hostname, 'weebcentral.com');
    if (requested.pathname === `/chapters/${source}`) return html('<title>Episode 12 | Example | Weeb Central</title>');
    assert.equal(requested.pathname, `/chapters/${source}/images`);
    return html('<img src="https://hot.planeptune.us/manga/example/001.png" alt="Page 1">');
  });
  const chapter = await mangaChapter(id);
  assert.equal(chapter.mangaId, mangaId);
  assert.equal(chapter.chapter.chapter, '12');
  assert.equal(chapter.pages, 1);
  assert.equal(chapter.pageBase, `/api/manga/page/${id}/`);
});

test('fallback transport failures are errors rather than a false empty chapter list', async t => {
  const id = uuid(270);
  useFetch(t, async url => {
    const requested = new URL(url);
    if (requested.hostname === 'weebcentral.com') throw new TypeError('fetch failed');
    if (requested.pathname === `/manga/${id}`) return json({ result: 'ok', data: mangaItem(id, 'Network test') });
    return json({ result: 'ok', total: 0, data: [] });
  });
  await assert.rejects(mangaChapters(id), error => error.status === 503 && /reach the chapter service/.test(error.message));
});

test('fallback page URLs fail closed on an unexpected image host', async t => {
  const mangaId = uuid(271);
  const source = sourceId(400);
  const id = `wc-${mangaId.replaceAll('-', '')}-${source}`;
  let calls = 0;
  useFetch(t, async url => {
    calls++;
    assert.equal(new URL(url).hostname, 'weebcentral.com');
    return html('<img src="https://images.example.com/page.png" alt="Page 1">');
  });
  await assert.rejects(mangaPage(id, 1), error => error.status === 502 && /untrusted page server/.test(error.message));
  assert.equal(calls, 1);
});

test('chapter metadata exposes only local page routes', async t => {
  const id = uuid(3);
  const mangaId = uuid(30);
  useFetch(t, async url => {
    const path = new URL(url).pathname;
    if (path === `/chapter/${id}`) return json({
      result: 'ok',
      data: { id, attributes: { chapter: '2', pages: 2, translatedLanguage: 'en' }, relationships: [{ id: mangaId, type: 'manga' }] },
    });
    assert.equal(path, `/at-home/server/${id}`);
    return json({ result: 'ok', baseUrl: 'https://node.mangadex.network', chapter: { hash: 'hash', data: ['one.jpg', 'two.jpg'], dataSaver: ['one.jpg', 'two.jpg'] } });
  });
  const result = await mangaChapter(id);
  assert.equal(result.mangaId, mangaId);
  assert.equal(result.pages, 2);
  assert.equal(result.pageBase, `/api/manga/page/${id}/`);
});

test('chapter routes reject non-English releases even with a direct link', async t => {
  const id = uuid(31);
  const mangaId = uuid(32);
  useFetch(t, async url => {
    const path = new URL(url).pathname;
    if (path === `/chapter/${id}`) return json({
      result: 'ok',
      data: { id, attributes: { chapter: '2', pages: 2, translatedLanguage: 'ja' }, relationships: [{ id: mangaId, type: 'manga' }] },
    });
    return json({ result: 'ok', baseUrl: 'https://node.mangadex.network', chapter: { hash: 'hash', data: ['one.jpg'], dataSaver: ['one.jpg'] } });
  });
  await assert.rejects(mangaChapter(id), error => error.status === 404);
});

test('cover proxy validates its path and returns a same-origin-safe image', async t => {
  const id = uuid(40);
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  let calls = 0;
  useFetch(t, async url => {
    calls++;
    const parsed = new URL(url);
    assert.equal(parsed.origin, 'https://uploads.mangadex.org');
    assert.equal(parsed.pathname, `/covers/${id}/cover.jpg.256.jpg`);
    return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(bytes.length) } });
  });
  await assert.rejects(mangaCover(id, '../secret', '256'), error => error.status === 400);
  assert.equal(calls, 0);
  const result = await mangaCover(id, 'cover.jpg', '256');
  assert.equal(calls, 1);
  assert.equal(result.type, 'image/jpeg');
  assert.deepEqual(result.body, Buffer.from(bytes));
});

test('page proxy rejects an untrusted at-home host', async t => {
  const id = uuid(4);
  useFetch(t, async () => json({
    result: 'ok', baseUrl: 'https://images.example.com', chapter: { hash: 'hash', data: ['one.jpg'], dataSaver: ['one.jpg'] },
  }));
  await assert.rejects(mangaPage(id, 1), error => error.status === 502 && /untrusted/.test(error.message));
});

test('page proxy returns a validated image from a MangaDex host', async t => {
  const id = uuid(5);
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  useFetch(t, async url => {
    const parsed = new URL(url);
    if (parsed.hostname === 'api.mangadex.org') return json({
      result: 'ok', baseUrl: 'https://node.mangadex.network', chapter: { hash: 'hash', data: ['full.jpg'], dataSaver: ['small.jpg'] },
    });
    assert.equal(parsed.hostname, 'node.mangadex.network');
    assert.equal(parsed.pathname, '/data-saver/hash/small.jpg');
    return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/jpeg', 'Content-Length': String(bytes.length) } });
  });
  const result = await mangaPage(id, 1, 'data-saver');
  assert.equal(result.type, 'image/jpeg');
  assert.deepEqual(result.body, Buffer.from(bytes));
});

test('chapters MangaDex lacks come from Atsumaru, one release each, and can be read', async t => {
  const id = uuid(60);
  const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
  useFetch(t, async url => {
    const requested = new URL(url);
    if (requested.hostname === 'api.mangadex.org') {
      if (requested.pathname === `/manga/${id}`) return json({ result: 'ok', data: mangaItem(id, 'Gap Manga') });
      return json({ result: 'ok', total: 2, data: ['3', '1'].map((chapter, i) => ({ id: uuid(61 + i), attributes: { chapter, pages: 9, translatedLanguage: 'en' }, relationships: [] })) });
    }
    if (requested.hostname === 'cdn.atsu.moe') return new Response(bytes, { status: 200, headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(requested.origin, 'https://atsu.moe');
    if (requested.pathname.startsWith('/collections/')) return json({ hits: [
      { document: { id: 'other', title: 'Gap Manga Gaiden', medium: 'Comic' } },
      { document: { id: 'a-b', title: 'Gap Manga', medium: 'Comic' } }] });
    if (requested.pathname === '/api/manga/allChapters') {
      assert.equal(requested.searchParams.get('mangaId'), 'a-b');
      return json({ chapters: [{ id: 'small', scanlationMangaId: 's', number: 2 }, { id: 'c-2', scanlationMangaId: 'big', number: 2, title: 'Chapter 2: Middle' },
        { id: 'c-1', scanlationMangaId: 'big', number: 1 }, { id: 'c-4', scanlationMangaId: 'big', number: 4 }] });
    }
    assert.equal(requested.searchParams.get('chapterId'), 'c-2');
    return json({ readChapter: { id: 'c-2', number: 2, pages: [{ image: '/static/pages/c-2/one.avif' }] } });
  });
  const { chapters } = await mangaChapters(id);
  assert.deepEqual(chapters.map(item => item.chapter), ['4', '3', '2', '1']);
  assert.equal(chapters[3].id, uuid(62));
  assert.equal(chapters[2].title, 'Middle');
  const chapter = await mangaChapter(chapters[2].id);
  assert.equal(chapter.mangaId, id);
  assert.equal((await mangaPage(chapters[2].id, 1)).type, 'image/jpeg');
  assert.equal((await mangaChapters(id, 'mangadex')).total, 2);
  assert.equal((await mangaChapters(id, 'atsumaru')).total, 3);
  await assert.rejects(mangaChapters(id, 'constructor'), error => error.status === 400);
  await assert.rejects(mangaChapter('at-nope'), error => error.status === 400);
});

test('a dropped MangaDex connection is tried again, a timeout is not', async t => {
  const dropped = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_SOCKET' } });
  let calls = 0;
  useFetch(t, async () => {
    if (++calls < 3) throw dropped();
    return json({ result: 'ok', data: [mangaItem(uuid(1))], total: 1, offset: 0, limit: 24 });
  });
  assert.equal((await browseManga(new URLSearchParams('search=Dropped'))).media.length, 1);
  assert.equal(calls, 3);
  calls = 0;
  useFetch(t, async () => { calls++; throw new DOMException('late', 'TimeoutError'); });
  await assert.rejects(browseManga(new URLSearchParams('search=Late')), /TimeoutError/);
  assert.equal(calls, 1);
});
