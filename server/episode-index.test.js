import test from 'node:test';
import assert from 'node:assert/strict';

globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
globalThis.addEventListener = () => {};
globalThis.document = { addEventListener() {} };
const { episodeIndex } = await import(`../public/js/ui.js?episode-index-tests=${Date.now()}`);

const streaming = Array.from({ length: 25 }, (_, n) => ({
  title: `Episode ${24 - n} - ${24 - n === 0 ? 'Guardian Fitz' : `Title ${24 - n}`}`,
  thumbnail: '', url: '', site: 'Crunchyroll',
}));
const source = count => Array.from({ length: count }, (_, i) => ({ num: i + 1, title: i === 11 ? 'I Want to Tell You' : `Episode ${i + 1}` }));

test('an explicitly included episode 0 does not invent a regular finale', () => {
  const list = episodeIndex({
    episodes: 13, status: 'FINISHED', format: 'TV',
    description: 'Note: Includes episode 0, Shugo Jutsushi Fitz.', streamingEpisodes: streaming,
  }, [], source(13), 23);
  assert.equal(list.length, 12);
  assert.equal(list.at(-1).n, 12);
  assert.equal(list.at(-1).title, 'I Want to Tell You');
  assert.equal(list.some(episode => episode.n === 13), false);
});

test('the next cour keeps all twelve episodes despite the shared episode 0 listing', () => {
  const list = episodeIndex({
    episodes: 12, status: 'FINISHED', format: 'TV',
    description: 'The second cour continues the story.', streamingEpisodes: streaming,
  }, [], source(12), 0);
  assert.equal(list.length, 12);
  assert.equal(list.at(-1).n, 12);
});

test('an ordinary declared episode count remains unchanged', () => {
  const list = episodeIndex({ episodes: 13, status: 'FINISHED', format: 'TV', streamingEpisodes: [] }, [], source(13));
  assert.equal(list.length, 13);
  assert.equal(list.at(-1).n, 13);
});
