import test from 'node:test';
import assert from 'node:assert/strict';
import { continuedSeasonOffset, continuedSpecialOffset, entryHoldsPart, namedLikePart, readFlags, restOffset } from './streaming.js';
import { parseTitle } from './part-map.js';

const special = { idMal: 51535, format: 'SPECIAL', episodes: 1 };
const mergedSpecial = {
  proven: true,
  episodes: [
    { num: 1, mal: 51535 },
    { num: 2, mal: 51535 },
  ],
};

test('a season the site keeps in two entries goes on in the second one', () => {
  const words = ['Last Chance', 'Archimedes', 'Meeting the Traveler', 'Funky!', 'All In', 'The End of Dawn'];
  const media = { episodes: 6, streamingEpisodes: words.map((w, i) => ({ title: `Episode ${i + 1} - ${w}` })).reverse() };
  const entry = list => list.map((title, i) => ({ num: i + 1, title }));
  const have = entry(words.slice(0, 2));
  assert.equal(restOffset(media, have, entry(words.slice(2))), 2);
  assert.equal(restOffset(media, have, entry(['One', 'Two', 'Three', 'Four'])), -1); // another show's episodes
  assert.equal(restOffset(media, have, entry(words.slice(2, 5))), -1); // not all that is missing
});

test('a one-episode special can start a merged Anikoto entry with the same MAL id', () => {
  assert.equal(entryHoldsPart(special, mergedSpecial), true);
});

test('a special whose MAL id only appears later in a merged entry is not played from episode 1', () => {
  const entry = { proven: true, episodes: [{ num: 1, mal: 40028 }, { num: 2, mal: 51535 }] };
  assert.equal(entryHoldsPart(special, entry), false);
});

test('an ordinary season still requires an exact episode count', () => {
  assert.equal(entryHoldsPart({ ...special, format: 'TV' }, mergedSpecial), false);
});

test('an unproven or incomplete source entry is still rejected', () => {
  assert.equal(entryHoldsPart(special, { ...mergedSpecial, proven: false }), false);
  assert.equal(entryHoldsPart({ idMal: 51535, format: 'TV', episodes: 12 }, {
    proven: true,
    episodes: Array.from({ length: 11 }, (_, i) => ({ num: i + 1, mal: 51535 })),
  }), false);
});

test('a proven exact-length entry remains valid', () => {
  assert.equal(entryHoldsPart(special, { proven: true, episodes: [{ num: 1, mal: 51535 }] }), true);
});

test('a one-episode movie or OVA starts a merged entry with the same MAL id', () => {
  for (const format of ['MOVIE', 'OVA', 'ONA']) {
    const media = { idMal: 51535, format, episodes: 1 };
    assert.equal(entryHoldsPart(media, mergedSpecial), true, format);
  }
});

test('a one-off title with no declared count needs a single-episode entry', () => {
  const movie = { idMal: null, format: 'MOVIE', episodes: null };
  assert.equal(entryHoldsPart(movie, mergedSpecial), false);
  assert.equal(entryHoldsPart(movie, { proven: true, episodes: [{ num: 1, mal: 0 }] }), true);
});

const special2 = {
  idMal: null,
  format: 'SPECIAL',
  episodes: 1,
  title: { english: 'Attack on Titan Final Season THE FINAL CHAPTERS Special 2' },
};
const special1Prequel = { idMal: 51535, format: 'SPECIAL', episodes: 1 };

test('a MAL-less Special 2 follows its proven Special 1 prequel in a two-episode entry', () => {
  assert.equal(continuedSpecialOffset(special2, special1Prequel, mergedSpecial), 1);
});

test('a continued special is not offset into a longer or unproven entry', () => {
  const longer = { proven: true, episodes: [...mergedSpecial.episodes, { num: 3, mal: 16498 }] };
  assert.equal(continuedSpecialOffset(special2, special1Prequel, longer), -1);
  assert.equal(continuedSpecialOffset(special2, special1Prequel, { ...mergedSpecial, proven: false }), -1);
});

test('a continued special requires the prequel MAL id at source episode 1', () => {
  const wrongStart = { proven: true, episodes: [{ num: 1, mal: 16498 }, { num: 2, mal: 51535 }] };
  assert.equal(continuedSpecialOffset(special2, special1Prequel, wrongStart), -1);
  assert.equal(continuedSpecialOffset(special2, { ...special1Prequel, idMal: null }, mergedSpecial), -1);
});

test('Special 1 and specials with their own MAL id keep the direct mapping path', () => {
  const first = { ...special2, title: { english: 'Attack on Titan Final Season THE FINAL CHAPTERS Special 1' } };
  assert.equal(continuedSpecialOffset(first, special1Prequel, mergedSpecial), -1);
  assert.equal(continuedSpecialOffset({ ...special2, idMal: 54959 }, special1Prequel, mergedSpecial), -1);
});

// Attack on Titan season 3: 12 + 10 episodes, one Anikoto entry of 22 stamped as part 1.
test('the second part of a season starts after the first in an entry that holds exactly both', () => {
  const first = { idMal: 35760, format: 'TV', episodes: 12, title: { english: 'Attack on Titan Season 3' } };
  const second = { idMal: 38524, format: 'TV', episodes: 10, title: { english: 'Attack on Titan Season 3 Part 2' } };
  const entry = (n, mal = 35760) => Array.from({ length: n }, (_, i) => ({ num: i + 1, mal }));
  assert.equal(continuedSeasonOffset(second, first, entry(22)), 12);
  assert.equal(continuedSeasonOffset(second, first, entry(12)), -1);
  assert.equal(continuedSeasonOffset(second, first, entry(23)), -1);
  assert.equal(continuedSeasonOffset(second, first, entry(22, 1)), -1);
  assert.equal(continuedSeasonOffset(second, { ...first, title: { english: 'Attack on Titan Season 2' } }, entry(22)), -1);
  assert.equal(continuedSeasonOffset(first, second, entry(22)), -1);
  assert.equal(continuedSeasonOffset(second, first, undefined), -1);
});

test('an entry found under two names is matched by either, and other parts are not', () => {
  const rows = [
    { id: 'part2', title: 'Attack on Titan 3rd Season: Part II' }, { id: 'part1', title: 'Attack on Titan 3rd Season' },
    { id: 'part2', title: 'Shingeki no Kyojin Season 3: Part II' }, { id: 'part1', title: 'Shingeki no Kyojin 3rd Season' },
  ];
  assert.deepEqual(namedLikePart(parseTitle('Attack on Titan Season 3 Part 2'), rows).map(c => c.id), ['part2']);
});

test('filler and recap numbers come from every page, and a failed page is not the whole list', async () => {
  const pages = {
    1: { data: [{ malId: 1 }, { malId: 2, filler: true }], pagination: { hasNextPage: true } },
    2: { data: [{ malId: 101, recap: true }], pagination: { hasNextPage: false } },
  };
  assert.deepEqual(await readFlags(async n => pages[n]), { filler: [2], recap: [101], complete: true });
  assert.deepEqual(await readFlags(async n => { if (n > 1) throw new Error('down'); return pages[n]; }),
    { filler: [2], recap: [], complete: false });
});
