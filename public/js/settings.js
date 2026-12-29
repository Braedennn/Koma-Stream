// Settings. The panel is part of the page, so it opens straight away and
// follows the theme without a round trip to the app shell.
//
// It edits the same preferences the player and the header already use:
// `koma.audio` for the preferred language, and the player's own preference
// bag for everything playback-related.
import { $, $$, esc, toast } from './ui.js';
import { captionStyle, ccLangPref, getPref, pictureMode, setPref, skipSeconds } from './player.js';
import { getAudioPref, getDubLanguage, setAudioPref, setDubLanguage } from './streaming.js';
import { openReport, sendReport } from './report.js';
import { previewsOn, setPreviewsOn } from './preview.js';
import { motionAllowed, motionOn, setMotion } from './motion.js';
import { account, activeProviderLabel, nextAccount, signOut, switchAccount } from './account.js';
import { PROFILE_CONTENT_KEYS, currentProfile, profileBaseKey, profileKey, profilesEnabled } from './profiles.js';

/* The preferences the panel shows, and what they mean. */
const PREFS = ['autoNext', 'autoSeason', 'skipIntro', 'skipOutro', 'autoplay'];
const CC_PRESETS = {
  default: { ccSize: 'medium', ccFont: 'sans', ccColor: 'white', ccBackground: 'dim', ccEdge: 'shadow', ccWeight: '500', ccPosition: 'bottom' },
  large: { ccSize: 'large', ccFont: 'sans', ccColor: 'white', ccBackground: 'dim', ccEdge: 'shadow', ccWeight: '700', ccPosition: 'bottom' },
  contrast: { ccSize: 'large', ccFont: 'sans', ccColor: 'white', ccBackground: 'solid', ccEdge: 'outline', ccWeight: '700', ccPosition: 'bottom' },
};

/* The tray switch belongs to the app shell: the page keeps the choice in its
   own storage and tells the shell what it is, at boot and on every change. */
const TRAY_KEY = 'koma.tray';
const getTray = () => {
  try { return localStorage.getItem(TRAY_KEY) !== '0'; } catch { return true; }
};
const setTray = on => {
  try { localStorage.setItem(TRAY_KEY, on ? '1' : '0'); } catch { /* private mode */ }
  try { window.koma?.tray?.set(on); } catch { /* a browser, not the app */ }
};

let dlg = null;
let activeCategory = 'playback';
let customSkip = false; // Custom was picked, even if its number is also a chip

function showCategory(name, focusTab = false) {
  if (!dlg?.querySelector(`[data-settings-pane="${name}"]`)) return;
  const changed = activeCategory !== name;
  activeCategory = name;
  for (const tab of $$('[data-settings-tab]', dlg)) {
    const on = tab.dataset.settingsTab === name;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
    if (on && focusTab) tab.focus({ preventScroll: true });
  }
  for (const pane of $$('[data-settings-pane]', dlg)) pane.hidden = pane.dataset.settingsPane !== name;
  if (changed) $('.settings-body', dlg).scrollTop = 0;
}

