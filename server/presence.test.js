import test from 'node:test';
import assert from 'node:assert/strict';
import { buildActivity } from './presence.js';

test('rich presence trims text fields and keeps artwork URLs whole', () => {
  const long = 'x'.repeat(200);
  const cover = `https://cdn.example.test/${'a'.repeat(300)}.jpg`;
  const activity = buildActivity({
    type: 3,
    details: long,
    state: 'Some Show',
    largeImage: cover,
    largeText: long,
    smallImage: 'play',
    smallText: 'Subbed',
    startTimestamp: 1_700_000_000_000,
    endTimestamp: 1_700_000_120_000,
    buttons: [{ label: 'Download Koma', url: 'https://www.totallynoire.xyz/koma' }],
  });
  assert.equal(activity.type, 3);
  assert.equal(activity.details.length, 128);
  assert.equal(activity.assets.large_image, cover);
  assert.equal(activity.assets.large_text.length, 128);
  assert.equal(activity.assets.small_image, 'play');
  assert.equal(activity.timestamps.start, 1_700_000_000);
  assert.equal(activity.timestamps.end, 1_700_000_120);
  assert.deepEqual(activity.buttons, [{ label: 'Download Koma', url: 'https://www.totallynoire.xyz/koma' }]);
});

test('an activity with no details or state is not sent', () => {
  assert.equal(buildActivity({}), null);
});
