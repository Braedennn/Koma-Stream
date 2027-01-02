// Saving episodes as video files, one after another. The phone and Linux apps write
// them to Downloads/Koma themselves; a browser uses its own downloads.
import { $, $$, esc, icon, toast } from './ui.js';
import { captionStyle, getPref } from './player.js';
import { profileKey } from './profiles.js';

const phone = () => [window.KomaAndroid, window.koma].find(app => app?.download) || null;
const wait = ms => new Promise(done => setTimeout(done, ms));
let show = null;    // what the popup offers: { anilistId, type, dubLang, episodes, ep }
let picked = new Set();
let job = null;     // what is being saved: { list, at, note, stop }
let outcome = '';   // how the last one ended, until the popup is opened anew
// What to save besides the episodes, kept for the next time. `look` is empty until it is changed here.
const CHOICE = profileKey('koma.download');
// Most people don't want subtitles with a dub, so that is a choice of its own.
const choice = { quality: '', subs: 'srt', dubSubs: 'none', look: {} };
try { Object.assign(choice, JSON.parse(localStorage.getItem(CHOICE))); } catch { /* nothing kept */ }
const QUALITIES = [['', 'Best'], ['720', '720p'], ['480', '480p'], ['360', '360p']];
const SUBTITLES = [['none', 'No subtitles'], ['srt', 'Plain'], ['mine', 'My Koma look'], ['own', 'Custom look']];
const subsKey = () => (show.type === 'dub' ? 'dubSubs' : 'subs');
const styledSubs = () => ['mine', 'own'].includes(choice[subsKey()]);
const look = () => Object.fromEntries(['ccSize', 'ccFont', 'ccCustomFont', 'ccColor', 'ccBackground', 'ccEdge', 'ccWeight', 'ccPosition']
  .map(key => [key, String((choice[subsKey()] === 'own' && choice.look[key]) ?? getPref(key) ?? '')]));
let told = null;    // hears from the phone app about the file it is saving

/** The button of whichever watch page is open: a download outlives the page it started on. */
export function paintDownload() {
  const button = $('[data-download]');
  if (button) $('.lbl', button).textContent = job ? `${job.list.length > 1 ? `${job.at + 1}/${job.list.length} · ` : ''}${job.note}` : 'Download';
  const status = $('#downloads [data-dl-status]');
  if (status && job) status.textContent = `Episode ${job.list[job.at]}${job.list.length > 1 ? ` (${job.at + 1} of ${job.list.length})` : ''}: ${job.note}`;
}
const note = text => { if (job) { job.note = text; paintDownload(); } };

// Called by the phone app while it saves.
window.__komaDownload = event => told?.(event);

const progress = async q => (await fetch(`/api/download/progress?${q}`).then(r => r.json()).catch(() => ({}))).total || 0;
const fatal = message => Object.assign(new Error(message), { fatal: true });

