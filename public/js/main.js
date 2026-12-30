// App shell: client-side routing, header state, search suggestions, My list syncing.
import { api } from './api.js';
import { isHidden, libraryIds, toggleList, watchedIds, hideFromContinue } from './store.js';
import { openShelfMenu } from './library.js';
import { $, $$, esc, errorBox, icon, meta, name, pretty, score, small, syncListButton, toast } from './ui.js';
import { home } from './views/home.js';
import { anime } from './views/anime.js';
import { watch } from './views/watch.js';
import { browse } from './views/browse.js';
import { manga } from './views/manga.js';
import { mangaDetail } from './views/manga-detail.js';
import { mangaReader } from './views/manga-reader.js';
import { schedule } from './views/schedule.js';
import { latest } from './views/latest.js';
import { list } from './views/list.js';
import { stats } from './views/stats.js';
import { downloads } from './views/downloads.js';
import { notFound } from './views/notfound.js';
import { initAudioBadges } from './streaming.js';
import { abandon, applyMotion, arrive, initMotion, isLitePhone, motionAllowed, swapView } from './motion.js';
import { initSettings } from './settings.js';
import { initSubtitles } from './subtitles.js';
import { initDialogs } from './dialog.js';
import { initNotifications } from './notify.js';
import { initPresence, presenceForRoute, setActivity } from './presence.js';
import { initVersion } from './version.js';
import { initWindow } from './window.js';
import { initTv, isTv } from './tv.js';

/* The Android shell injects `KomaAndroid`. With it the page is the app: the
   footer reports the app's own version ("Up to date") instead of presenting
   Koma as a web page, and the fine print says where the data really lives. */
if (window.KomaAndroid) {
  // The page is the app, not a web page: the stylesheet drops the site's own
  // furniture on `html.android` (the footer, and the player's volume slider,
  // which the device's own volume control replaces).
  document.documentElement.classList.add('android');
  const shell = window.KomaAndroid;
  const v = String(shell.version() || 'dev');
  const status = () => {
    try {
      const raw = shell.updateStatus?.();
      const info = raw ? JSON.parse(raw) : null;
      if (info?.current) return info;
    } catch (e) { /* fall back to the installed version */ }
    return { current: v, latest: v, outdated: false, state: 'idle', checking: false };
  };
  window.koma = {
    version: () => Promise.resolve(status()),
    notify: ({title, body, url}) => {
      const alert = document.createElement('button');
      alert.type = 'button';
      alert.className = 'btn btn-primary';
      alert.textContent = `${title} · ${body}`;
      alert.style.cssText = 'position:fixed;bottom:24px;right:24px;max-width:88vw;z-index:10001;white-space:normal';
      alert.addEventListener('click', () => { alert.remove(); go(url); });
      document.body.appendChild(alert);
      setTimeout(() => alert.remove(), 12000);
    },
    update: {
      check: () => {
        shell.updateCheck?.();
        shell.updateShow?.();
        return Promise.resolve(true);
      },
      apply: () => { shell.updateShow?.(); return Promise.resolve(true); },
      cancel: () => { shell.updateCancel?.(); return Promise.resolve(true); },
    },
  };
  if (!shell.isTv?.() && shell.pickBackup) {
    const pick = (payload = '') => new Promise(resolve => {
      if (window.komaBackupResult) return resolve({ ok: false, reason: 'A file dialog is already open.' });
      window.komaBackupResult = (text, reason) => {
        delete window.komaBackupResult;
        if (reason) return resolve({ ok: false, reason });
        try { resolve({ ok: true, data: text ? JSON.parse(text) : null, filePath: 'Koma-backup.json' }); }
        catch { resolve({ ok: false, reason: 'Invalid backup file.' }); }
      };
      try { shell.pickBackup(payload); }
      catch { window.komaBackupResult('', 'Could not open the file picker.'); }
    });
    window.koma.data = { save: pick, read: () => pick() };
  }
}
if (window.koma) {
  const fine = document.querySelector('.fine');
  if (fine) fine.textContent = fine.textContent.replace('in this browser', 'on this device');
}

/* The television build. The class goes on before anything is drawn, so the
   first page is already laid out for the sofa and the remote. */
const tv = isTv();
if (tv) initTv();
import { initScrollbar } from './scrollbar.js';
import { initPreviews, previewsOn } from './preview.js';
import { account, activeProviderLabel, cancelPairing, finishLogin, initAutoSync, nextAccount, pollPairing, profileUrl, savedAccounts, signOut, switchAccount, startLogin, startPairing, syncNow, syncPending } from './account.js';
import { initRoomUI, joinSession, leaveSession, room, roomUrl, waitForState } from './room.js';
import { initLinks } from './links.js';

// The links out to Discord and GitHub live in one file; the markup only names
// them, so the addresses are set here.
initLinks();

