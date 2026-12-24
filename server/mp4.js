// Repacks MPEG-TS (H.264 with AAC) as an ordinary MP4. The picture and sound are
// copied as they are, so nothing is lost and the file does not grow.
//
// The file is written front to back, so it can be sent while it is being made:
// one mdat box per piece, and the index (moov) at the end, once every sample is known.
//
// ponytail: one H.264 and one AAC track, one frame per PES packet, as HLS streams
// have them. Anything else is refused by canRepack and stays a .ts file.
const HZ = 90000, WRAP = 2 ** 33;
const RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const START = Buffer.from([0, 0, 1]);

const u8 = (...v) => Buffer.from(v);
const u16 = (...v) => { const b = Buffer.alloc(v.length * 2); v.forEach((n, i) => b.writeUInt16BE(n, i * 2)); return b; };
// A film's index has more numbers than a function call can take as arguments.
const words = v => { const b = Buffer.alloc(v.length * 4); v.forEach((n, i) => b.writeUInt32BE(n >>> 0, i * 4)); return b; };
const u32 = (...v) => words(v);
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]);
};
const table = rows => Buffer.concat([u32(rows.length), words(rows.flat())]);
/** Runs of equal values as [count, value] rows. */
const runs = values => {
  const rows = [];
  for (const value of values) {
    if (rows.length && rows[rows.length - 1][1] === value) rows[rows.length - 1][0]++;
    else rows.push([1, value]);
  }
  return rows;
};

/** Picture size, and pixel shape for anamorphic video, from a sequence parameter set. */
function pictureSize(sps) {
  const bytes = [];
  for (let i = 1, zeros = 0; i < sps.length; i++) {
    if (zeros >= 2 && sps[i] === 3) { zeros = 0; continue; }
    zeros = sps[i] ? 0 : zeros + 1;
    bytes.push(sps[i]);
  }
  let at = 0;
  const bit = () => ((bytes[at >> 3] || 0) >> (7 - (at++ & 7))) & 1;
  const bits = n => { let v = 0; while (n--) v = v * 2 + bit(); return v; };
  const ue = () => { let n = 0; while (n < 32 && !bit()) n++; return 2 ** n - 1 + bits(n); };
  const se = () => { const v = ue(); return v % 2 ? (v + 1) / 2 : -v / 2; };
  const profile = bits(8);
  bits(16); ue();
  let chroma = 1, separate = 0;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128].includes(profile)) {
    chroma = ue();
    if (chroma === 3) separate = bit();
    ue(); ue(); bit();
    if (bit()) for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) {
      if (!bit()) continue;
      for (let j = 0, last = 8, next = 8; j < (i < 6 ? 16 : 64); j++) {
        if (next) next = (last + se() + 256) % 256;
        last = next || last;
      }
    }
  }
  ue();
  const order = ue();
  if (order === 0) ue();
  else if (order === 1) { bit(); se(); se(); for (let n = ue(); n > 0; n--) se(); }
  ue(); bit();
  const across = ue() + 1, down = ue() + 1, frames = bit();
  if (!frames) bit();
  bit();
  const crop = bit() ? [ue(), ue(), ue(), ue()] : [0, 0, 0, 0];
  const plain = separate || chroma === 0;
  const cropX = !plain && chroma < 3 ? 2 : 1, cropY = (!plain && chroma === 1 ? 2 : 1) * (2 - frames);
  let shape = [1, 1];
  if (bit() && bit()) {
    const kind = bits(8);
    shape = kind === 255 ? [bits(16), bits(16)] : [[1, 1], [1, 1], [12, 11], [10, 11], [16, 11], [40, 33], [24, 11], [20, 11], [32, 11],
      [80, 33], [18, 11], [15, 11], [64, 33], [160, 99], [4, 3], [3, 2], [2, 1]][kind] || shape;
    if (!shape[0] || !shape[1]) shape = [1, 1];
  }
  return {
    width: across * 16 - (crop[0] + crop[1]) * cropX,
    height: down * 16 * (2 - frames) - (crop[2] + crop[3]) * cropY,
    shape,
  };
}

function nals(data) {
  const list = [];
  let from = data.indexOf(START);
  while (from >= 0) {
    const next = data.indexOf(START, from + 3);
    let end = next < 0 ? data.length : next;
    while (end > from + 3 && !data[end - 1]) end--; // zeros between units belong to neither
    if (end > from + 3) list.push(data.subarray(from + 3, end));
    from = next;
  }
  return list;
}

