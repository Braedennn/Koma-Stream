import test from 'node:test';
import assert from 'node:assert/strict';
import { kickAssDub, kickAssEpisode, parsePlayer, pickSeason } from './kickassanime.js';

const show = (english, romaji, year, month, day) => ({ title: { english, romaji }, startDate: { year, month, day } });
const entries = [
  { slug: 'aot-oad', title: 'Shingeki no Kyojin OVA', title_en: 'Attack on Titan OAD', start_date: '2013-12-09T00:00:00.000Z' },
  { slug: 'aot-s3', title: 'Shingeki no Kyojin Season 3', title_en: 'Attack on Titan Season 3', start_date: '2018-07-23T00:00:00.000Z' },
  { slug: 'aot-s3-p2', title: 'Shingeki no Kyojin Season 3 Part 2', title_en: 'Attack on Titan Season 3 Part 2', start_date: '2019-04-29T00:00:00.000Z' },
];

test('a season is ours only when both its name and its air date are', () => {
  assert.equal(pickSeason(entries, show('Attack on Titan Season 3 Part 2', 'Shingeki no Kyojin Season 3 Part 2', 2019, 4, 29)), 'aot-s3-p2');
  assert.equal(pickSeason(entries, show('Attack on Titan Season 3', null, 2018, 7, 22)), 'aot-s3'); // a time zone away
  assert.equal(pickSeason(entries, show('Attack on Titan', null, 2013, 4, 7)), null); // not in the list
  assert.equal(pickSeason(entries, show('Another Show', null, 2019, 4, 29)), null); // same day, other show
  assert.equal(pickSeason(entries, show('Attack on Titan Season 3 Part 2', null, 2019, null, null)), null);
});

const player = '<astro-island props="{&quot;manifest&quot;:[0,&quot;https://hls.example.com/a/master.m3u8&quot;],&quot;subtitles&quot;:[1,[[0,{&quot;language&quot;:[0,&quot;en&quot;],&quot;name&quot;:[0,&quot;English&quot;],&quot;src&quot;:[0,&quot;https://subs.example.com/a.vtt&quot;]}]]]}">';

test('the player page names the playlist and the subtitles', () => {
  assert.deepEqual(parsePlayer(player), { url: 'https://hls.example.com/a/master.m3u8', subtitles: [{ lang: 'English', url: 'https://subs.example.com/a.vtt' }] });
  // The second player says where a subtitle came from, and writes its address with a slash too many.
  const second = player.replace('&quot;src&quot;:[0,&quot;https://', '&quot;source&quot;:[0,&quot;tv&quot;],&quot;src&quot;:[0,&quot;https:///');
  assert.deepEqual(parsePlayer(second), parsePlayer(player));
  const thai = '[0,{&quot;name&quot;:[0,&quot;Thai&quot;],&quot;src&quot;:[0,&quot;https://subs.example.com/th.vtt&quot;]}],';
  assert.deepEqual(parsePlayer(player.replace('[1,[[0,', `[1,[${thai}[0,`)).subtitles.map(s => s.lang), ['English', 'Thai']);
  assert.equal(parsePlayer('<html>'), null);
  assert.throws(() => parsePlayer(player.replace('https://hls.example.com', 'http://127.0.0.1')));
});

test('only an episode that really has an English stream is played', async t => {
  let japanese = 'dub', subtitles = 'English';
  const servers = { 1: [{ name: 'VidStreaming', src: 'https://krussdomi.com/cat-player/player?id=dub&ln=en-US' }], 2: [], 3: [{ name: 'VidStreaming', src: 'https://elsewhere.example.com/player' }] };
  const asked = [], langs = ['ja-JP', 'en-US'];
  t.mock.method(globalThis, 'fetch', async url => {
    const { host, pathname, searchParams } = new URL(url);
    asked.push(url);
    if (host === 'krussdomi.com') return new Response(player.replace('English', subtitles));
    if (pathname === '/api/search') return Response.json(entries);
    if (pathname.endsWith('/language')) return Response.json({ result: langs });
    if (pathname.endsWith('/episodes')) return Response.json({ result: [1, 2, 3].map(n => ({ episode_number: n, episode_string: String(n), slug: `${searchParams.get('lang')}${n}` })) });
    const [, ep, language] = pathname.match(/ep-(\d)-(.+)\1$/);
    return Response.json({ language, servers: language === 'en-US' ? servers[ep] : [{ name: 'VidStreaming', src: `https://krussdomi.com/cat-player/player?id=${japanese}&ln=ja-JP` }] });
  });
  const ours = show('Attack on Titan Season 3 Part 2', 'Shingeki no Kyojin Season 3 Part 2', 2019, 4, 29);
  const { ownVideo, ...found } = await kickAssEpisode(ours, 1, 'en-US');
  assert.deepEqual(found, {
    url: 'https://hls.example.com/a/master.m3u8', subtitles: [{ lang: 'English', url: 'https://subs.example.com/a.vtt' }],
    referer: 'https://krussdomi.com/', server: 'KickAssAnime',
  });
  assert.equal(await ownVideo(), false); // the same file as the Japanese one
  japanese = 'sub';
  assert.equal(await ownVideo(), true);
  const sub = await kickAssEpisode(ours, 1, 'ja-JP');
  assert.equal(sub.url, found.url);
  assert.equal(await sub.ownVideo(), true);
  // Other dubs: a file of their own, or a track in the English one - which is then not taken for that language.
  const last = () => asked.filter(url => url.includes('/episodes?')).at(-1);
  assert.equal(await (await kickAssDub(ours, 1, 'es')).ownVideo(), false);
  assert.match(last(), /lang=en-US/);
  langs.push('es-419');
  assert.equal((await kickAssDub(ours, 1, 'es')).url, found.url);
  assert.match(last(), /lang=es-419/);
  subtitles = 'French';
  assert.equal(await kickAssEpisode(ours, 1, 'ja-JP'), null); // Japanese without English subtitles
  assert.ok(asked.some(url => url.includes('/show/aot-s3-p2/episodes?ep=1&lang=en-US')));
  assert.equal(await kickAssEpisode(ours, 2, 'en-US'), null); // listed as dubbed, nothing behind it
  assert.equal(await kickAssEpisode(ours, 3, 'en-US'), null); // a player Koma does not know
  assert.equal(await kickAssEpisode(ours, 4, 'en-US'), null); // not listed
});