/* ---------- Koma stays in Koma ----------
 * Middle-click here is autoscroll, not "open in browser", and nothing drags out —
 * cover thumbnails dragged onto a browser tab would open the app's URL there, which
 * isn't what Koma is for. Dropping things onto the window doesn't navigate either. */
addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault(); });
addEventListener('dragstart', e => e.preventDefault());
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => e.preventDefault());

// A browser keeps its downloads to itself, so only the app has a page for them.
if ((window.KomaAndroid?.download && !window.KomaAndroid.isTv?.()) || window.koma?.download) document.querySelectorAll('[data-downloads-link]').forEach(a => { a.hidden = false; });

const routes = [
  [/^\/$/, home],
  [/^\/anime\/(\d+)\/?$/, anime],
  [/^\/watch\/(\d+)\/?$/, watch],
  [/^\/browse\/?$/, browse],
  [/^\/manga\/([0-9a-f-]{36})\/?$/i, mangaDetail],
  [/^\/manga\/?$/, manga],
  [/^\/read\/([A-Za-z0-9_-]{1,80})\/?$/i, mangaReader],
  [/^\/schedule\/?$/, schedule],
  [/^\/latest\/?$/, latest],
  [/^\/list\/?$/, list],
  [/^\/stats\/?$/, stats],
  [/^\/downloads\/?$/, downloads],
  [/^\/auth\/(anilist|myanimelist)\/?$/, authAccount],
  [/^\/join\/?$/, joinView],
];

/* ---------- watch together ---------- */
// An invite lands here: /join?code=…&host=…&port=… on the viewer's own Koma.
// We join the session and hand the screen to the host's episode.
async function joinView(root, { query, alive }) {
  const code = (query.get('code') || '').trim().toUpperCase();
  if (!code) {
    root.innerHTML = '<div class="lost"><h1>No session code</h1><p>Open Koma and choose Watch together → Join a session.</p></div>';
    return;
  }
  root.innerHTML = `<div class="lost"><h1>Joining the session…</h1><p>Code ${esc(code)}</p></div>`;
  try {
    await joinSession({ code, host: query.get('host') || '', port: Number(query.get('port')) || 4000 });
  } catch (err) {
    root.innerHTML = `<div class="lost"><h1>Couldn’t join the session</h1><p>${esc(err.message)}</p></div>`;
    return;
  }
  if (!alive()) return;
  // The room may not have said where the host is yet: wait a moment for it.
  const s = await waitForState(5000);
  if (!alive()) return;
  if (location.pathname !== '/join') return; // the room already moved us there
  if (s?.animeId) { go(roomUrl(s)); return; }
  toast('Joined the session — waiting for the host');
  go('/');
}
// The host moved to another episode: a viewer follows.
addEventListener('koma:room-goto', e => {
  const url = e.detail;
  if (!url) return;
  if (url.split('?')[0] === location.pathname) return; // already where the host is
  go(url);
});

/* ---------- account ---------- */
// The provider sends the callback to /auth/anilist or /auth/myanimelist.
// Finish the exchange, then show the synchronized library.
async function authAccount(root, { params }) {
  const name = params[0];
  const label = name === 'myanimelist' ? 'MyAnimeList' : 'AniList';
  root.innerHTML = `<div class="lost"><h1>Signing you in…</h1><p>Getting your ${label} list.</p></div>`;
  try {
    const result = await finishLogin(name);
    const user = result.user;
    history.replaceState(null, '', `/auth/${name}`); // don't leave the code or token in the address bar
    toast(result.syncError
      ? `Signed in as ${user.name} · the first sync will retry`
      : `Signed in as ${user.name} · your ${label} list is synced`);
    go('/list', { replace: true });
  } catch (err) {
    history.replaceState(null, '', `/auth/${name}`);
    root.innerHTML = `<div class="lost"><h1>Sign-in didn’t finish</h1><p>${esc(err.message)}</p><p><a class="btn btn-ghost btn-sm" href="/">Back to Koma</a></p></div>`;
  }
}

let pairingSession = null;
let pairingSequence = 0;
let pairingTimer = 0;

