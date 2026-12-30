// Checks that every source Koma reads still delivers, all the way to the first
// piece of video or the first page, and reports the ones that don't to the same
// Discord channel as the app's problem reports.
//
//   node tools/source-check.mjs            print the result
//   node tools/source-check.mjs --report   also report what is broken
//
// Needs the streaming server built: npm ci && npm run build in servers/anivault-scraper
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const REPORT_URL = 'https://koma-anilist-auth.vercel.app/api/report';
const freePort = () => new Promise(done => {
  const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)); });
});
const [site, api] = [await freePort(), await freePort()];
const key = randomBytes(24).toString('hex');
Object.assign(process.env, {
  HOST: '127.0.0.1', QUIET: '1', KOMA_OFFLINE: '1', KOMA_ANIVAULT_URL: `http://127.0.0.1:${api}`,
  KOMA_ANIVAULT_KEY: key, ANIVAULT_API_KEY: key, KOMA_DATA_DIR: mkdtempSync(join(tmpdir(), 'koma-check-')),
});
const say = console.log;
console.log = console.error = () => {}; // the servers' own chatter
process.env.PORT = String(api);
await import('../servers/anivault-scraper/dist/server.js');
process.env.PORT = String(site);
await import('../server.js');

async function get(url, headers = {}) {
  const r = await fetch(new URL(url, `http://127.0.0.1:${site}`), { headers, signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `status ${r.status}`);
  return r;
}
const json = async (url, headers) => (await get(url, headers)).json();
const keyed = { 'x-anivault-api-key': key };
const first = text => text.split('\n').find(line => line && !line.startsWith('#'));

/** One source asked directly, so that a working one cannot hide a broken one. */
async function video(source, show, episode, type) {
  const stream = await json(`http://127.0.0.1:${api}/api/watch/${source}/${show}/${episode}/${type}`, keyed);
  if (stream.mp4ProxyUrl) {
    const r = await get(stream.mp4ProxyUrl, { ...keyed, Range: 'bytes=0-65535' });
    const { value } = await r.body.getReader().read();
    if (!value?.length) throw new Error('the video is empty');
    return;
  }
  if (!stream.hlsProxyUrl) throw new Error('no playable link');
  let url = new URL(stream.hlsProxyUrl, `http://127.0.0.1:${api}`).href;
  for (let depth = 0; depth < 3; depth++) {
    const r = await get(url, keyed);
    const bytes = Buffer.from(await r.arrayBuffer());
    if (!bytes.subarray(0, 7).equals(Buffer.from('#EXTM3U'))) {
      if (bytes.length < 10000) throw new Error(`the first piece of video is only ${bytes.length} bytes`);
      return;
    }
    const next = first(bytes.toString());
    if (!next) throw new Error('the playlist is empty');
    url = new URL(next, url).href;
  }
}

async function manga(source, id) {
  const { chapters } = await json(`/api/manga/${id}/chapters?source=${source}`);
  const chapter = chapters.find(c => !c.externalUrl);
  if (!chapter) throw new Error('no chapters');
  const { pageBase } = await json(`/api/manga/chapter/${chapter.id}`);
  const page = await (await get(`${pageBase}1`)).arrayBuffer();
  if (page.byteLength < 5000) throw new Error('the first page is empty');
}

const FRIEREN = 154587, FRIEREN_MANGA = 'b0b721ff-c388-4486-aa0f-c2b0bb321512';
const EMINENCE_MANGA = '77bee52c-d2d6-44ad-a33a-1734c1fe696a'; // MangaDex may not host Frieren
const checks = {
  'AniList catalogue': async () => { if (!(await json('/api/home')).season) throw new Error('no shows'); },
  'Anikoto, sub': () => video('anikoto', FRIEREN, 1, 'sub'),
  'Anikoto, dub': () => video('anikoto', FRIEREN, 1, 'dub'),
  'AnimeHeaven': () => video('animeheaven', FRIEREN, 1, 'sub'),
  'AniWorld, German dub': async () => { // Koma has already played its first piece when it answers
    const r = await json(`/api/stream/watch?source=anikoto&anilistId=${FRIEREN}&ep=1&type=dub&dubLang=de`);
    if (r.server !== 'Vidmoly') throw new Error('no German dub');
  },
  'MangaDex': () => manga('mangadex', EMINENCE_MANGA),
  'WeebCentral': () => manga('weebcentral', FRIEREN_MANGA),
  'Atsumaru': () => manga('atsumaru', FRIEREN_MANGA),
};

// These answer viewers but not GitHub's servers, so a 403 there says nothing.
const REFUSE_GITHUB = new Set(['WeebCentral', 'Atsumaru']);
const failing = async names => (await Promise.all(names.map(async name => {
  try { await checks[name](); say(`ok    ${name}`); return null; }
  catch (error) {
    if (process.env.GITHUB_ACTIONS && REFUSE_GITHUB.has(name) && /status 403/.test(error.message)) { say(`skip  ${name}: it refuses GitHub's servers`); return null; }
    say(`FAIL  ${name}: ${error.message}`); return [name, error.message];
  }
}))).filter(Boolean);

let broken = await failing(Object.keys(checks));
if (broken.length) {
  // A source that hiccups once is not a source that broke.
  await new Promise(done => setTimeout(done, 30000));
  say('Asking again…');
  broken = await failing(broken.map(([name]) => name));
}
if (broken.length && process.argv.includes('--report')) {
  const r = await fetch(REPORT_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ title: 'Daily check: a source is not working', app: 'Daily check', error: broken.map(b => b.join(': ')).join('\n') }),
  });
  say(r.ok ? 'Reported.' : `The report was not taken (${r.status}).`);
  if (!r.ok) process.exit(1); // GitHub then mails the owner instead
}
process.exit(process.argv.includes('--report') ? 0 : broken.length ? 1 : 0);
