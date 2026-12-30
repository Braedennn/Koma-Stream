import test from 'node:test';
import assert from 'node:assert/strict';
import { germanDub, parseShows, partStart, pickShow } from './aniworld.js';

const eps = (...titles) => titles.map((title, i) => ({ num: i + 1, title }));
const list = `<li data-search="attack on titan, l&#039;attaque des titans, shingeki no kyojin"> <a href="/anime/attack-on-titan">Attack on Titan</a></li>
  <li data-search="attack on titan junior high"> <a href="/anime/attack-on-titan-junior-high">Attack on Titan: Junior High</a></li>`;

test('a later season finds its franchise, and a spin-off keeps its own page', () => {
  const shows = parseShows(list);
  assert.equal(pickShow(shows, { english: 'Attack on Titan Season 3 Part 2' }), 'attack-on-titan');
  assert.equal(pickShow(shows, { romaji: 'Shingeki no Kyojin: The Final Season' }), 'attack-on-titan');
  assert.equal(pickShow(shows, { english: 'Attack on Titan: Junior High' }), 'attack-on-titan-junior-high');
  assert.equal(pickShow(shows, { english: 'Attack of the Clones' }), null);
});

test('a part starts where its titles line up', () => {
  const site = eps('One', 'Two', 'Three', 'Four', 'Five', 'Six');
  assert.equal(partStart(eps('Four', 'Five', 'Six'), site), 3);
  // One missing title shifts the later names; the numbers are still right.
  assert.equal(partStart(eps('One', 'Two', 'Three', 'Four', 'Six'), site), 0);
  assert.equal(partStart(eps('Other', 'Names', 'Here'), site), -1);
  assert.equal(partStart(eps('Episode 1', 'Episode 2', 'Episode 3'), eps('Episode 1', 'Episode 2', 'Episode 3')), -1);
  assert.equal(partStart([], site), -1);
  assert.equal(partStart(eps('Guts × And × Courage', 'To You, 2,000 Years in the Future', 'A Dim Light Amid Despair'),
    eps('Pilot', 'Guts x And x Courage', 'To You, in 2000 Years', 'A Dim Light Amid Despair')), 1);
});

test('an episode plays only from its German Vidmoly link, and never past a bot check', async t => {
  const row = (s, e, title) => `<tr class="episode-row " onclick="window.location='/anime/attack-on-titan/staffel-${s}/episode-${e}'"><span class="episode-title-eng" title="${title}">`;
  const link = (host, key) => `<button data-play-url="/r?t=${host}-${key}&amp;x=1" data-provider-name="${host}" data-track-key="${key}">`;
  let gate = 'none', asked = [];
  const pages = {
    '/animes': () => list,
    '/anime/attack-on-titan': () => '<a href="/anime/attack-on-titan/staffel-0"><a href="/anime/attack-on-titan/staffel-2"><a href="/anime/attack-on-titan/staffel-1">',
    '/anime/attack-on-titan/staffel-1': () => row(1, 1, 'One') + row(1, 2, 'Two'),
    '/anime/attack-on-titan/staffel-2': () => row(2, 1, 'Three') + row(2, 2, 'Four') + row(2, 3, 'Five'),
    '/anime/attack-on-titan/staffel-2/episode-2': () => `<div data-redirect-gate-tier="${gate}">${link('VOE', 'de')}${link('Vidmoly', 'ja+de')}${link('Vidmoly', 'de')}`,
    '/anime/attack-on-titan/staffel-2/episode-3': () => `<div data-redirect-gate-tier="none">${link('VOE', 'de')}${link('Vidmoly', 'ja+de')}`,
    '/r?t=Vidmoly-de&x=1': () => "sources: [{ file: 'https://cdn.example.com/master.m3u8?t=1' }]",
  };
  t.mock.method(globalThis, 'fetch', async url => {
    const path = url.replace('https://aniworld.to', '');
    asked.push(path);
    const res = new Response(pages[path]?.() ?? '', { status: pages[path] ? 200 : 404 });
    Object.defineProperty(res, 'url', { value: path.startsWith('/r?') ? 'https://vidmoly.biz/embed-1.html' : url });
    return res;
  });
  const show = { title: { english: 'Attack on Titan Season 2' } }, ours = eps('Three', 'Four', 'Five');
  assert.deepEqual(await germanDub(show, 2, ours), { url: 'https://cdn.example.com/master.m3u8?t=1', referer: 'https://vidmoly.biz/', server: 'Vidmoly' });
  assert.equal(await germanDub(show, 3, ours), null); // only other hosts have it in German
  assert.equal(await germanDub(show, 4, ours), null); // not listed
  asked = []; gate = 'turnstile';
  assert.equal(await germanDub(show, 2, ours), null);
  assert.deepEqual(asked, ['/anime/attack-on-titan/staffel-2/episode-2']);
});