function accountPairingPanel() {
  let panel = $('#account-pairing');
  if (panel) return panel;
  const dlg = $('#account-setup');
  const body = dlg.querySelector('.modal-body');
  body.querySelector(':scope > p:not(.modal-err)')?.classList.add('account-intro');
  body.querySelector(':scope > .modal-actions')?.classList.add('account-default-actions');
  panel = document.createElement('div');
  panel.id = 'account-pairing';
  panel.className = 'tv-pairing';
  panel.hidden = true;
  panel.innerHTML = `
    <div class="tv-pairing-layout">
      <canvas class="tv-pairing-qr" role="img" aria-label="QR code for phone pairing"></canvas>
      <div class="tv-pairing-steps">
        <h3>Continue on your phone</h3>
        <ol>
          <li>Scan the QR code on the same Wi-Fi, then open the provider authorization.</li>
          <li>Approve access. The phone will try to open <b>localhost</b>; its browser error is expected.</li>
          <li>Copy the localhost callback URL after approval, return to the pairing tab, and paste it. Koma adds <b>http://</b> if needed.</li>
        </ol>
        <p class="tv-pairing-status" data-pairing-status role="status" aria-live="polite"></p>
      </div>
    </div>
    <div class="tv-pairing-signing" data-pairing-signing hidden tabindex="-1" role="status" aria-live="polite" aria-atomic="true">
      <span class="tv-pairing-spinner" aria-hidden="true"></span>
      <h3>Signing you in…</h3>
      <p data-pairing-signing-note></p>
    </div>
    <code class="tv-pairing-url" data-pairing-url></code>
    <div class="modal-actions">
      <button class="btn btn-primary btn-sm" type="button" data-pairing-retry hidden>Try again</button>
      <button class="btn btn-ghost btn-sm" type="button" data-pairing-cancel>Back</button>
    </div>`;
  body.querySelector('.account-default-actions').before(panel);
  return panel;
}

function resetPairingSigningIn() {
  $('#account-setup').classList.remove('pairing-signing-in');
  const panel = $('#account-pairing');
  if (!panel) return;
  panel.classList.remove('is-signing');
  panel.removeAttribute('aria-busy');
  panel.querySelector('[data-pairing-signing]').hidden = true;
}

function showPairingSigningIn(session) {
  if (pairingSession !== session || !$('#account-setup').open) return;
  const dlg = $('#account-setup');
  const panel = accountPairingPanel();
  const splash = panel.querySelector('[data-pairing-signing]');
  panel.classList.add('is-signing');
  panel.setAttribute('aria-busy', 'true');
  panel.querySelector('[data-pairing-signing-note]').textContent = `Finishing your ${session.label} connection. Your list will sync in the background.`;
  dlg.classList.add('pairing-signing-in');
  $('#account-setup-title').textContent = `Connect ${session.label}`;
  splash.hidden = false;
  splash.focus({ preventScroll: true });
}

function resetAccountChooser() {
  const dlg = $('#account-setup');
  $('#account-setup-title').textContent = 'Connect your account';
  dlg.querySelector('.provider-choices').hidden = false;
  dlg.querySelector('.account-intro')?.removeAttribute('hidden');
  dlg.querySelector('.account-default-actions')?.removeAttribute('hidden');
  const saved = savedAccounts();
  for (const item of dlg.querySelectorAll('[data-provider]')) {
    item.disabled = false;
    const known = saved.find(entry => entry.provider === item.dataset.provider);
    item.querySelector('small').textContent = !known ? 'Sync your anime list and progress'
      : known.active ? `Using ${known.user.name} · select to sign in as someone else` : `Signed in as ${known.user.name} · select to switch`;
  }
  resetPairingSigningIn();
  const panel = $('#account-pairing');
  if (panel) panel.hidden = true;
  $('#auth-err').hidden = true;
}

async function stopPairing() {
  pairingSequence++;
  clearTimeout(pairingTimer);
  const session = pairingSession;
  pairingSession = null;
  if (session) await cancelPairing(session.id);
}

let profileChanging = false;
addEventListener('koma:profile-request', async event => {
  if (profileChanging || !window.komaProfiles) return;
  profileChanging = true;
  dispatchEvent(new Event('koma:route'));
  await Promise.allSettled([stopPairing(), leaveSession()]);
  if (event.detail === 'edit') window.komaProfiles.edit();
  else if (event.detail === 'delete') window.komaProfiles.remove();
  else window.komaProfiles.switch();
});

function showAccountChooser() {
  const dlg = $('#account-setup');
  stopPairing();
  resetAccountChooser();
  dlg.showModal();
}

function drawPairingCode(canvas, qrcode, text) {
  const code = qrcode(0, 'M');
  code.addData(text);
  code.make();
  const quiet = 4;
  const scale = 8;
  const count = code.getModuleCount();
  canvas.width = (count + quiet * 2) * scale;
  canvas.height = canvas.width;
  const context = canvas.getContext('2d');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = '#000';
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (code.isDark(row, col)) context.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
    }
  }
}

function queuePairingPoll(session, delay = 1200) {
  clearTimeout(pairingTimer);
  pairingTimer = setTimeout(() => pollPairingSession(session), delay);
}

