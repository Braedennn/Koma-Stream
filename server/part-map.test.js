import test from 'node:test';
import assert from 'node:assert/strict';
import { parseTitle, samePart, searchTitle } from './part-map.js';

test('a movie or special title is not the same part as the unmarked series', () => {
  const series = parseTitle('I Got a Cheat Skill in Another World');
  const special = parseTitle('I Got a Cheat Skill in Another World (Special) - The Legendary Dragon-Awakens');
  const movie = parseTitle('I Got a Cheat Skill in Another World Movie: The Legendary Dragon-Awakens');
  assert.equal(special.kind, 'special');
  assert.equal(movie.kind, 'movie');
  assert.equal(samePart(series, special), false);
  assert.equal(samePart(series, movie), false);
});

test('two titles naming the same one-off format still match', () => {
  const a = parseTitle('Demon Slayer Movie: Mugen Train');
  const b = parseTitle('Demon Slayer -Kimetsu no Yaiba- The Movie: Mugen Train');
  assert.equal(a.kind, 'movie');
  assert.equal(b.kind, 'movie');
  assert.equal(samePart(a, b), true);
});

test('search terms drop type markers that the sites do not use', () => {
  assert.equal(searchTitle('Some Show (Special)').includes('special'), false);
  assert.equal(searchTitle('Some Show Movie: The Film').includes('movie'), false);
});
