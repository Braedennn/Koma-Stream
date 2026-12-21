import assert from 'node:assert/strict';
import test from 'node:test';
import '../public/js/upscaler.js';

function monitor(level, cost, missed = 0) {
  const player = new KomaUpscaler({
    parentElement: {},
    getVideoPlaybackQuality: () => ({ totalVideoFrames: 60, droppedVideoFrames: missed }),
  });
  player.level = level;
  player.limit = 2;
  player.renderer = {
    stats: () => ({ timerSupported: true, samples: Array(16).fill(cost), cpuMs: 1 }),
    destroy() {},
  };
  player.start = next => { player.level = next; };
  player.notice = message => { player.message = message; };
  player.since = performance.now() - 2500;
  player.quality = { totalVideoFrames: 0, droppedVideoFrames: 0 };
  player.frames = 59;
  player.skipped = 0;
  return player;
}

test('Auto increases quality only with GPU headroom', () => {
  const fast = monitor(1, 4);
  fast.measure(false);
  assert.equal(fast.level, 2);
  const capped = monitor(0, 4);
  capped.limit = 0;
  capped.measure(false);
  assert.equal(capped.level, 0);
  const steady = monitor(1, 20);
  steady.measure(false);
  assert.equal(steady.level, 1);
});

test('Auto lowers the ceiling under GPU or decoder pressure and falls back at Light', () => {
  for (const player of [monitor(2, 38), monitor(2, 4, 10)]) {
    player.measure(false);
    assert.equal(player.level, 1);
    assert.equal(player.limit, 1);
  }
  const slow = monitor(0, 1);
  slow.skipped = 12;
  slow.measure(true);
  assert.equal(slow.renderer, null);
  assert.equal(slow.message, undefined);
});

test('Auto changes presets silently while manual presets still confirm the quality', async () => {
  const previous = { window: globalThis.window, document: globalThis.document };
  const node = () => ({ append() {}, remove() {}, setAttribute() {} });
  globalThis.document = { createElement: node };
  globalThis.window = { KomaUpscaleRenderer: async () => ({ destroy() {} }) };
  const player = new KomaUpscaler({ parentElement: node(), isConnected: true, paused: true });
  const notices = [];
  player.layout = player.schedule = () => {};
  player.notice = msg => notices.push(msg);
  try {
    player.mode = 'auto';
    for (const level of [1, 2, 1, 0]) await player.start(level);
    assert.equal(player.level, 0);
    assert.deepEqual(notices, []);
    player.mode = 'high';
    await player.start(2);
    assert.deepEqual(notices, ['High 2×']);
  } finally {
    player.destroy();
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  }
});

test('switching off while the renderer loads discards the pending setup', async t => {
  const player = new KomaUpscaler({ parentElement: {}, isConnected: true });
  const previous = globalThis.window;
  globalThis.window = { KomaUpscaleRenderer: t.mock.fn() };
  try {
    const pending = player.start(1);
    player.destroy();
    await pending;
    assert.equal(window.KomaUpscaleRenderer.mock.callCount(), 0);
    assert.equal(player.renderer, null);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});