function pairingProblem(session, message, startOver = false) {
  if (pairingSession !== session) return;
  clearTimeout(pairingTimer);
  session.startOver = startOver;
  const panel = accountPairingPanel();
  const wasSigningIn = panel.classList.contains('is-signing');
  resetPairingSigningIn();
  $('#account-setup-title').textContent = `Connect ${session.label} with your phone`;
  panel.querySelector('[data-pairing-status]').textContent = message;
  panel.querySelector('[data-pairing-retry]').hidden = false;
  panel.querySelector('[data-pairing-retry]').textContent = startOver ? 'Start again' : 'Try again';
  if (wasSigningIn) panel.querySelector('[data-pairing-retry]').focus({ preventScroll: true });
  $('#auth-err').hidden = true;
}

async function pollPairingSession(session) {
  if (pairingSession !== session || !$('#account-setup').open || session.busy) return;
  session.busy = true;
  try {
    const result = await pollPairing(session.name, session.id, () => pairingSession === session, {
      onSigningIn: () => showPairingSigningIn(session),
    });
    if (pairingSession !== session) return;
    if (result.status === 'waiting') {
      if (Date.now() >= session.expiresAt) pairingProblem(session, 'This pairing request expired. Start again.', true);
      else queuePairingPoll(session);
      return;
    }
    if (result.status === 'expired' || result.status === 'cancelled') {
      pairingProblem(session, 'This pairing request is no longer active. Start again.', true);
      return;
    }
    if (result.status === 'error') {
      pairingProblem(session, `${session.label} did not approve this sign-in (${result.error || 'provider error'}).`, true);
      return;
    }
    if (result.status === 'complete') {
      pairingSession = null;
      clearTimeout(pairingTimer);
      toast(result.syncing
        ? `Signed in as ${result.user.name} · syncing your ${session.label} list in the background`
        : result.syncError
          ? `Signed in as ${result.user.name} · the first sync will retry`
          : `Signed in as ${result.user.name} · your ${session.label} list is synced`);
      resetPairingSigningIn();
      $('#account-setup').close('done');
      return;
    }
    pairingProblem(session, 'The pairing service gave an unexpected answer. Try again.');
  } catch (err) {
    pairingProblem(session, err.message || 'Pairing could not finish. Try again.');
  } finally {
    session.busy = false;
  }
}

async function beginPairing(name) {
  const dlg = $('#account-setup');
  const error = $('#auth-err');
  await stopPairing();
  const sequence = pairingSequence;
  try {
    // The generator is bundled and runs locally; no pairing URL is sent to a
    // third-party QR service.
    const { default: qrcode } = await import('./lib/qrcode.js');
    if (sequence !== pairingSequence || !dlg.open) return;
    const data = await startPairing(name, () => sequence === pairingSequence && dlg.open);
    if (sequence !== pairingSequence || !dlg.open) {
      cancelPairing(data.id);
      return;
    }
    const label = name === 'myanimelist' ? 'MyAnimeList' : 'AniList';
    const session = { ...data, name, label, busy: false, startOver: false };
    pairingSession = session;
    const panel = accountPairingPanel();
    resetPairingSigningIn();
    drawPairingCode(panel.querySelector('canvas'), qrcode, data.url);
    panel.querySelector('[data-pairing-url]').textContent = data.url;
    panel.querySelector('[data-pairing-status]').textContent = 'Waiting for your phone…';
    panel.querySelector('[data-pairing-retry]').hidden = true;
    dlg.querySelector('.provider-choices').hidden = true;
    dlg.querySelector('.account-intro').hidden = true;
    dlg.querySelector('.account-default-actions').hidden = true;
    $('#account-setup-title').textContent = `Connect ${label} with your phone`;
    panel.hidden = false;
    error.hidden = true;
    panel.querySelector('[data-pairing-cancel]').focus({ preventScroll: true });
    queuePairingPoll(session, 700);
  } catch (err) {
    if (sequence !== pairingSequence) return;
    await stopPairing();
    resetAccountChooser();
    error.textContent = err.message || 'Phone pairing could not start.';
    error.hidden = false;
  }
}

$('#account-setup').addEventListener('click', async e => {
  const dlg = $('#account-setup');
  if (e.target.closest('[data-pairing-cancel]')) { dlg.close('cancel'); return; }
  if (e.target.closest('[data-pairing-retry]')) {
    const session = pairingSession;
    if (!session) return;
    $('#auth-err').hidden = true;
    if (session.startOver) await beginPairing(session.name);
    else {
      accountPairingPanel().querySelector('[data-pairing-retry]').hidden = true;
      queuePairingPoll(session, 0);
    }
    return;
  }
  const button = e.target.closest('[data-provider]');
  if (!button) return;
  if (!savedAccounts().find(item => item.provider === button.dataset.provider)?.active && useAccount(button.dataset.provider)) {
    dlg.close('done');
    return;
  }
  const error = $('#auth-err');
  error.hidden = true;
  for (const item of dlg.querySelectorAll('[data-provider]')) item.disabled = true;
  try {
    if (tv) await beginPairing(button.dataset.provider);
    else await startLogin(button.dataset.provider);
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
    for (const item of dlg.querySelectorAll('[data-provider]')) item.disabled = false;
  }
});
$('#account-setup').addEventListener('close', () => {
  stopPairing();
  resetAccountChooser();
});
addEventListener('koma:account-chooser', showAccountChooser);