/** Paint the panel from the current preferences. */
function paint() {
  if (!dlg) return;
  for (const b of $$('[data-set-audio]', dlg)) {
    b.setAttribute('aria-checked', String(b.dataset.setAudio === getAudioPref()));
  }
  for (const b of $$('[data-set-dub]', dlg)) b.setAttribute('aria-checked', String(b.dataset.setDub === getDubLanguage()));
  // The language of the subtitles: the chip of the language that is picked.
  // Automatic is the catch-all - it means English - so it is checked when the
  // panel has nothing else to show.
  const sub = ccLangPref();
  let subHit = false;
  for (const b of $$('[data-set-subs]', dlg)) {
    const on = (b.dataset.setSubs || '') === sub;
    b.setAttribute('aria-checked', String(on));
    if (on) subHit = true;
  }
  if (!subHit) $('[data-set-subs=""]', dlg)?.setAttribute('aria-checked', 'true');
  const skip = skipSeconds();
  const custom = customSkip || !$(`[data-set-skip="${skip}"]`, dlg);
  for (const b of $$('[data-set-skip]', dlg)) b.setAttribute('aria-checked', String(b.dataset.setSkip === (custom ? 'custom' : String(skip))));
  $('[data-skip-custom]', dlg).hidden = !custom;
  const skipInput = $('[data-skip-seconds]', dlg);
  if (document.activeElement !== skipInput) skipInput.value = skip;
  const root = document.documentElement.classList;
  skipInput.disabled = root.contains('tv'); // a remote uses the buttons beside it
  $('[data-skip-note]', dlg).textContent = root.contains('tv') ? 'How far left and right on the remote move the video.'
    : window.KomaAndroid ? 'How far a double tap on the left or right side of the video moves it.'
      : 'How far the left and right arrow keys move the video. On a touch screen, double tap the left or right side.';
  // The picture in full screen: the screen filled, or the whole frame.
  const pic = pictureMode();
  for (const b of $$('[data-set-picture]', dlg)) {
    b.setAttribute('aria-checked', String(b.dataset.setPicture === pic));
  }
  for (const b of $$('[data-set-theme]', dlg)) {
    b.setAttribute('aria-checked', String(b.dataset.setTheme === (document.documentElement.dataset.theme || 'dark')));
  }
  for (const i of $$('[data-set-pref]', dlg)) {
    i.checked = Boolean(getPref(i.dataset.setPref));
  }
  for (const select of $$('[data-cc-pref]', dlg)) select.value = String(getPref(select.dataset.ccPref));
  for (const button of $$('[data-cc-preset]', dlg)) {
    const preset = CC_PRESETS[button.dataset.ccPreset];
    const on = preset && Object.entries(preset).every(([key, value]) => String(getPref(key)) === value);
    button.setAttribute('aria-checked', String(Boolean(on)));
  }
  const customFontRow = $('[data-cc-custom-font-row]', dlg);
  if (customFontRow) customFontRow.hidden = getPref('ccFont') !== 'custom';
  const customFont = $('[data-cc-custom-font]', dlg);
  if (customFont && document.activeElement !== customFont) customFont.value = String(getPref('ccCustomFont') || '');
  const preview = $('[data-cc-preview]', dlg);
  if (preview) {
    preview.dataset.position = getPref('ccPosition') === 'top' ? 'top' : 'bottom';
    for (const [key, value] of Object.entries(captionStyle())) preview.style.setProperty(key, value);
  }
  const previews = $('[data-set-previews]', dlg);
  if (previews) {
    previews.checked = previewsOn();
    previews.disabled = !motionAllowed();
    previews.title = motionAllowed() ? '' : 'Turn Interface motion on to enable video previews';
  }
  const motion = $('[data-set-motion]', dlg);
  if (motion) motion.checked = motionOn();
  const tray = $('[data-set-tray]', dlg);
  if (tray) tray.checked = getTray();
  const tvProfile = profilesEnabled() ? currentProfile() : null;
  $$('[data-tv-profile-only]', dlg).forEach(element => { element.hidden = !tvProfile; });
  const profileName = $('[data-tv-profile-name]', dlg);
  if (profileName && tvProfile) profileName.textContent = `${tvProfile.name}${tvProfile.locked ? ' · PIN protected' : ''}`;
  const user = account();
  const accountStatus = $('[data-settings-account-status]', dlg);
  if (accountStatus) accountStatus.textContent = user ? `${activeProviderLabel()} · ${user.name}` : 'Not connected';
  const connect = $('[data-account-connect]', dlg);
  if (connect) connect.textContent = user ? nextAccount().label : 'Connect account';
  const accountOut = $('[data-account-sign-out]', dlg);
  if (accountOut) accountOut.hidden = !user;
  // the app-only group is pointless in a plain browser
  $$('[data-app-only]', dlg).forEach(g => { g.hidden = !window.koma; });
  // Only an app with a tray to keep playing in offers the switch.
  $$('[data-desktop-only]', dlg).forEach(el => { el.hidden = !window.koma?.tray; });
  // The television has no file to write a backup to, and no way to pick one
  // to restore: the whole data section is for the desktop app.
  $$('[data-data-section]', dlg).forEach(el => { el.hidden = document.documentElement.classList.contains('tv'); });
  $$('[data-backup], [data-restore]', dlg).forEach(b => { b.hidden = !window.koma?.data; });
}