export class Mp4 {
  written = 0;
  pmt = -1;
  pids = {};             // pid → 'video' | 'audio'
  open = {};             // 'video' | 'audio' → the packet being collected
  other = false;         // a kind of picture or sound this can't carry
  shift = 0;             // added to the stream's clock to keep it running evenly
  clock = null;          // the last video time, on the even clock
  carry = Buffer.alloc(0);
  video = { samples: [], chunks: [], kinds: [], out: [] };
  audio = { samples: [], chunks: [], out: [], next: 0 };

  /** The bytes of the file that this piece of the stream adds. */
  push(ts) {
    this.fresh = true;
    for (let i = this.#sync(ts, 0); i >= 0 && i + 188 <= ts.length; i += 188) {
      if (ts[i] !== 0x47) { i = this.#sync(ts, i); if (i < 0) break; }
      this.#packet(ts.subarray(i, i + 188));
    }
    return this.#flush();
  }

  /** The rest of the file. */
  end() {
    for (const kind of ['video', 'audio']) this.#close(kind);
    const rest = this.#flush();
    if (!this.video.samples.length) throw new Error('no video in this stream');
    return Buffer.concat([rest, this.#index()]);
  }

  #sync(ts, i) {
    for (; i + 188 <= ts.length; i++) if (ts[i] === 0x47 && (i + 188 >= ts.length || ts[i + 188] === 0x47)) return i;
    return -1;
  }

  #packet(p) {
    const pid = ((p[1] & 31) << 8) | p[2], starts = p[1] & 64;
    if (!(p[3] & 16)) return;
    const body = p.subarray(p[3] & 32 ? 5 + p[4] : 4);
    if (!body.length) return;
    if (pid === 0 && starts) {
      const s = body.subarray(1 + body[0]);
      for (let i = 8; i + 4 <= 3 + (((s[1] & 15) << 8) | s[2]) - 4; i += 4) {
        if (s[i] || s[i + 1]) { this.pmt = ((s[i + 2] & 31) << 8) | s[i + 3]; break; }
      }
    } else if (pid === this.pmt && starts) {
      const s = body.subarray(1 + body[0]), end = Math.min(s.length, 3 + (((s[1] & 15) << 8) | s[2]) - 4);
      const pids = {};
      for (let i = 12 + (((s[10] & 15) << 8) | s[11]); i + 5 <= end; i += 5 + (((s[i + 3] & 15) << 8) | s[i + 4])) {
        const kind = { 0x1b: 'video', 0x0f: 'audio' }[s[i]];
        if (kind && !Object.values(pids).includes(kind)) pids[((s[i + 1] & 31) << 8) | s[i + 2]] = kind;
        if ([1, 2, 3, 4, 0x10, 0x11, 0x24, 0x81, 0x87].includes(s[i])) this.other = true;
      }
      this.pids = pids;
    } else if (this.pids[pid]) {
      const kind = this.pids[pid];
      if (starts) { this.#close(kind); this.#start(kind, body); }
      else this.open[kind]?.parts.push(body);
    }
  }

  #start(kind, body) {
    if (body.length < 9 || body.indexOf(START) !== 0) return;
    const time = i => (body[i] & 14) * 2 ** 29 + body[i + 1] * 2 ** 22 + (body[i + 2] >> 1) * 2 ** 15 + body[i + 3] * 128 + (body[i + 4] >> 1);
    const has = body[7] >> 6;
    const packet = { parts: [body.subarray(9 + body[8])] };
    if (has & 2) {
      const pts = time(9), dts = has === 3 ? time(14) : pts;
      packet.dts = this.#even(dts, kind);
      packet.pts = packet.dts + ((pts - dts) % WRAP + WRAP) % WRAP;
    }
    this.open[kind] = packet;
  }

  // Streams joined from parts restart their clock, and every clock wraps at 33 bits.
  #even(raw, kind) {
    if (this.clock === null) { this.clock = raw; return raw; }
    let t = raw + this.shift;
    t += Math.round((this.clock - t) / WRAP) * WRAP;
    // Sound can run a little behind the picture, so a small step back is not a restart.
    if (this.fresh && (t - this.clock > 5 * HZ || t - this.clock < -2 * HZ)) t = this.clock + this.step;
    this.fresh = false;
    this.shift = t - raw;
    if (kind === 'video') { if (t > this.clock && t - this.clock < HZ) this.step = t - this.clock; this.clock = t; }
    return t;
  }
  step = 3754;