function useAccount(name) {
  if (!switchAccount(name)) return false;
  toast(`Now using ${activeProviderLabel()} as ${account().name}`);
  return true;
}

function paintAccount() {
  const user = account();
  const label = activeProviderLabel();
  const next = nextAccount();
  const box = $('#acct');
  box.innerHTML = user
    ? `<button class="acct-btn" type="button" aria-haspopup="menu" aria-expanded="false" title="${esc(user.name)}">
        ${user.avatar ? `<img src="${esc(user.avatar)}" alt="">` : `<span>${esc(user.name[0] || '?')}</span>`}</button>
       <div class="acct-menu" role="menu" hidden>
         <p>Signed in to ${esc(label)} as<b>${esc(user.name)}</b></p>
         <p class="sync-pending" hidden></p>
         <button type="button" role="menuitem" data-acct="sync">${icon('reload')}Sync now</button>
         <a role="menuitem" href="${esc(profileUrl(user))}" target="_blank" rel="noopener">${icon('external')}My ${esc(label)}</a>
         <button type="button" role="menuitem" data-acct="${next.provider ? 'use' : 'add'}" data-use="${next.provider}">${icon('users')}${esc(next.label)}</button>
         <button type="button" role="menuitem" data-acct="out">${icon('x')}Sign out</button>
       </div>`
    : `<button class="btn btn-ghost btn-sm acct-in" type="button" data-acct="in">Sign in</button>`;
}
$('#acct').addEventListener('click', async e => {
  const btn = e.target.closest('.acct-btn');
  const menu = $('.acct-menu');
  if (btn) { menu.hidden = !menu.hidden; btn.setAttribute('aria-expanded', !menu.hidden); return; }
  const item = e.target.closest('[data-acct]');
  const act = item?.dataset.acct;
  if (menu) menu.hidden = true;
  if (act === 'in' || act === 'add') showAccountChooser();
  else if (act === 'use') useAccount(item.dataset.use);
  else if (act === 'out') {
    const label = activeProviderLabel();
    signOut();
    toast(`Signed out of ${label || 'the account'}. ${account() ? `Now using ${activeProviderLabel()}.` : 'Your list stays in Koma.'}`);
  }
  else if (act === 'sync') {
    toast(`Syncing with ${activeProviderLabel()}…`);
    syncNow().then(() => toast(`Synced with ${activeProviderLabel()}`)).catch(err => toast(err.message));
  }
  if (act && $('.acct-btn')) paintSyncLine(); // the pending count may be stale from the last paint
});
document.addEventListener('click', e => { if (!e.target.closest('#acct')) { const m = $('.acct-menu'); if (m) m.hidden = true; } });
addEventListener('koma:account', paintAccount);
addEventListener('koma:sync-error', e => toast(`${activeProviderLabel() || 'Account'}: ${e.detail}`));
function paintSyncLine() {
  const el = $('#acct .sync-pending');
  if (!el) return;
  const n = syncPending();
  el.hidden = !n;
  if (n) el.textContent = n === 1 ? '1 change waiting to sync…' : `${n} changes waiting to sync…`;
}
addEventListener('koma:sync', paintSyncLine);
paintAccount();
paintSyncLine();
syncNow().catch(err => toast(`${activeProviderLabel() || 'Account'}: ${err.message}`)); // pull your list every launch
initAutoSync(); // mid-session pulls + pending-push flushes
const html = document.documentElement;
const header = $('#top');

/* ---------- the navigation drawer ----------
   The bottom bar is gone: the header carries the navigation now. When the
   header has no room for the links - a narrow window - the menu button opens
   them in a drawer instead. */
const menuBtn = $('#menu-btn');
const menuDlg = $('#menu');
const menuBack = $('#menu-back');

function closeMenu() {
  if (menuDlg?.open) menuDlg.close();
}
if (menuBtn && menuDlg) {
  menuBtn.addEventListener('click', () => {
    if (menuDlg.open) { closeMenu(); return; }
    // An iPhone has no back button, and its back swipe opens this menu.
    if (menuBack) menuBack.hidden = !window.KomaAndroid?.ios || history.length < 2;
    menuDlg.showModal();
    menuBtn.setAttribute('aria-expanded', 'true');
  });
  menuDlg.addEventListener('close', () => menuBtn.setAttribute('aria-expanded', 'false'));
  // The backdrop closes it, and so does a link: the router takes the link
  // from there.
  menuDlg.addEventListener('click', e => {
    if (e.target === menuDlg || e.target.closest('a[href]')) closeMenu();
  });
  menuBack?.addEventListener('click', () => { closeMenu(); history.back(); });
}