/**
 * Wire the settings panel.
 * `onTheme` is called with 'light' or 'dark' when the theme is changed here.
 */
export function initSettings({ onTheme, onAudio } = {}) {
  dlg = $('#settings');
  if (!dlg) return;
  const btn = $('#settings-btn');

  btn?.addEventListener('click', () => {
    paint();
    showCategory(activeCategory);
    $('.settings-body', dlg).scrollTop = 0;
    dlg.showModal();
  });
  const categories = $('.settings-categories', dlg);
  categories?.addEventListener('keydown', e => {
    if (document.documentElement.classList.contains('tv')) return;
    const tabs = $$('[data-settings-tab]', categories);
    const current = tabs.indexOf(document.activeElement);
    if (current < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (current + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    showCategory(tabs[next].dataset.settingsTab, true);
  });
  dlg.querySelector('[data-close]')?.addEventListener('click', () => dlg.close());
  // clicking the backdrop closes it too
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });

  dlg.addEventListener('click', e => {
    const category = e.target.closest('[data-settings-tab]');
    if (category) {
      showCategory(category.dataset.settingsTab);
      return;
    }
    const preset = e.target.closest('[data-cc-preset]');
    if (preset && CC_PRESETS[preset.dataset.ccPreset]) {
      for (const [key, value] of Object.entries(CC_PRESETS[preset.dataset.ccPreset])) setPref(key, value);
      paint();
      return;
    }
    const profileAction = e.target.closest('[data-profile-switch], [data-profile-edit], [data-profile-delete]');
    if (profileAction) {
      dlg.close();
      const action = profileAction.hasAttribute('data-profile-delete') ? 'delete' : profileAction.hasAttribute('data-profile-edit') ? 'edit' : 'switch';
      dispatchEvent(new CustomEvent('koma:profile-request', { detail: action }));
      return;
    }
    if (e.target.closest('[data-account-connect]')) {
      if (account() && switchAccount(nextAccount().provider)) {
        paint();
        toast(`Now using ${activeProviderLabel()} as ${account().name}`);
        return;
      }
      dlg.close();
      dispatchEvent(new CustomEvent('koma:account-chooser'));
      return;
    }
    if (e.target.closest('[data-account-sign-out]')) {
      const label = activeProviderLabel();
      signOut();
      paint();
      toast(`Signed out of ${label || 'the account'}. ${account() ? `Now using ${activeProviderLabel()}.` : 'Your list stays in Koma.'}`);
      return;
    }
    const audio = e.target.closest('[data-set-audio]');
    if (audio) {
      setAudioPref(audio.dataset.setAudio);
      paint();
      onAudio?.(audio.dataset.setAudio);
      return;
    }
    const dub = e.target.closest('[data-set-dub]');
    if (dub) {
      setDubLanguage(dub.dataset.setDub);
      paint();
      onAudio?.(getAudioPref());
      return;
    }
    // The language of the subtitles. The player is listening: the track on the
    // screen follows the pick at once.
    const sub = e.target.closest('[data-set-subs]');
    if (sub) {
      setPref('ccLang', sub.dataset.setSubs || '');
      paint();
      return;
    }
    const skip = e.target.closest('[data-set-skip], [data-skip-step]');
    if (skip) {
      const { setSkip, skipStep } = skip.dataset;
      if (setSkip) customSkip = setSkip === 'custom';
      setPref('skipSeconds', skipStep ? Math.min(600, Math.max(1, skipSeconds() + Number(skipStep))) : Number(setSkip) || skipSeconds());
      paint();
      return;
    }
    // The picture in full screen: the player is listening, and the picture
    // moves at once.
    const pic = e.target.closest('[data-set-picture]');
    if (pic) {
      setPref('picture', pic.dataset.setPicture === 'whole' ? 'whole' : 'fill');
      paint();
      return;
    }
    const theme = e.target.closest('[data-set-theme]');
    if (theme) {
      onTheme?.(theme.dataset.setTheme);
      paint();
      return;
    }
    const backup = e.target.closest('[data-backup]');
    if (backup) {
      saveBackup();
      return;
    }
    const restore = e.target.closest('[data-restore]');
    if (restore) {
      restoreBackup();
      return;
    }
    if (e.target.closest('[data-report]')) { openReport({}, sendReport); return; }
    const diagnose = e.target.closest('[data-diagnose]');
    if (diagnose) {
      runDiagnose();
      return;
    }
    const copy = e.target.closest('[data-diagnose-copy]');
    if (copy) {
      const text = copy.closest('[data-diagnose-out]')?.dataset.report || '';
      navigator.clipboard?.writeText(text).then(
        () => toast('The report is on the clipboard'),
        () => toast('The report could not be copied'),
      );
      return;
    }
    const reset = e.target.closest('[data-reset]');
    if (reset) {
      // Two steps: clearing your progress and list is not something to do
      // by accident.
      if (reset.dataset.armed !== '1') {
        reset.dataset.armed = '1';
        reset.textContent = 'Really clear it?';
        reset.classList.add('danger');
        setTimeout(() => {
          if (!reset.isConnected) return;
          reset.dataset.armed = '0';
          reset.textContent = 'Reset';
          reset.classList.remove('danger');
        }, 4000);
        return;
      }
      // Clear the local progress and list. The account and the preferences
      // are left alone.
      for (const k of PROFILE_CONTENT_KEYS) {
        try { localStorage.removeItem(profileKey(k)); } catch { /* private mode */ }
      }
      location.reload();
    }
  });

  dlg.addEventListener('input', e => {
    if (e.target.matches('[data-skip-seconds]')) {
      customSkip = true;
      if (e.target.checkValidity() && e.target.value) setPref('skipSeconds', Number(e.target.value));
      return;
    }
    if (!e.target.matches('[data-cc-custom-font]')) return;
    setPref('ccCustomFont', e.target.value);
    const preview = $('[data-cc-preview]', dlg);
    if (preview) for (const [key, value] of Object.entries(captionStyle())) preview.style.setProperty(key, value);
  });

  dlg.addEventListener('change', e => {
    if (e.target.matches('[data-skip-seconds]')) { e.target.value = skipSeconds(); return; } // an impossible number goes back
    if (e.target.matches('[data-set-tray]')) {
      setTray(e.target.checked);
      toast(e.target.checked ? 'Closing the window keeps Koma playing in the tray' : 'Closing the window quits Koma');
      return;
    }
    if (e.target.matches('[data-set-previews]')) {
      setPreviewsOn(e.target.checked);
      toast(e.target.checked ? 'Cards play their trailer when you point at them' : 'Hover previews are off');
      return;
    }
    if (e.target.matches('[data-set-motion]')) {
      setMotion(e.target.checked);
      paint();
      toast(e.target.checked ? 'Interface motion and previews are available again' : 'Lighter mode is on — motion, blur and ambient previews are off');
      return;
    }
    const cc = e.target.closest('[data-cc-pref]');
    if (cc) {
      setPref(cc.dataset.ccPref, cc.value);
      paint();
      return;
    }
    const i = e.target.closest('[data-set-pref]');
    if (!i) return;
    setPref(i.dataset.setPref, i.checked);
  });

  // Another part of the app may have changed a preference (the player's own
  // menu); keep the panel in step when it is next opened.
  addEventListener('koma:prefs', paint);
  addEventListener('koma:audio', paint);
  addEventListener('koma:motion', paint);
  addEventListener('koma:account', paint);

  // the shell learns the tray preference now, not the first time the panel opens
  try { window.koma?.tray?.set(getTray()); } catch { /* a browser, not the app */ }
}