/** Saves one episode and says where; throws when it can't. */
async function save(ep, { anilistId, type, dubLang }, mine) {
  note('Finding the video…');
  const q = new URLSearchParams({ anilistId, ep, type, ...(type === 'dub' ? { dubLang } : {}), ...mine.extra });
  const r = await fetch(`/api/download/info?${q}`, { signal: AbortSignal.timeout(75000) });
  const info = await r.json();
  if (!r.ok) throw new Error(info.error);
  if (mine.stop) return '';
  const { quality } = mine.extra;
  if (quality && Math.abs(info.height - quality) > quality * 0.05) mine.other.push(ep);
  if (mine.extra.subs !== 'none' && !info.subtitles) mine.bare.push(ep);
  const files = [[`/api/download/video?${q}`, info.name], ...(info.subtitles ? [[`/api/download/subtitles?${q}`, info.subtitles]] : [])];
  const app = phone();
  if (app) {
    note('Starting…');
    let full = false;
    const end = await new Promise(done => {
      told = async event => {
        if (event.done || event.error) { told = null; return done(event); }
        const total = await progress(q);
        if (!told || mine.stop) return;
        note(total ? `${event.mb}/${Math.max(event.mb, Math.round(total / 1e6))} MB` : `${event.mb} MB`);
        if (total && !full && total - event.mb * 1e6 > event.free) { full = true; app.stopDownload(); }
      };
      if (!app.download(JSON.stringify(files))) { told = null; done({ error: 'Another episode is still being saved.' }); }
    });
    if (full || end.full) throw fatal('There isn’t enough free space on this device.');
    if (end.error && !mine.stop) throw new Error(end.error);
    if (end.files) await fetch('/api/downloads', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...info.saved, files: end.files }) }).catch(() => {});
    return end.done || '';
  }
  for (const [href, name] of files) {
    const link = Object.assign(document.createElement('a'), { href, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    await wait(800); // a browser drops the second of two clicks at once
  }
  note('Your browser is saving it');
  // A browser doesn't tell a page when its download ends; Koma's server knows.
  if (mine.at + 1 < mine.list.length) for (let seen = false, i = 0; !mine.stop && (seen || i < 45); i++) {
    await wait(2000);
    const going = await progress(q) > 0;
    if (seen && !going) break;
    seen ||= going;
  }
  return 'your browser’s downloads';
}

async function run(list) {
  const from = show, mine = job = { list, at: 0, note: '', stop: false, other: [], bare: [], extra: {
    ...(choice.quality ? { quality: choice.quality } : {}),
    subs: styledSubs() ? 'ass' : choice[subsKey()], ...(styledSubs() ? look() : {}),
  } };
  const missed = [];
  let saved = 0, where = '', row = 0, last = '';
  for (; mine.at < list.length && !mine.stop; mine.at++) {
    try {
      const place = await save(list[mine.at], from, mine);
      if (place) { saved++; where = place; picked.delete(list[mine.at]); } // what stays picked is still to do
      row = 0;
    } catch (error) {
      last = error?.name === 'TimeoutError' || !error?.message ? 'The source took too long to answer.' : error.message;
      missed.push(list[mine.at]);
      // Three in a row is not bad luck with one episode; asking on would only annoy the source.
      if (error.fatal || ++row === 3) break;
    }
    if (mine.at + 1 < list.length && !mine.stop) await wait(2000);
  }
  job = null;
  const left = list.length - saved;
  if (mine.stop) outcome = saved ? `Stopped. ${saved} of ${list.length} episodes were saved in ${where}.` : 'Stopped. Nothing was saved.';
  else if (!left) outcome = `${saved === 1 ? `Episode ${list[0]} is` : `All ${saved} episodes are`} saved in ${where}.`;
  else outcome = `${saved ? `${saved} of ${list.length} episodes were saved. ` : ''}Not saved: episode ${[...missed, ...list.slice(mine.at + 1)].join(', ')}. ${last}`;
  const other = mine.other.filter(ep => !picked.has(ep));
  if (other.length) outcome += ` Episode ${other.join(', ')} didn’t come in ${mine.extra.quality}p, so you got the closest quality.`;
  const bare = mine.bare.filter(ep => !picked.has(ep));
  if (bare.length) outcome += ` Episode ${bare.join(', ')} has no separate subtitles.${from.type === 'dub' ? '' : ' They are usually in the picture already.'}`;
  paintDownload();
  // Something that went wrong has to be readable for longer than a passing note.
  if ($('#downloads')?.open) paint();
  else if (left && !mine.stop && !location.pathname.startsWith('/watch/')) open(); // never over a playing episode
  else toast(outcome);
}

const pick = (key, label, options) => `<div class="dl-pick" role="radiogroup" aria-label="${label}"><b>${label}</b><div class="seg-ctl">${
  options.map(([value, text]) => `<button type="button" role="radio" data-dl-${key}="${value}">${text}</button>`).join('')}</div></div>`;
const ABOUT = {
  none: 'Some videos have subtitles built into the picture. Those stay.',
  srt: 'A small .srt file next to the video. Works in almost every player, which decides how it looks.',
  styled: 'A small .ass file next to the video that keeps this look. Works in VLC, MX Player and mpv. If yours shows no subtitles, pick Plain.',
};

function paint() {
  const dlg = $('#downloads');
  const body = job
    ? `<p data-dl-status role="status"></p>
      <p class="fine">You can keep watching or browsing, but keep Koma open.</p>
      <div class="modal-actions"><button class="btn btn-ghost" type="button" data-dl="stop">Stop downloading</button></div>`
    : `${outcome ? `<p role="status"><b>${esc(outcome)}</b></p>` : ''}
      <div class="dl-quick">
        <button class="btn btn-ghost btn-sm" type="button" data-dl="one">Only episode ${show.ep}</button>
        <button class="btn btn-ghost btn-sm" type="button" data-dl="rest">From here on</button>
        <button class="btn btn-ghost btn-sm" type="button" data-dl="all">All ${show.episodes.length}</button>
      </div>
      <div class="dl-eps" role="group" aria-label="Episodes">${show.episodes.map(n => `<button type="button" data-dl-ep="${n}" aria-label="Episode ${n}" aria-pressed="${picked.has(n)}">${n}</button>`).join('')}</div>
      ${pick('quality', 'Quality', QUALITIES)}
      <p class="fine">Not every video comes in every quality. Koma then saves the closest one.</p>
      ${pick('subs', 'Subtitles', SUBTITLES)}
      <div data-dl-look>${$('#settings .cc-settings-grid').outerHTML}<div class="cc-preview"><span>Subtitles</span></div></div>
      <p class="fine" data-dl-about></p>
      <p class="fine">Saved as ${show.type === 'dub' ? 'dub' : 'sub'}, one after another. An episode is often 100 to 500 MB.</p>
      <div class="modal-actions"><button class="btn btn-primary" type="button" data-dl="go"></button></div>`;
  $('.modal-body', dlg).innerHTML = `<header class="settings-head-top"><h2 id="downloads-title">Download episodes</h2>
    <button class="icon-btn" type="button" data-dl="close" aria-label="Close">${icon('x')}</button></header>${body}`;
  if (job) paintDownload(); else count();
}

function count() {
  const go = $('#downloads [data-dl="go"]');
  go.disabled = !picked.size;
  go.textContent = picked.size === 1 ? `Download episode ${[...picked][0]}` : `Download ${picked.size} episodes`;
  const subs = choice[subsKey()];
  for (const [key, value] of [['quality', choice.quality], ['subs', subs]]) $$(`#downloads [data-dl-${key}]`).forEach(b => b.setAttribute('aria-checked', b.getAttribute(`data-dl-${key}`) === value));
  const styled = $('#downloads [data-dl-look]');
  if (styled) {
    const now = look(), preview = $('.cc-preview', styled);
    styled.hidden = !styledSubs();
    $('.cc-settings-grid', styled).hidden = subs !== 'own';
    $$('[data-cc-pref]', styled).forEach(select => { select.value = now[select.dataset.ccPref]; });
    $('[data-cc-custom-font-row]', styled).hidden = now.ccFont !== 'custom';
    const font = $('[data-cc-custom-font]', styled);
    if (document.activeElement !== font) font.value = now.ccCustomFont;
    preview.dataset.position = now.ccPosition;
    for (const [key, value] of Object.entries(captionStyle(now))) preview.style.setProperty(key, value);
    $('#downloads [data-dl-about]').textContent = (ABOUT[subs] || ABOUT.styled) + (show.type === 'dub' && subs !== 'none' ? ' With a dub, some episodes only have subtitles for signs and songs.' : '');
  }
  $$('#downloads [data-dl-ep]').forEach(b => b.setAttribute('aria-pressed', picked.has(Number(b.dataset.dlEp))));
}

function open() {
  let dlg = $('#downloads');
  if (!dlg) {
    dlg = Object.assign(document.createElement('dialog'), { id: 'downloads', className: 'modal', innerHTML: '<div class="modal-body"></div>' });
    dlg.setAttribute('aria-labelledby', 'downloads-title');
    document.body.append(dlg);
    dlg.addEventListener('close', () => { if (!job) outcome = ''; });
    const keep = () => { try { localStorage.setItem(CHOICE, JSON.stringify(choice)); } catch { /* private mode */ } count(); };
    dlg.addEventListener('input', e => {
      const key = e.target.dataset.ccPref || (e.target.matches('[data-cc-custom-font]') && 'ccCustomFont');
      if (key) { choice.look[key] = e.target.value; keep(); }
    });
    dlg.addEventListener('click', e => {
      if (e.target === dlg) return dlg.close();
      const n = Number(e.target.closest('[data-dl-ep]')?.dataset.dlEp);
      if (n) { if (!picked.delete(n)) picked.add(n); return count(); }
      const option = e.target.closest('[data-dl-quality], [data-dl-subs]')?.dataset;
      if (option) { Object.assign(choice, option.dlSubs ? { [subsKey()]: option.dlSubs } : { quality: option.dlQuality }); return keep(); }
      const act = e.target.closest('[data-dl]')?.dataset.dl;
      if (act === 'close') dlg.close();
      else if (act === 'one') { picked = new Set([show.ep]); count(); }
      else if (act === 'rest') { picked = new Set(show.episodes.filter(x => x >= show.ep)); count(); }
      else if (act === 'all') { picked = new Set(show.episodes); count(); }
      else if (act === 'stop' && job) { job.stop = true; note('Stopping…'); phone()?.stopDownload(); }
      else if (act === 'go' && picked.size && !job) { outcome = ''; run([...picked].sort((a, b) => a - b)); paint(); }
    });
  }
  paint();
  if (!dlg.open) dlg.showModal();
}

/** Asks which episodes to save, or shows how the current ones are doing. */
export function openDownloads(next) {
  if (!job) { show = next; picked = new Set([next.ep]); }
  open();
}
