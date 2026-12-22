import { download, playback } from './provider-media.js';

const anigato = 'https://anigato.lol';
const xanime = 'https://xanime.me';
const retryAfter = new Map();
// Anigato denies automated access. Keep its parser available for offline
// fixtures until the provider approves an integration for Koma.
const activeProviders = ['Xanime'];

async function json(url, referer, signal) {
  const result = await download(url, { referer, signal, metadata: true });
  return JSON.parse(result.bytes.toString());
}

// Android's embedded Node lacks ICU. Unicode property escapes in a regex
// literal prevent the whole server module from loading there.
function subtitleLabel(value) {
  const text = String(value || '').replace(/[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '')
    .replace(/[^a-zA-Z0-9 ()\-\u00a0-\uffff]/g, '').trim();
  return Array.from(text).slice(0, 40).join('') || 'Subtitles';
}

function tracks(items) {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 12).map(t => ({
    url: typeof t === 'string' ? t : t?.file || t?.url || t?.src,
    lang: subtitleLabel(t?.label || t?.lang || t?.language),
  })).filter(t => typeof t.url === 'string' && !/\.ass\b|thumbnail/i.test(t.url));
}

export async function anigatoSources({ id, ep, type }, signal, get = json) {
  const referer = anigato + '/watch/' + id + '/' + ep;
  const endpoint = anigato + '/api/watch/' + id + '/' + type + '/' + ep;
  const sources = [];
  for (const fast of [1, 0]) {
    const data = await get(endpoint + '?fast=' + fast + '&lib=0', referer, signal);
    const items = Array.isArray(data) ? data : [
      ...(Array.isArray(data?.streams) ? data.streams : []),
      ...(Array.isArray(data?.sources) ? data.sources : []),
      data?.video, data,
    ];
    for (const item of items.slice(0, 20)) {
      const url = typeof item === 'string' ? item : item?.url || item?.file || item?.src;
      const audio = String(item?.audio || item?.type || '').toLowerCase();
      if (typeof url !== 'string' || /^(sub|dub)/.test(audio) && !audio.startsWith(type)) continue;
      if (item?.anilistId && Number(item.anilistId) !== id || item?.episode && Number(item.episode) !== ep) continue;
      sources.push({ url, subtitles: tracks(item?.subtitles || item?.tracks || data?.subtitles) });
    }
    if (sources.length || data?.error || signal?.aborted) break;
  }
  return { sources, referer };
}

// Qwik stores fields as base-36 references. Read only the records needed
// for playback, without evaluating scripts or expanding arbitrary graphs.
function records(data) {
  const pool = data?._objs;
  if (!Array.isArray(pool) || pool.length > 80000) throw new Error('Bad provider data');
  function value(v) {
    if (typeof v !== 'string' || !/^[a-z0-9]{1,6}$/.test(v)) return v;
    const i = parseInt(v, 36);
    return i < pool.length ? pool[i] : v;
  }
  return pool.filter(n => n && typeof n === 'object' && !Array.isArray(n)).map(n => {
    const record = Object.create(null);
    for (const [key, ref] of Object.entries(n)) record[key] = value(ref);
    if (Array.isArray(record.track)) {
      record.track = record.track.slice(0, 12).map(value).map(t => typeof t === 'object' && t
        ? { file: value(t.file || t.url || t.src), label: value(t.label || t.lang) } : t);
    }
    return record;
  });
}