/* On a phone a swipe from the left edge opens the menu too. Android asks for
   it here when its own back swipe took the touch. */
let swiped = 0;
window.__komaMenu = () => {
  if (menuDlg?.open && Date.now() - swiped < 3000) return true; // the page was first to see this swipe
  if (tv || !menuBtn?.getClientRects().length || window.komaPlayer?.isFullscreen || $('dialog[open]')) return false;
  menuBtn.click();
  swiped = Date.now();
  return true;
};
if (window.KomaAndroid && !tv) {
  let from = null, opened = false;
  const options = { capture: true, passive: true };
  addEventListener('touchstart', e => {
    const { clientX: x, clientY: y } = e.touches[0];
    opened = false;
    from = e.touches.length === 1 && x < 30 && !e.target.closest('input, .kp-scrub') ? { x, y } : null;
  }, options);
  addEventListener('touchmove', e => {
    if (!from) return;
    const x = e.touches[0].clientX - from.x, y = Math.abs(e.touches[0].clientY - from.y);
    if (y > 30 && y > x) from = null; // scrolling
    else if (x > 50) { from = null; opened = window.__komaMenu(); }
  }, options);
  // The manga reader would turn a page on the same swipe.
  addEventListener('touchend', e => { if (opened) e.stopPropagation(); }, options);
}

/* The shell asks before it leaves the page: whatever is open takes the back
   button first - the drawer, a panel, a question. */
window.__komaBack = () => {
  // The television has one back path for every panel, including the open
  // drop-downs and the history behind the page.
  if (tv && window.__komaTv?.back?.()) return true;
  if (menuDlg?.open) { closeMenu(); return true; }
  const open = [...document.querySelectorAll('dialog[open]')].pop();
  if (open) { open.close('cancel'); return true; }
  const select = document.querySelector('.select.open');
  if (select) { select._close?.(true); return true; }
  return Boolean(window.komaPlayer?.exitFullscreen());
};

/* ---------- light / dark ---------- */
// The theme is set on <html> before the first paint (see index.html); this only
// keeps the browser's chrome colour in step. The switch itself lives in the
// settings panel.
function applyTheme(dark) {
  html.dataset.theme = dark ? 'dark' : 'light';
  try { localStorage.setItem('koma.theme', dark ? 'dark' : 'light'); } catch { /* private mode */ }
  $('meta[name="theme-color"]')?.setAttribute('content', dark ? '#000000' : '#FFFFFF');
}
applyTheme(html.dataset.theme === 'dark');

// The settings panel edits the same preferences the player uses. Changing the
// language here tells any open watch page to follow.
initSettings({
  onTheme: theme => applyTheme(theme !== 'light'),
  onAudio: () => dispatchEvent(new CustomEvent('koma:audio')),
});
initSubtitles();

// A dialog is its own little page: the page behind it stands still while it
// is open.
initDialogs();

/* ---------- routing ---------- */
history.scrollRestoration = 'manual';
let current = 0;

export function go(url, { replace = false } = {}) {
  history.replaceState({ ...history.state, y: scrollY }, '');
  history[replace ? 'replaceState' : 'pushState']({ y: 0 }, '', url);
  render({ focus: true });
}

async function render({ y = 0, focus = false } = {}) {
  const { pathname } = location;
  let view = notFound;
  let params = [];
  for (const [re, fn] of routes) {
    const m = pathname.match(re);
    if (m) { view = fn; params = m.slice(1); break; }
  }
  dispatchEvent(new Event('koma:route')); // lets the outgoing page clean up (the player, mainly)
  const app = $('#app');
  const root = document.createElement('div');
  html.classList.remove('has-hero');
  html.classList.toggle('manga-reader-open', view === mangaReader);
  closeSuggest();
  syncSearchScope();
  markNav(pathname);
  scrollTo(0, 0);
  if (focus) app.focus({ preventScroll: true });

  const id = ++current;
  const ctx = { params, query: new URLSearchParams(location.search), alive: () => id === current && root.isConnected };
  // The page you're on is the default presence; the watch and anime pages
  // replace it with something more specific once they know their details.
  setActivity(presenceForRoute(pathname));

  // hand the screen over: the new page goes in at once, the old one lifts away
  swapView(app, root);

  try { await view(root, ctx); }
  catch (err) {
    if (ctx.alive()) { html.classList.remove('has-hero'); errorBox(root, err, () => render()); }
  }
  if (!ctx.alive()) { abandon(root); return; }
  arrive(root);
  initAudioBadges(root);
  initNotifications(); // desktop air toasts — no-op in a normal browser
  solidHeader();
  if (y && ctx.alive()) requestAnimationFrame(() => scrollTo(0, y));
  // The television restores its focus here: the new page is in, so the place
  // the viewer left can be found again.
  dispatchEvent(new Event('koma:rendered'));
}