  #close(kind) {
    const packet = this.open[kind];
    delete this.open[kind];
    if (packet) this[kind === 'video' ? 'picture' : 'sound'](packet.dts, packet.pts, Buffer.concat(packet.parts));
  }

  picture(dts, pts, data) {
    const track = this.video, units = nals(data);
    const sps = units.filter(u => (u[0] & 31) === 7), pps = units.filter(u => (u[0] & 31) === 8);
    if (sps.length && pps.length) {
      const key = Buffer.concat([...sps, ...pps]).toString('latin1');
      track.kind = track.kinds.findIndex(k => k.key === key);
      if (track.kind < 0) track.kind = track.kinds.push({ key, sps: sps.map(Buffer.from), pps: pps.map(Buffer.from) }) - 1;
    }
    if (track.kind === undefined) return; // nothing can be shown before the first parameter sets
    let size = 0, sync = sps.length > 0;
    for (const unit of units) {
      const type = unit[0] & 31;
      if (type === 5) sync = true;
      if (type >= 7 && type <= 12) continue; // described in the index, or only padding
      track.out.push(u32(unit.length), unit);
      size += unit.length + 4;
    }
    if (!size) return;
    const last = track.samples[track.samples.length - 1];
    if (dts === undefined) { if (last) last.size += size; return; } // the rest of the frame before
    if (last && dts <= last.dts) dts = last.dts + 1;
    track.samples.push({ size, dts, late: pts - dts, sync, kind: track.kind });
  }

  sound(_, pts, data) {
    const track = this.audio, old = this.carry.length;
    data = old ? Buffer.concat([this.carry, data]) : data;
    let i = 0, at;
    while (i + 7 <= data.length) {
      if (data[i] !== 0xff || (data[i + 1] & 0xf6) !== 0xf0) { i++; continue; }
      const size = ((data[i + 3] & 3) << 11) | (data[i + 4] << 3) | (data[i + 5] >> 5), header = data[i + 1] & 1 ? 7 : 9;
      if (size <= header) { i++; continue; }
      if (i + size > data.length) break;
      const kind = { type: (data[i + 2] >> 6) + 1, rate: (data[i + 2] >> 2) & 15, channels: ((data[i + 2] & 1) << 2) | (data[i + 3] >> 6) };
      track.kind ||= kind;
      if (!RATES[kind.rate] || !kind.channels) this.other = true;
      if (kind.rate !== track.kind.rate || kind.channels !== track.kind.channels) throw new Error('the sound changes format halfway');
      if (pts !== undefined) track.base ??= pts;
      // A packet's time belongs to the first frame that begins in it.
      if (i >= old && at === undefined && pts !== undefined) at = (pts - track.base) * RATES[kind.rate] / HZ;
      const gap = at === undefined ? 0 : Math.round(at - track.next);
      const last = track.samples[track.samples.length - 1];
      if (gap > 1024 && last) { last.length += gap; track.next += gap; } // silence keeps the rest in step
      if (gap >= -1024) {
        track.out.push(data.subarray(i + header, i + size));
        track.samples.push({ size: size - header, length: 1024 });
        track.next += 1024;
      }
      if (at !== undefined) at += 1024;
      i += size;
    }
    this.carry = Buffer.from(data.subarray(i));
  }

  #flush() {
    const parts = [];
    if (!this.written) parts.push(box('ftyp', Buffer.from('isom'), u32(512), Buffer.from('isomiso2avc1mp41')));
    let at = this.written + (parts[0]?.length || 0) + 8;
    const body = [];
    for (const track of [this.video, this.audio]) {
      for (let i = track.done || 0; i < track.samples.length; i++) {
        const { size, kind = 0 } = track.samples[i], last = track.chunks[track.chunks.length - 1];
        if (i === (track.done || 0) || last.kind !== kind) track.chunks.push({ at, count: 1, kind });
        else last.count++;
        at += size;
      }
      track.done = track.samples.length;
      body.push(...track.out);
      track.out = [];
    }
    if (body.length) parts.push(box('mdat', ...body));
    const bytes = Buffer.concat(parts);
    this.written += bytes.length;
    return bytes;
  }

  #index() {
    const { video, audio } = this;
    const begin = Math.min(video.samples[0].dts + video.samples[0].late, audio.base ?? Infinity);
    const pictures = video.samples.map((s, i, all) => (i + 1 < all.length ? all[i + 1].dts - s.dts : this.step));
    const { width, height, shape } = pictureSize(video.kinds[0].sps[0]);
    const tracks = [this.#track(1, video, HZ, pictures, video.samples[0].dts + video.samples[0].late - begin, video.samples[0].late,
      [Math.round(width * shape[0] / shape[1]), height],
      box('stsd', u32(0, video.kinds.length), ...video.kinds.map(({ sps, pps }) => {
        const size = pictureSize(sps[0]), sets = list => list.flatMap(unit => [u16(unit.length), unit]);
        return box('avc1', u32(0), u16(0, 1), Buffer.alloc(16), u16(size.width, size.height), u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24, 0xffff),
          box('avcC', u8(1, sps[0][1], sps[0][2], sps[0][3], 255, 0xe0 | sps.length), ...sets(sps), u8(pps.length), ...sets(pps)),
          box('pasp', u32(...size.shape)));
      })),
      box('stss', u32(0), table(video.samples.flatMap((s, i) => (s.sync ? [[i + 1]] : [])))),
      box('ctts', u32(0x01000000), table(runs(video.samples.map(s => s.late)))))];
    if (audio.samples.length) {
      const { type, rate, channels } = audio.kind;
      const config = u8(type << 3 | rate >> 1, (rate & 1) << 7 | channels << 3);
      tracks.push(this.#track(2, audio, RATES[rate], audio.samples.map(s => s.length), audio.base - begin, 0, null,
        box('stsd', u32(0, 1), box('mp4a', u32(0), u16(0, 1), u32(0, 0), u16(channels === 7 ? 8 : channels, 16), u32(0), u32(RATES[rate] * 65536),
          box('esds', u32(0), u8(3, 25, 0, 2, 0, 4, 17, 0x40, 0x15, 0, 0, 0), u32(0, 0), u8(5, 2), config, u8(6, 1, 2))))));
    }
    return box('moov', box('mvhd', u32(0, 0, 0, HZ, Math.max(...tracks.map(t => t.length)), 0x10000), u16(0x100, 0), u32(0, 0),
      MATRIX, Buffer.alloc(24), u32(tracks.length + 1)), ...tracks.map(t => t.box));
  }

  #track(id, track, scale, lengths, wait, skip, picture, ...description) {
    const media = lengths.reduce((sum, n) => sum + n, 0);
    // Frames are stored in decoding order; the last one shown can come before the last one stored.
    let clock = 0, shown = 0;
    track.samples.forEach((s, i) => { shown = Math.max(shown, clock + (s.late || 0) + lengths[i]); clock += lengths[i]; });
    const length = Math.round((shown - skip) * HZ / scale);
    // The two tracks rarely begin at the same moment; without this they drift apart.
    const edits = [...(wait > 0 ? [[wait, -1, 0x10000]] : []), [length, skip, 0x10000]];
    const far = track.chunks[track.chunks.length - 1].at > 0xffffffff;
    const chunks = track.chunks.map(({ at }) => (far ? u32(Math.floor(at / 2 ** 32), at) : u32(at)));
    return { length: wait + length, box: box('trak',
      box('tkhd', u32(3, 0, 0, id, 0, wait + length, 0, 0), u16(0, picture ? 0 : 1, picture ? 0 : 0x100, 0), MATRIX, u32(...(picture || [0, 0]).map(n => n * 65536))),
      box('edts', box('elst', u32(0), table(edits))),
      box('mdia',
        box('mdhd', u32(0, 0, 0, scale, media), u16(0x55c4, 0)),
        box('hdlr', u32(0, 0), Buffer.from(picture ? 'vide' : 'soun'), u32(0, 0, 0), Buffer.from('Koma\0')),
        box('minf', picture ? box('vmhd', u32(1, 0, 0)) : box('smhd', u32(0, 0)),
          box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
          box('stbl', ...description,
            box('stts', u32(0), table(runs(lengths))),
            box('stsc', u32(0), table(track.chunks.map((c, i) => [i + 1, c.count, (c.kind || 0) + 1]))),
            box('stsz', u32(0, 0), table(track.samples.map(s => [s.size]))),
            box(far ? 'co64' : 'stco', u32(0, chunks.length), ...chunks))))) };
  }
}
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

/** Whether a stream that begins with this piece can become an MP4. */
export function canRepack(piece) {
  try {
    const trial = new Mp4();
    trial.push(piece);
    return !trial.other && trial.video.samples.length > 0;
  } catch { return false; }
}
