import test from 'node:test';
import assert from 'node:assert/strict';

test('TV manga defaults to whole pages with an independent saved fit-width override', async t => {
  const names = ['window', 'localStorage', 'addEventListener', 'dispatchEvent'];
  const descriptors = new Map(names.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const values = new Map();
  globalThis.window = {};
  globalThis.localStorage = {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
  globalThis.addEventListener = () => {};
  globalThis.dispatchEvent = () => {};
  t.after(() => {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });

  const url = new URL('../public/js/manga-store.js', import.meta.url);
  url.searchParams.set('test', 'initial');
  const initial = await import(url);
  assert.equal(initial.mangaFit(), 'screen');
  assert.equal(initial.mangaFit(true), 'screen');

  assert.equal(initial.setMangaFit('width', true), 'width');
  assert.equal(initial.mangaFit(), 'screen');
  assert.equal(initial.setMangaFit('width'), 'width');
  assert.equal(initial.setMangaFit('screen', true), 'screen');
  assert.equal(initial.mangaFit(true), 'screen');

  url.searchParams.set('test', 'reloaded');
  const reloaded = await import(url);
  assert.equal(reloaded.mangaFit(), 'width');
  assert.equal(reloaded.mangaFit(true), 'screen');

  values.set('koma.manga.v1', JSON.stringify({ tvFit: 'width' }));
  url.searchParams.set('test', 'legacy-width');
  const legacy = await import(url);
  assert.equal(legacy.mangaFit(true), 'screen');
  assert.equal(legacy.setMangaFit('width', true), 'width');
  url.searchParams.set('test', 'saved-width');
  const savedWidth = await import(url);
  assert.equal(savedWidth.mangaFit(true), 'width');
});