export async function xanimeSources({ id, ep, type }, signal, mediaOf, get = json) {
  const media = await mediaOf(id);
  const title = media?.title?.romaji || media?.title?.english;
  if (!title || signal.aborted) throw new Error('Missing title');
  const referer = xanime + '/';
  const query = async path => records(await get(xanime + path, referer, signal));
  const results = await query('/search/q-data.json?word=' + encodeURIComponent(title));
  const series = results.find(n => n.aniPath && (Number(n.al_id) === id ||
    (!Number(n.al_id) && media.idMal && Number(n.ani_id_mal) === media.idMal)));
  const path = series?.aniPath?.replace(/^\/watch\//, '/title/');
  if (!/^\/title\/[\w-]+$/.test(path)) throw new Error('No exact series');
  const episodes = await query(path + '/q-data.json');
  const episode = episodes.find(n => n.ep_id && Number(n.ep_index) === ep &&
    (!n.ani_id || String(n.ani_id) === String(series.ani_id)));
  if (!episode || !/^\d+$/.test(episode.ep_id)) throw new Error('No episode');
  const route = /^\/title\/\d+\/[\w-]+$/.test(episode.epPath) ? episode.epPath
    : '/title/' + Number(series.ani_id) + '/' + episode.ep_id + '-episode-' + ep;
  const rows = await query(route + '/q-data.json');
  const sources = rows.filter(n => String(n.ep_id) === String(episode.ep_id) &&
    String(n.src_type).toLowerCase() === type && typeof n.souPath === 'string')
    .map(n => ({ url: n.souPath, subtitles: tracks(n.track) }));
  return { sources, referer };
}

export async function providerWatch(name, params, signal, mediaOf) {
  if (!activeProviders.includes(name)) throw new Error('Provider disabled');
  if (retryAfter.get(name) > Date.now()) throw new Error('Provider resting');
  let result;
  try {
    result = name === 'Anigato' ? await anigatoSources(params, signal)
      : await xanimeSources(params, signal, mediaOf);
  } catch (error) {
    if (!signal.aborted && [403, 429].includes(error.status)) retryAfter.set(name, Date.now() + 60000);
    throw error;
  }
  const { sources, referer } = result;
  for (const source of sources.slice(0, 3)) {
    if (signal.aborted) break;
    try {
      const stream = await playback(referer, params.type)(source, signal);
      signal.throwIfAborted();
      const data = { ...stream, server: name, source: name.toLowerCase(), episode: params.ep };
      return { status: 200, data, body: JSON.stringify(data) };
    } catch { /* Another mirror may still be playable. */ }
  }
  throw new Error('No playable stream');
}

// Start additional lookups only on a slow or unsuccessful primary request.
// A failed fallback never replaces Koma's original diagnostic.
// Subs only: Xanime files some Japanese episodes as dubs (Konosuba episode 2 is
// episode 1 subbed), and its playlists carry no language to check that against.
export function withProviders(q, primary, resolve, delay = 1500, budget = 14000) {
  const id = Number(q.get('anilistId'));
  const ep = Number(q.get('ep'));
  const type = q.get('type') || 'sub';
  if (![id, ep].every(n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647) ||
      type !== 'sub' || q.has('server') || q.get('source') !== 'anikoto') return primary();
  const controller = new AbortController();
  const { signal } = controller;
  const names = activeProviders.filter(n => n !== q.get('avoidServer'));
  if (!names.length) return primary();
  return new Promise((done, reject) => {
    let original, failure, settled = false, started = 0, remaining = names.length;
    let timer, limit;
    function finish(result) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(limit);
      controller.abort();
      if (result) done(result);
      else reject(failure);
    }
    function next() {
      if (settled || started >= names.length || !remaining) return;
      clearTimeout(timer);
      const name = names[started++];
      if (started < names.length) timer = setTimeout(next, delay / 2);
      Promise.resolve().then(() => resolve(name, { id, ep, type }, signal)).then(result => {
        if (!signal.aborted) finish(result);
      }, () => {
        if (settled || !remaining) return;
        remaining--;
        if (!remaining && (original || failure)) finish(original);
        else next();
      });
    }
    timer = setTimeout(next, delay);
    limit = setTimeout(() => {
      remaining = 0;
      controller.abort();
      if (original || failure) finish(original);
    }, budget);
    Promise.resolve().then(() => primary(() => settled)).then(result => {
      if (settled) return;
      original = result;
      if (result.status === 200 || !remaining) finish(result);
      else next();
    }, error => {
      failure = error;
      if (!remaining) finish();
      else next();
    });
  });
}