/* ---------- the diagnosis ---------- */
//
// The app shell owns the network, so it is the one that can ask what is
// reachable from this machine. The report says what is broken in plain words:
// the local servers (another program sitting on Koma's port looks exactly like
// a broken app) and the sites the streaming chain reads (a site that cannot be
// reached from this network means episodes come back as "not found").

const diagRow = (ok, name, detail) =>
  `<div class="diag-row ${ok ? 'ok' : 'bad'}"><span class="diag-dot" aria-hidden="true"></span><span><b>${esc(name)}</b><em>${esc(detail)}</em></span></div>`;

function diagHtml(r) {
  if (r?.error) return `<p class="diag-note diag-bad">The check itself failed: ${esc(r.error)}</p>`;
  const servers = r.servers || [];
  const hosts = r.hosts || [];
  const broken = servers.filter(s => !s.ok).length + hosts.filter(h => !h.ok && h.critical).length;
  const spares = hosts.filter(h => !h.ok && !h.critical).length;
  const out = [];
  out.push(broken
    ? `<p class="diag-sum diag-bad">${broken} thing${broken === 1 ? '' : 's'} need${broken === 1 ? 's' : ''} attention.</p>`
    : `<p class="diag-sum">Everything is working${spares ? ' (a spare is out of reach)' : ''}.</p>`);
  out.push('<div class="diag-sec">On this computer</div>');
  for (const s of servers) out.push(diagRow(s.ok, `${s.name} — port ${s.port}`, s.detail));
  out.push('<div class="diag-sec">The sites Koma reads</div>');
  for (const h of hosts) {
    const how = h.error || (h.status >= 400 ? `refused (${h.status})` : `answered ${h.status}`);
    const detail = h.ok
      ? `reachable${h.reachOnly ? '' : ` (answered ${h.status})`} — ${h.why}`
      : `${how} — ${h.why}${h.critical ? '' : ' (a spare: it only matters if the others fail too)'}`;
    out.push(diagRow(h.ok, h.name, detail));
  }
  const addrs = (r.addresses || []).map(a => `${a.address} (${a.name})`).join(', ');
  out.push('<div class="diag-sec">This machine</div>');
  out.push(`<p class="diag-note">Koma only ever listens on 127.0.0.1 — the loopback of this computer. It is never bound to an address on the network, and no address of one computer is written into the app.<br>${addrs ? `This machine is on ${esc(addrs)}.` : 'No network address was found.'}</p>`);
  const logs = (r.logs || []).filter(l => l.problems?.length);
  if (logs.length) {
    out.push('<div class="diag-sec">What the logs complained about</div>');
    for (const l of logs) {
      out.push(`<p class="diag-note"><b>${esc(l.name)}</b></p>`);
      for (const p of l.problems) out.push(`<p class="diag-log">${esc(p)}</p>`);
    }
  }
  out.push('<button class="btn btn-ghost btn-sm diag-copy" type="button" data-diagnose-copy>Copy this report</button>');
  return out.join('');
}