export function markNav(path = location.pathname) {
  const here = path + location.search;
  const links = $$('.nav a, .menu-nav a');
  // A link with a query (Trending) wins over the plain page link (Browse) when it matches.
  const queryHit = links.some(a => a.getAttribute('href').includes('?') && here.startsWith(a.getAttribute('href')));
  for (const a of links) {
    const href = a.getAttribute('href');
    const on = href === '/' ? path === '/' : href.includes('?') ? here.startsWith(href) : (path.startsWith(href) || (href === '/manga' && path.startsWith('/read/'))) && !queryHit;
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  }
}

addEventListener('popstate', e => render({ y: e.state?.y || 0 }));
addEventListener('koma:url', () => markNav());

document.addEventListener('click', e => {
  const a = e.target.closest('a[href]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target || a.hasAttribute('download')) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  e.preventDefault();
  if (url.pathname === location.pathname && url.search === location.search && url.hash) {
    document.getElementById(decodeURIComponent(url.hash.slice(1)))?.scrollIntoView({ behavior: motionAllowed() && !isLitePhone() ? 'smooth' : 'auto' });
    return;
  }
  go(url.pathname + url.search + url.hash);
});

/* ---------- header: transparent over hero images, solid once you scroll ---------- */
let headerSolid = null;
function solidHeader() {
  const on = scrollY > 30 || !html.classList.contains('has-hero');
  if (on === headerSolid) return;
  headerSolid = on;
  header.classList.toggle('solid', on);
}
let headerFrame = 0;
addEventListener('scroll', () => {
  if (headerFrame) return;
  headerFrame = requestAnimationFrame(() => { headerFrame = 0; solidHeader(); });
}, { passive: true });

/* ---------- images fade in once loaded ---------- */
const loaded = e => { if (e.target.classList?.contains('fade')) e.target.classList.add('loaded'); };
document.addEventListener('load', loaded, true);
document.addEventListener('error', loaded, true);

/* ---------- My list buttons anywhere on the page ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-list]');
  if (!b) return;
  e.preventDefault();
  // The + on a poster opens the library menu instead of toggling the list.
  if (b.hasAttribute('data-shelf-open')) { openShelfMenu(b, Number(b.dataset.shelfOpen)); return; }
  toast(toggleList(Number(b.dataset.list)) ? 'Added to My list' : 'Removed from My list');
});

/* ---------- taking a show out of Continue watching ---------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-continue-remove]');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  // The button can also sit in the preview strip, outside the card.
  const card = b.closest('.card')
    || $(`.card [data-continue-remove="${b.dataset.continueRemove}"]`)?.closest('.card');
  const track = card?.closest('.track');   // before the card leaves the page
  hideFromContinue(Number(b.dataset.continueRemove));
  card?.remove();
  // A rail with nothing left in it goes away with its last card.
  if (track && !track.querySelector('.card')) track.closest('section.row')?.remove();
  toast('Taken out of Continue watching');
});
function syncList() {
  const n = libraryIds().length;
  for (const c of $$('[data-count]')) { c.textContent = n; c.hidden = !n; }
  $$('[data-list]').forEach(syncListButton);
}
addEventListener('koma:store', syncList);
addEventListener('koma:shelf', syncList);
addEventListener('koma:continue', syncList);
addEventListener('koma:remote-continue', syncList);
syncList();

/* ---------- header search with suggestions ---------- */
const form = $('.search');
const input = $('#q');
const box = $('#suggest');
let items = [];
let active = -1;
let timer;
let searchSection = '';
const mangaSearchRoute = (path = location.pathname) => path === '/manga' || path.startsWith('/manga/') || path.startsWith('/read/');

function syncSearchScope() {
  const section = mangaSearchRoute() ? 'manga' : 'anime';
  if (section !== searchSection) {
    if (searchSection) {
      clearTimeout(timer);
      input.value = '';
      items = [];
      box.innerHTML = '';
      closeSuggest();
    }
    searchSection = section;
  }
  const label = section === 'manga' ? 'manga' : 'anime';
  form.action = section === 'manga' ? '/manga' : '/browse';
  form.setAttribute('aria-label', `Search ${label}`);
  input.placeholder = `Search ${label}`;
  $('.search-field .sr').textContent = `Search ${label}`;
}

function closeSuggest() {
  box.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  active = -1;
}
function highlight() {
  $$('[role="option"]', box).forEach((li, i) => li.setAttribute('aria-selected', i === active));
  active >= 0 ? input.setAttribute('aria-activedescendant', `sg-${active}`) : input.removeAttribute('aria-activedescendant');
}
function paint(q, section = searchSection) {
  const manga = section === 'manga';
  box.innerHTML = items.map((a, i) => `<li role="option" id="sg-${i}" aria-selected="false">
      ${manga ? `<a href="/manga/${a.id}" tabindex="-1"><img src="${esc(a.coverSmall || a.cover)}" alt="">
        <span><b>${esc(a.title)}</b><small>${esc(meta(a.year, a.lastChapter ? `Chapter ${a.lastChapter}` : 'Manga'))}</small></span><span></span></a>`
      : `<a href="/anime/${a.id}" tabindex="-1"><img src="${esc(small(a))}" alt="">
        <span><b>${esc(name(a))}</b><small>${esc(meta(pretty(a.format), a.seasonYear))}</small></span>
        ${score(a) ? `<span class="sc">${icon('star')}${score(a)}</span>` : '<span></span>'}</a>`}</li>`).join('')
    + `<li role="option" class="all" id="sg-${items.length}" aria-selected="false"><a href="${manga ? '/manga' : '/browse'}?search=${encodeURIComponent(q)}" tabindex="-1">${items.length ? 'See all results' : 'No quick matches. Search everything'}${icon('right')}</a></li>`;
  box.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  active = -1;
  highlight();
}
input.addEventListener('input', () => {
  clearTimeout(timer);
  const q = input.value.trim();
  if (q.length < 2) return closeSuggest();
  const section = searchSection;
  timer = setTimeout(async () => {
    try {
      const { media } = await api((section === 'manga' ? '/manga/suggest?q=' : '/suggest?q=') + encodeURIComponent(q));
      if (q !== input.value.trim() || section !== searchSection) return;
      items = media;
      paint(q, section);
    } catch { closeSuggest(); }
  }, 200);
});
input.addEventListener('focus', () => { if (input.value.trim().length >= 2 && box.innerHTML) { box.hidden = false; input.setAttribute('aria-expanded', 'true'); } });
input.addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeSuggest(); input.blur(); return; }
  if (box.hidden) return;
  const n = items.length + 1;
  if (e.key === 'ArrowDown') { active = (active + 1) % n; highlight(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { active = (active - 1 + n) % n; highlight(); e.preventDefault(); }
  else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); $$('a', box)[active].click(); input.blur(); }
});
document.addEventListener('click', e => { if (!form.contains(e.target)) closeSuggest(); });
form.addEventListener('submit', e => {
  e.preventDefault();
  const q = input.value.trim();
  closeSuggest();
  input.blur();
  const section = searchSection === 'manga' ? '/manga' : '/browse';
  go(q ? `${section}?search=${encodeURIComponent(q)}` : section);
});
// Press "/" or Ctrl+K anywhere to jump to search.
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
    if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    input.focus();
    return;
  }
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
  e.preventDefault();
  input.focus();
});

