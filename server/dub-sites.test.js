import test from 'node:test';
import assert from 'node:assert/strict';
import { frenchDub, frenchStart, italianDub, italianPages, russianDub, spanishDate, spanishDub } from './dub-sites.js';

const show = (english, more = {}) => ({ id: 7, idMal: 70, format: 'TV', episodes: 12, title: { english }, startDate: { year: 2020, month: 10, day: 3 }, ...more });
const after = (english, node, more) => show(english, { relations: { edges: [{ relationType: 'PREQUEL', node: { type: 'ANIME', format: 'TV', ...node } }] }, ...more });

function site(t, pages) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async url => {
    asked.push(url);
    const hit = Object.keys(pages).find(key => url.includes(key));
    return new Response(hit ? pages[hit] : '', { status: hit ? 200 : 404 });
  });
  return asked;
}

test('Spanish: the first air date picks the season, and Latin American comes first', async t => {
  const page = (slug, day) => `<span>Estreno: ${day}</span><a href="https://latanime.org/ver/${slug}-episodio-2">`;
  const link = s => `<a href="https://latanime.org/anime/${s}">`;
  const asked = site(t, {
    '/buscar?q=Hero': ['hero-castellano', 'hero-s2-latino', 'hero-latino'].map(link).join(''),
    '/anime/hero-s2-latino': page('hero-s2-latino', '06 de Julio de 2023'),
    '/anime/hero-latino': page('hero-latino', '03 de Octubre de 2020'),
    '/anime/hero-castellano': page('hero-castellano', '03 de Octubre de 2020'),
    '/ver/hero-latino-episodio-2': ['https://other.example/e/1', 'https://www.mp4upload.com/embed-abc.html'].map(u => `<a data-player="${Buffer.from(u).toString('base64')}">`).join(''),
    'mp4upload.com/embed-abc': 'src: "https://a3.mp4upload.com:183/d/xyz/video.mp4"',
  });
  assert.equal(spanishDate(page('x', '03 de Octubre de 2020')), Date.UTC(2020, 9, 3));
  assert.deepEqual(await spanishDub(show('Hero'), 2), { url: 'https://a3.mp4upload.com:183/d/xyz/video.mp4', referer: 'https://www.mp4upload.com/', server: 'Mp4upload', mp4: true });
  assert.ok(!asked.some(u => u.includes('/ver/hero-s2')));
  assert.equal(await spanishDub(show('Hero'), 3), null); // not listed
  assert.equal(await spanishDub(show('Hero', { startDate: { year: 2021 } }), 2), null);
});

test('Italian: the show id has to be ours, and the video has to be the Italian one', async t => {
  const data = props => `<div data-page="${JSON.stringify({ props }).replace(/"/g, '&quot;')}">`;
  const videos = [{ id: 51, language: 'jpn' }, { id: 52, language: 'ita' }];
  site(t, {
    'sitemaps/anime-1.xml': '<loc>https://animeunity.cv/anime/1-heros-tale</loc><loc>https://animeunity.cv/anime/2-heros-tale-2</loc><loc>https://animeunity.cv/anime/3-heroine</loc>',
    '/anime/2-heros-tale-2/52': data({ video: videos[1], embedUrl: 'https://vixcloud.cc/embed/9?token=a' }),
    '/anime/2-heros-tale-2': data({ anime: { anilist_id: 7 }, loadedEpisodes: { episodes: [{ number: '1', videos }, { number: '2', videos: [videos[0]] }] } }),
    '/anime/1-heros-tale': data({ anime: { anilist_id: 6 } }),
    'vixcloud.cc/embed/9': "window.masterPlaylist = { params: { 'token': 'tok', 'expires': '99', }, url: 'https://vixcloud.cc/playlist/9', } window.canPlayFHD = true",
  });
  const ours = show("Hero's Tale Season 2");
  assert.deepEqual(italianPages('/anime/1-heros-tale< /anime/3-heroine<', ours), ['1-heros-tale']);
  assert.equal((await italianDub(ours, 1)).url, 'https://vixcloud.cc/playlist/9?token=tok&expires=99&h=1');
  assert.equal(await italianDub(ours, 2), null); // only in Japanese
  assert.equal(await italianDub(show("Hero's Tale", { id: 8 }), 1), null);
});

test('French: a first season needs its year, a later one its number and length', () => {
  assert.equal(frenchStart(show('Hero'), 25, 2020), 0);
  assert.equal(frenchStart(show('Hero: Junior High'), 25, 2013), -1); // a spin-off
  assert.equal(frenchStart(after('Hero Season 2', { episodes: 12 }), 12, 2018), 0);
  assert.equal(frenchStart(after('Hero Season 2', { episodes: 12 }), 24, 2018), -1);
  assert.equal(frenchStart(after('Hero Season 2 Part 2', { episodes: 12 }), 24, 2018), 12);
  assert.equal(frenchStart(after('Hero: The Last Arc', { episodes: 12 }), 12, 2018), -1); // which season?
});

test('French: only the Vidmoly player is opened', async t => {
  const list = n => `[${Array.from({ length: 12 }, (_, i) => `"lien:${n + i}"`)},]`;
  const asked = site(t, {
    'defaut/fetch.php': '<a href="https://anime-sama.tv/catalogue/hero/" class="asn-search-result"><h3 class="asn-search-result-title"><mark>Hero</mark></h3><p class="asn-search-meta">Anime · 2020</p>',
    'saison1/vostfr/': `var eps1 = ${list(100)};`,
    'saison1/vf/': `var eps1 = ${list(200)};\nvar eps2 = ${list(300)};\nepsMeta = {"201":["other.example"],"301":["ansembed.net"]};epsJeton = "1.2.ab";`,
    'lien.php?j=1.2.ab&l=301': '{"u":"https:\\/\\/ansembed.net\\/embed-a.html"}',
    'ansembed.net/embed-a': 'file:"https://cdn.example.com/master.m3u8?t=1"',
  });
  assert.deepEqual(await frenchDub(show('Hero'), 2), { url: 'https://cdn.example.com/master.m3u8?t=1', referer: 'https://ansembed.net/', server: 'Vidmoly' });
  assert.ok(!asked.some(u => u.includes('l=201')));
});

test('Russian: the release with our MyAnimeList id', async t => {
  site(t, {
    'search/releases': JSON.stringify([{ id: 1, mal: { id: 69 } }, { id: 2, mal: { id: 70 } }]),
    'anime/releases/2': JSON.stringify({ episodes: [{ ordinal: 1, hls_720: 'https://cache.libria.fun/1.m3u8', hls_480: 'https://cache.libria.fun/2.m3u8' }] }),
  });
  const found = await russianDub(show('Hero'), 1);
  assert.equal(found.url, 'https://cache.libria.fun/1.m3u8');
  assert.deepEqual(found.qualities.map(q => q.height), [720, 480]);
  assert.equal(await russianDub(show('Hero'), 2), null);
  assert.equal(await russianDub(show('Hero', { idMal: 71 }), 1), null);
});
