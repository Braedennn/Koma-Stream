// Koma on Linux: one window around the same server and interface as the phone apps.
import { app, BrowserWindow, Notification, dialog, ipcMain, powerSaveBlocker, session, shell, utilityProcess } from 'electron';
import { createWriteStream, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const REPO = 'Braedennn/Koma-Stream';
const home = app.getPath('userData'), portFile = join(home, 'koma-site.port'), sizeFile = join(home, 'window.json');
let win = null, site = '', quitting = false;

if (!app.requestSingleInstanceLock()) app.exit();
app.on('second-instance', () => { if (win?.isMinimized()) win.restore(); win?.focus(); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => { quitting = true; });

/** Starts both servers and answers with the address of the interface. */
async function startServers() {
  mkdirSync(home, { recursive: true });
  rmSync(portFile, { force: true });
  const server = utilityProcess.fork(join(app.isPackaged ? process.resourcesPath : join(here, 'build'), 'nodejs-project', 'main.js'), [], {
    env: { ...process.env, KOMA_HOME: home, KOMA_VERSION: app.getVersion(), QUIET: '1' }, stdio: 'inherit',
  });
  server.on('exit', () => {
    if (quitting) return;
    dialog.showErrorBox('Koma', 'Koma’s streaming part stopped. Please open Koma again.');
    app.quit();
  });
  for (;;) {
    const port = Number(await readFile(portFile, 'utf8').catch(() => 0));
    if (port) return `http://127.0.0.1:${port}`;
    await new Promise(done => setTimeout(done, 100));
  }
}

const on = (url, address) => { try { return new URL(url).origin === address; } catch { return false; } };
const outside = url => { if (/^https?:/.test(url)) shell.openExternal(url); };

function openWindow() {
  let size = {};
  try { size = JSON.parse(readFileSync(sizeFile, 'utf8')); } catch { /* the first start */ }
  win = new BrowserWindow({
    width: size.width || 1440, height: size.height || 900, minWidth: 420, minHeight: 500, title: 'Koma',
    backgroundColor: '#000', icon: join(here, 'icon.png'), autoHideMenuBar: true,
    webPreferences: { preload: join(here, 'preload.cjs'), sandbox: true, contextIsolation: true },
  });
  win.removeMenu();
  if (size.maximized) win.maximize();
  win.on('close', () => {
    try { writeFileSync(sizeFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch { /* the default size will do */ }
  });
  win.on('closed', () => { win = null; });

  let signingIn = false;
  const steer = (event, url) => {
    const { hostname: host, pathname, search, hash } = new URL(url);
    // AniList and MyAnimeList send you back to the address of the Windows app.
    if (host === 'localhost' && pathname.startsWith('/auth/')) {
      event.preventDefault();
      signingIn = false;
      return win.loadURL(site + pathname + search + hash);
    }
    if (on(url, site)) { signingIn = false; return; }
    // Signing in happens here, so that the answer comes back to Koma. Any other site opens in the browser.
    if (['anilist.co', 'myanimelist.net'].some(name => host === name || host.endsWith(`.${name}`)) && pathname.includes('/oauth')) signingIn = true;
    if (signingIn) return;
    event.preventDefault();
    outside(url);
  };
  win.webContents.on('will-navigate', event => steer(event, event.url));
  win.webContents.on('will-redirect', event => { if (event.isMainFrame) steer(event, event.url); });
  win.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
}

/* ---------- what the interface may ask ---------- */

const ours = event => event.senderFrame === win?.webContents.mainFrame && on(event.senderFrame.url, site);
const answer = (name, work) => ipcMain.handle(name, (event, ...args) => { if (ours(event)) return work(...args); });

const newer = (a, b) => {
  const [x, y] = [a, b].map(v => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};
let release = { at: 0 };
answer('version', async () => {
  const current = app.getVersion();
  if (Date.now() - release.at > 10 * 60e3) {
    const latest = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { signal: AbortSignal.timeout(15000) })
      .then(r => (r.ok ? r.json() : {})).then(r => String(r.tag_name || '').replace(/^v/, '')).catch(() => '');
    if (!latest) return { current, state: 'check_failed' };
    release = { at: Date.now(), latest };
  }
  return { current, latest: release.latest, outdated: newer(release.latest, current), state: 'done' };
});
answer('update', () => {
  if (release.latest && newer(release.latest, app.getVersion())) outside(`https://github.com/${REPO}/releases/latest`);
  else release.at = 0;
});

answer('notify', ({ title, body, url }) => {
  const note = new Notification({ title: String(title), body: String(body), icon: join(here, 'icon.png') });
  note.on('click', () => { win?.show(); if (/^\/[^/\\]/.test(url)) win?.loadURL(site + url); });
  note.show();
});

const filters = [{ name: 'Koma backup', extensions: ['json'] }];
answer('save', async text => {
  const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: 'Koma-backup.json', filters });
  if (canceled) return { ok: false, reason: 'canceled' };
  return writeFile(filePath, String(text)).then(() => ({ ok: true, filePath }), () => ({ ok: false, reason: 'The file could not be written.' }));
});
answer('read', async () => {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { filters, properties: ['openFile'] });
  if (canceled) return { ok: false, reason: 'canceled' };
  return readFile(filePaths[0], 'utf8').then(JSON.parse).then(data => ({ ok: true, data }), () => ({ ok: false, reason: 'Invalid backup file.' }));
});

// The computer must not fall asleep while it feeds a television.
let awake = null;
answer('casting', casting => {
  if (awake !== null) powerSaveBlocker.stop(awake);
  awake = casting ? powerSaveBlocker.start('prevent-app-suspension') : null;
});

let saving = null;
answer('stopDownload', () => saving?.abort());
ipcMain.on('download', (event, list) => {
  const begins = ours(event) && !saving;
  if (begins) saveFiles(JSON.parse(list));
  event.returnValue = begins; // can be set, but not read back
});

/** `list` is [[path, name], ...]: the video, and its subtitles if it has them. */
async function saveFiles(list) {
  saving = new AbortController();
  const { signal } = saving, folder = join(app.getPath('downloads'), 'Koma'), files = [];
  const tell = event => win?.webContents.executeJavaScript(`window.__komaDownload?.(${JSON.stringify(event)})`).catch(() => {});
  let part = '', full = false;
  try {
    mkdirSync(folder, { recursive: true });
    for (const [path, name] of list) {
      const file = join(folder, basename(name));
      try {
        if (!path.startsWith('/api/download/')) throw new Error('not an episode');
        const r = await fetch(site + path, { signal });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        part = `${file}.part`;
        let total = 0, told = 0;
        const count = new Transform({ transform(chunk, _, next) {
          total += chunk.length;
          if (total - told >= 5e6) {
            told = total;
            statfs(folder).then(disk => tell({ mb: Math.floor(total / 1e6), free: disk.bavail * disk.bsize })).catch(() => {});
          }
          next(null, chunk);
        } });
        await pipeline(Readable.fromWeb(r.body), count, createWriteStream(part), { signal });
        await rename(part, file);
        files.push(file);
      } catch (error) {
        full = error.code === 'ENOSPC';
        if (!files.length) throw error; // the video itself is there when only its subtitles failed
      }
    }
    // Before the page hears it: it may ask for the next episode at once.
    saving = null;
    tell({ done: folder.replace(`${app.getPath('home')}/`, ''), files });
  } catch {
    saving = null;
    tell({ error: 'The download stopped. Check your connection, then try again.', full });
  } finally {
    if (part) await rm(part, { force: true }).catch(() => {});
  }
}

// Not awaited: Electron is only ready once this file has run to its end.
app.whenReady().then(async () => {
  const allowed = new Set(['fullscreen', 'clipboard-sanitized-write']);
  session.defaultSession.setPermissionRequestHandler((_, permission, done) => done(allowed.has(permission)));
  openWindow();
  win.loadFile(join(here, 'splash.html'));
  site = await startServers();
  win?.loadURL(site);
});
