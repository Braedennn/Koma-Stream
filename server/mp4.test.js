import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { canRepack, Mp4 } from './mp4.js';

// 15 dark blue frames of 64x48 at 25 fps with 27 frames of silence.
const TS = brotliDecompressSync(Buffer.from('G38XIK4DbCLjqC1MUcu6zwzRD/PEuzCXR0T9yXklw1CaPYz7mrcgk5wAdABIPy3oDN3FBWzAiaZvvskICwz/xNzeRH+atjxMEiTRptW0J2hUDv9jbm9DPdFEpY1II3IkEs2apayZ0DiqhWSSvXH7sAFnKxetM58xW/gNBBhILqWo4v3/v5rOst2hqRC3HSiSsW9DHHWiWUBaUEaz8t0C0fBR51nhA5uPOXWCcHG3jVKoDynta3vjZNuSoBblpx1jCf4MwvgeGO2EmNjYRMYEBnM+Qke0w90My21aVhpAC2Z43f+mQB/wzAr/J2kx1zBnxIMnlPkYaZ4MwYJWjHb5SUTIww1IV/ZAdjzQI+QshhAI9OrgXS4AEOfHyZ7gAMgnrqrppAXMsAcxK3x64AOAQp6vK8sCUGBJAck//mxt/JWz/D2ll6Zfb66OZh+r1QfdkskRrgFZuvMIpJ7/wxLzNuUIS1N+fzWJ1K0SlcpkYQ/Ul2YDgd5/dZf5sTA7nXMFdOlKtQ5JonWglg4b2D31qC8tUZff2mJBZEarPlamBc3qIZ92GwzfNbunRC0Jao2YL1ud/MafmdEVH2qSXMWtL5AWCmqRz0tKtR6q9ajEEM/ToBHoNF/LVRRr0JxlIlnueHrC2Wut0zxfzWFza1S1OtO3NYMh5Kk2oFKl5GvOO2F+TjhgRHlogsfu4L9D/MLv011uiuuKybetw/OP6wdtyEoD2YwUnFkZlpbGhOJt+nnfEoUIgBZ5PweOECB0Beba945uPcnfMBKIBsKhMExtM76b1U79bwYFyZWOccTo9IBakY5IXTMYh0mqjRCWLeEhlRHEi1w5DrZPZIbahkolLguMHs+Cul9jn0vkX0+Bn+JOsvn8oNoE1SasAkt3V6Cs4fKbJ0W0S3EVYb/eU6zFBQI=', 'base64'));

const find = (b, ...path) => path.reduce((inside, type) => {
  for (let i = 0; i + 8 <= inside.length; i += inside.readUInt32BE(i)) if (inside.toString('latin1', i + 4, i + 8) === type) return inside.subarray(i + 8, i + inside.readUInt32BE(i));
  throw new Error(`no ${type}`);
}, b);
const convert = (...parts) => { const m = new Mp4(); return Buffer.concat([...parts.map(p => m.push(p)), m.end()]); };
const seconds = mp4 => { const h = find(mp4, 'moov', 'mvhd'); return h.readUInt32BE(16) / h.readUInt32BE(12); };

test('a stream becomes an MP4 with every frame where the index says it is', () => {
  assert.equal(canRepack(TS), true);
  assert.equal(canRepack(Buffer.from('not a video')), false);
  const mp4 = convert(TS.subarray(0, 188 * 16), TS.subarray(188 * 16));
  const stbl = find(mp4, 'moov', 'trak', 'mdia', 'minf', 'stbl');
  const sizes = find(stbl, 'stsz'), offsets = find(stbl, 'stco'), runs = find(stbl, 'stsc');
  assert.equal(sizes.readUInt32BE(8), 15);
  let sample = 0;
  for (let c = 0; c < offsets.readUInt32BE(4); c++) {
    let at = offsets.readUInt32BE(8 + c * 4);
    for (let n = runs.readUInt32BE(8 + c * 12 + 4); n > 0; n--, sample++) {
      const end = at + sizes.readUInt32BE(12 + sample * 4);
      while (at < end) { assert.ok([1, 5, 6].includes(mp4[at + 4] & 31)); at += 4 + mp4.readUInt32BE(at); }
      assert.equal(at, end);
    }
  }
  assert.equal(sample, 15);
  const shown = find(mp4, 'moov', 'trak', 'tkhd');
  assert.deepEqual([shown.readUInt32BE(76) / 65536, shown.readUInt32BE(80) / 65536], [64, 48]);
  assert.ok(Math.abs(seconds(mp4) - 0.62) < 0.05, `${seconds(mp4)} s`);
});

test('a film of many hours still gets its index', () => {
  const m = new Mp4();
  m.push(TS);
  const [frame] = m.video.samples;
  m.video.samples = Array.from({ length: 300000 }, (_, i) => ({ ...frame, dts: frame.dts + i * 3600, late: i % 3 * 3600 }));
  m.audio.samples = Array(500000).fill(m.audio.samples[0]);
  assert.ok(seconds(Buffer.concat([m.end()])) > 11000);
});

test('a stream whose clock starts again keeps running', () => {
  const later = Buffer.from(TS); // the same clip with its clock three hours ahead
  for (let i = later.indexOf('000001', 'hex'); i >= 0; i = later.indexOf('000001', i + 3, 'hex')) {
    if (later[i + 3] !== 0xe0 && later[i + 3] !== 0xc0) continue;
    later[i + 9] |= 2;
    if ((later[i + 7] >> 6) === 3) later[i + 14] |= 2;
  }
  assert.ok(Math.abs(seconds(convert(TS, later)) - 1.24) < 0.1);
  assert.ok(Math.abs(seconds(convert(later, TS)) - 1.24) < 0.1);
});
