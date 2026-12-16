import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../public/js/canvas.js', import.meta.url), 'utf8');

function boot({ search = '?tv=1', native = false, width = 1920, height = 1080 } = {}) {
  const meta = { content: 'width=device-width,initial-scale=1' };
  const classes = [];
  const window = native ? { KomaAndroid: { isTv: () => true } } : {};
  const context = {
    window,
    location: { search },
    screen: { width, height },
    innerWidth: width,
    innerHeight: height,
    document: {
      querySelector: selector => selector === 'meta[name="viewport"]' ? meta : null,
      documentElement: { classList: { add: name => classes.push(name) } },
    },
  };
  vm.runInNewContext(source, context);
  return { window, meta, classes };
}

test('the TV canvas enlarges fixed-pixel controls to 4/3 on a 1080p screen', () => {
  const page = boot();
  assert.deepEqual(Array.from(page.window.__komaCanvas.canvas), [1440, 810]);
  assert.equal(page.meta.content, 'width=1440, height=810, initial-scale=1.3333333333333333, viewport-fit=cover');
  assert.deepEqual(page.classes, ['tv']);
});

test('canvas scaling preserves aspect ratio and leaves ordinary browser pages alone', () => {
  const wide = boot({ width: 2560, height: 1080 });
  assert.equal(wide.meta.content, 'width=1440, height=810, initial-scale=1.3333333333333333, viewport-fit=cover');
  const browser = boot({ search: '' });
  assert.equal(browser.meta.content, 'width=device-width,initial-scale=1');
  assert.deepEqual(browser.classes, []);
  const native = boot({ search: '', native: true });
  assert.deepEqual(native.classes, ['tv']);
});