function diagText(r) {
  if (r?.error) return `Koma diagnosis\nThe check itself failed: ${r.error}\n`;
  const lines = ['Koma diagnosis', `when: ${r.at}`, `version: ${r.version}`, '', 'On this computer'];
  for (const s of r.servers || []) lines.push(`  [${s.ok ? 'ok' : 'BAD'}] ${s.name} (port ${s.port}): ${s.detail}`);
  lines.push('', 'The sites Koma reads');
  for (const h of r.hosts || []) {
    const mark = h.ok ? 'ok' : h.critical ? 'BAD' : 'spare';
    const how = h.error || (h.status >= 400 ? `refused (${h.status})` : `answered ${h.status}`);
    lines.push(`  [${mark}] ${h.name} (${h.host}): ${h.ok ? `answered ${h.status}` : how} - ${h.why}`);
  }
  lines.push('', 'This machine');
  lines.push(`  addresses: ${(r.addresses || []).map(a => `${a.address} (${a.name})`).join(', ') || 'none'}`);
  lines.push('  Koma only listens on 127.0.0.1 - it is never bound to an address on the network.');
  for (const l of r.logs || []) {
    if (!l.problems?.length) continue;
    lines.push('', `Problems in ${l.name}`);
    for (const p of l.problems) lines.push(`  ${p}`);
  }
  return lines.join('\n');
}

