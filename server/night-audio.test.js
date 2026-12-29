import assert from 'node:assert/strict';
import { test } from 'node:test';

test('night mode puts the sound into the stream earlier by the delay of the speaker', async () => {
  const kept = globalThis.localStorage;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => '0.2', setItem() {} } });
  try {
    await import('../public/js/night-audio.js');
    const sent = night => {
      const audio = new globalThis.KomaNightAudio({ paused: true, addEventListener() {} });
      audio.set(night);
      const on = {}, out = [];
      const hls = { on: (name, fn) => { on[name] = fn; }, trigger: (name, data) => out.push(data.offset) };
      audio.follow(hls);
      on.hlsBufferCreated(null, { tracks: { audio: {}, video: {} } });
      for (const type of ['audio', 'video']) hls.trigger('hlsBufferAppending', { type, offset: -1 });
      return out;
    };
    assert.deepEqual(sent(true), [-1.2, -1]);
    assert.deepEqual(sent(false), [-1, -1]);
  } finally { Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: kept }); }
});
