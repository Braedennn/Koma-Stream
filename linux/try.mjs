// Opens a built Koma for Linux, plays an episode and says what works: node linux/try.mjs <program> [pictures folder]
import { spawn, execSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';

const [program, pictures = 'linux/build/pictures'] = process.argv.slice(2);
mkdirSync(pictures, { recursive: true });
const wait = ms => new Promise(done => setTimeout(done, ms)), begun = Date.now();
let failed = 0;
const say = (ok, what, more = '') => { if (!ok) failed++; console.log(`${ok ? 'OK  ' : 'FAIL'} ${what} ${more} [${((Date.now() - begun) / 1000).toFixed(0)} s]`); };
const until = async (test, seconds) => { for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(500)) { const got = await test(); if (got) return got; } return null; };

const app = spawn(program, ['--remote-debugging-port=9333'], { stdio: ['ignore', 'inherit', 'inherit'] });
const gone = new Promise(done => app.on('exit', () => done(true)));
const target = await until(async () => (await fetch('http://127.0.0.1:9333/json').then(r => r.json()).catch(() => [])).find(t => t.type === 'page' && t.url.startsWith('http://127.0.0.1')), 60);
say(target, 'the app opens its interface', target?.url);
if (!target) process.exit(1);
const ws = new WebSocket(target.webSocketDebuggerUrl); await new Promise(done => { ws.onopen = done; });
let n = 0; const open = {};
ws.onmessage = e => { const m = JSON.parse(e.data); open[m.id]?.(m.result); };
const cmd = (method, params = {}) => new Promise(done => { open[++n] = done; ws.send(JSON.stringify({ id: n, method, params })); setTimeout(done, 20000); });
const run = async expression => (await cmd('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }))?.result?.value;
const shot = async name => writeFileSync(`${pictures}/${name}.png`, Buffer.from((await cmd('Page.captureScreenshot'))?.data || '', 'base64'));

say(await until(() => run(`document.querySelectorAll('a[href^="/anime/"], a[href^="/watch/"]').length > 10`), 40), 'the home page fills');
await wait(3000); await shot('home');
say(await run(`typeof process === 'undefined' && typeof require === 'undefined' && Object.keys(window.koma).join()`), 'the page has only the app\'s own hooks', await run('Object.keys(window.koma).join()'));
say(await until(() => run(`/\\d/.test(document.querySelector('#fv-version').textContent) && !/Checking/.test(document.querySelector('#fv-state').textContent)`), 20), 'the version line', await run(`document.querySelector('#fv-version').textContent + ' / ' + document.querySelector('#fv-state').textContent`));
say(await run(`!document.querySelector('[data-downloads-link]').hidden`), 'the Downloads page is offered');
say(await run(`fetch('/api/auth/config').then(r => r.json()).then(c => c.anilist.configured && c.myanimelist.configured)`), 'both sign-ins are set up');
say(await run(`fetch('/api/koma').then(r => r.json()).then(JSON.stringify)`), 'the server answers', await run(`fetch('/api/koma').then(r => r.json()).then(JSON.stringify)`));

await run(`location.href = '/watch/154587?ep=3'`);
say(await until(() => run(`(window.komaPlayer?.video.currentTime || 0) > 8`), 60), 'an episode plays', await run(`JSON.stringify({ t: window.komaPlayer?.video.currentTime, size: window.komaPlayer?.video.videoWidth + 'x' + window.komaPlayer?.video.videoHeight, frames: window.komaPlayer?.video.getVideoPlaybackQuality().totalVideoFrames, sound: window.komaPlayer?.video.webkitAudioDecodedByteCount })`));
await shot('watch');
await run(`window.komaPlayer.toggleFullscreen()`); await wait(2500);
say(await run(`!!document.fullscreenElement`), 'fullscreen'); await shot('fullscreen');
await run(`window.komaPlayer.toggleFullscreen()`); await wait(1000);
say(await run(`!!document.querySelector('[data-cast]:not([hidden])')`), 'Cast to TV is offered');

const q = 'anilistId=154587&ep=3&type=sub';
const heard = await run(`(async () => { const info = await fetch('/api/download/info?${q}').then(r => r.json()); if (!info.subtitles) return JSON.stringify(info);
  return new Promise(done => { window.__komaDownload = e => done(JSON.stringify(e)); if (!window.koma.download(JSON.stringify([['/api/download/subtitles?${q}', info.subtitles]]))) done('refused'); setTimeout(() => done('no answer'), 18000); }); })()`);
const file = (() => { try { return JSON.parse(heard).files[0]; } catch { return ''; } })();
say(file && existsSync(file) && /-->/.test(readFileSync(file, 'utf8')), 'a file is saved', heard?.slice(0, 200));
say(await run(`new Promise(done => { window.__komaDownload = e => done(!!e.error); window.koma.download(JSON.stringify([['/api/koma', '../../bad.json']])); setTimeout(() => done(false), 8000); })`) && !existsSync(`${homedir()}/bad.json`), 'other files are refused');

// Signing in happens in the window and comes back to it; other sites do not take its place.
const at = () => run('location.href');
await run(`location.href = 'https://example.com/'`); await wait(2500);
say((await at())?.startsWith('http://127.0.0.1'), 'another site leaves the window alone', await at());
for (const [name, host] of [['anilist', 'anilist.co'], ['myanimelist', 'myanimelist.net']]) {
  await run(`location.href = '/'`); await until(() => run(`!!window.koma && document.readyState === 'complete'`), 20);
  await run(`import('/js/account.js').then(m => m.startLogin('${name}'))`);
  const there = await until(async () => { const url = await at(); return url?.includes(host) && url; }, 25);
  say(there && await run(`typeof window.koma`) === 'undefined', `the ${name} sign-in page opens, without the app's hooks`, there?.slice(0, 60));
  await run(`location.href = 'http://localhost:4000/auth/${name}?error=access_denied&state=test'`);
  say(await until(async () => (await at())?.startsWith('http://127.0.0.1'), 15), 'and its answer comes back to Koma', await at());
}

const second = spawn(program, [], { stdio: 'ignore' });
say(await Promise.race([new Promise(done => second.on('exit', () => done(true))), wait(20000)]), 'a second start only shows the open window');
// The app may be gone before it answers.
cmd('Page.close').catch(() => {});
const ended = await Promise.race([gone, wait(15000)]);
await wait(1000);
const left = execSync('pgrep -af "nodejs-project|koma-stream" || true').toString().split('\n').filter(line => line && !/pgrep|try\.mjs|<defunct>/.test(line));
say(ended && !left.length, 'closing the window ends everything', left.join(' | ').slice(0, 200));
console.log(`kept: ${readdirSync(`${homedir()}/.config`).join()}`);
process.exit(failed ? 1 : 0);