async function runDiagnose() {
  const out = $('[data-diagnose-out]', dlg);
  if (!out) return;
  const shell = window.koma?.diagnose;
  if (!shell) {
    out.hidden = false;
    out.innerHTML = '<p class="diag-note">Checking…</p>';
    const results = await Promise.all([
      ['Koma', '/api/koma', data => data.app === 'koma'],
      ['Streaming', '/api/stream-status', data => data.ok === true],
      ['AniList catalogue', '/api/home', data => !!data.season],
      ['Subtitles', '/api/subtitles/status', data => typeof data.builtIn === 'boolean'],
      ['AniList sign-in configuration', '/api/auth/config', data => data.anilist?.configured && data.anilist.flow === 'code'],
    ].map(async ([name, path, valid]) => {
      try {
        const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
        const ok = response.ok && valid(await response.json());
        return [ok, name, ok ? 'Available' : response.ok ? 'Unexpected response' : `HTTP ${response.status}`];
      } catch (error) { return [false, name, error.name === 'TimeoutError' ? 'Timed out' : 'Unavailable']; }
    }));
    out.dataset.report = results.map(([ok, name, detail]) => `[${ok ? 'OK' : 'FAIL'}] ${name}: ${detail}`).join('\n');
    out.innerHTML = results.map(row => diagRow(...row)).join('')
      + (navigator.clipboard?.writeText ? '<button class="btn btn-ghost btn-sm diag-copy" type="button" data-diagnose-copy>Copy this report</button>' : '');
    return;
  }
  out.hidden = false;
  out.innerHTML = '<p class="diag-note">Checking…</p>';
  const r = await shell().catch(err => ({ error: err?.message || 'the check failed' }));
  out.dataset.report = diagText(r);
  out.innerHTML = diagHtml(r);
}

/* Backup header: what this payload is, and which way it moves. */
const BACKUP = { app: 'koma', kind: 'local-data', version: 1 };
// Access and refresh tokens are account credentials, not ordinary local data.
// They stay on the device and never enter a shareable backup file.
const SENSITIVE_KEYS = new Set(['koma.anilist', 'koma.myanimelist', 'koma.opensubtitles', 'koma.tv.recent-searches',
  'koma.account.provider', 'koma.sync.queue', 'koma.sync.queue.myanimelist', 'koma.oauth.pending', 'koma.room.id']);
const localKeys = () => {
  const out = [];
  const tvProfile = profilesEnabled() ? currentProfile() : null;
  const prefix = tvProfile ? `koma.tv.profile.${tvProfile.id}.` : '';
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      const base = profileBaseKey(key);
      const namespaced = base !== key;
      if (namespaced && (!prefix || !key.startsWith(prefix))) continue;
      if (!namespaced && key.startsWith('koma.tv.profile')) continue;
      if (base.startsWith('koma.') && !SENSITIVE_KEYS.has(base)) out.push({ key, base });
    }
  } catch { /* private mode */ }
  return out;
};

/** Write the page's own storage to a file the shell puts where the user says. */
async function saveBackup() {
  const shell = window.koma?.data;
  if (!shell) return;
  const keys = {};
  for (const { key, base } of localKeys()) {
    try { keys[base] = localStorage.getItem(key); } catch { /* private mode */ }
  }
  const payload = JSON.stringify({ ...BACKUP, saved: new Date().toISOString(), keys });
  const { ok, filePath, reason } = await shell.save(payload).catch(() => ({ ok: false, reason: 'the file dialog failed' }));
  if (!ok) {
    if (reason !== 'canceled') toast(`Backup failed: ${reason}`);
    return;
  }
  toast(`Backup saved to ${filePath.split(/[\\/]/).pop()}`);
}

/** Read a backup file and put its keys back into the page's storage. */
async function restoreBackup() {
  const shell = window.koma?.data;
  if (!shell) return;
  const res = await shell.read().catch(() => ({ ok: false, reason: 'the file dialog failed' }));
  if (!res.ok) {
    if (res.reason !== 'canceled') toast(`Restore failed: ${res.reason}`);
    return;
  }
  const d = res.data;
  if (d?.app !== 'koma' || d?.kind !== 'local-data' || d.version !== 1 || !d.keys || Array.isArray(d.keys) || typeof d.keys !== 'object') {
    toast('That file is not a Koma backup');
    return;
  }
  let n = 0;
  for (const [k, v] of Object.entries(d.keys)) {
    if (!k.startsWith('koma.') || k.startsWith('koma.tv.profile') || SENSITIVE_KEYS.has(k) || typeof v !== 'string') continue;
    try { localStorage.setItem(profileKey(k), v); n++; } catch { /* too full, private mode */ }
  }
  toast(n ? `Restored ${n} piece${n === 1 ? '' : 's'} of data — reloading` : 'That backup was empty');
  if (n) setTimeout(() => location.reload(), 900);
}