/* ---------- Surprise me: one good roll you haven't seen ----------
 * Random page of the top-rated catalog, filtered down to what's actually rollable:
 * unseen, released, well-rated, no Hentai. Three pages deep, then it owns the miss. */
const surprise = $('#surprise');
let rolling = false;
surprise?.addEventListener('click', async () => {
  if (rolling) return;
  rolling = true;
  surprise.classList.add('spin');
  try {
    const mine = watchedIds();
    const rollable = a => a
      && a.status !== 'NOT_YET_RELEASED'
      && (a.averageScore || 0) >= 72
      && !(a.genres || []).includes('Hentai')
      && !mine.has(a.id)
      && !isHidden(a.id);
    for (let attempt = 0; attempt < 3; attempt++) {
      const page = 1 + (Math.random() * 8 | 0); // top 8 score-sorted pages: good, never fame-only
      const { media } = await api(`/browse?sort=SCORE_DESC&page=${page}`);
      const good = media.filter(rollable);
      if (good.length) {
        const a = good[Math.random() * good.length | 0];
        toast(`🎲 Rolling: ${name(a)}`);
        go(`/anime/${a.id}`);
        return;
      }
    }
    toast('No lucky roll — try again');
  } catch (err) {
    toast(err.message || 'The roll failed — try again');
  } finally {
    surprise.classList.remove('spin');
    rolling = false;
  }
});

applyMotion(); // the stillness preference is on the root before the first page turns
initMotion($('#app'));
render();
initRoomUI();
initPresence().catch(() => {});
initVersion();
initWindow();
if (!isLitePhone()) initScrollbar();
// The previews need a pointer - or, on a television, the focus. They are off
// on a television until the viewer asks for them, and the card menu carries
// what the preview was for until then.
if (!isLitePhone() && (!tv || previewsOn())) initPreviews();
