// Playing on a television. Koma's server on the phone talks to the TV; this is
// the window that picks one, and the bar that controls it from any page.
import { $, $$, esc, icon, toast } from './ui.js';
import { fmt, getPref, skipSeconds } from './player.js';
import { writeProgress } from './store.js';

const shell = () => window.KomaAndroid || window.koma;
export const canCast = () => Boolean(shell()?.casting && !shell().isTv?.());

let page = null;  // the watch page that is open: { player, id() }
let tv = null;    // the television: { host, name, page, id, ep, t, dur, state, timer, retried }
let again = null; // where a stream that broke on the TV has to continue

async function ask(path, body) {
  const r = await fetch(`/api/cast${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const answer = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(answer.error || 'The TV did not answer.');
  return answer;
}

/* ---------- the player on the phone steps aside while the TV plays ---------- */

function hold({ player }) {
  player.state.casting = true;
  player.video.pause();
  player.hls?.stopLoad();
  player.exitFullscreen();
  player.spinner(false);
  player.container.classList.add('kp-casting');
  player.container.dataset.tv = `Playing on ${tv.name}`;
}

function giveBack(t) {
  if (!page?.player.state.casting) return;
  const { player } = page;
  player.state.casting = false;
  player.container.classList.remove('kp-casting');
  player.hls?.startLoad(t);
  if (t > 0) player.seekTo(t);
  player.el.start.hidden = false;
}

/** The watch page tells which player is open; every episode it loads goes to the TV. */
export function castFrom(player, id) {
  const mine = page = { player, id };
  player.container.addEventListener('koma:loaded', () => {
    if (!tv || page !== mine) return;
    if (tv.id === id() && tv.ep === player.state.ep && again === null && (!tv.audio || tv.audio === audioOf(player))) { // back on the page of what is playing
      tv.audio = audioOf(player);
      return hold(mine);
    }
    send();
  });
}
const audioOf = player => `${player.state.type}:${player.state.dubLang}`;

/** Plays what the watch page has open on the television. */
async function send() {
  const { player, id } = page, on = tv, media = player._pending;
  const sameEpisode = on.id === id() && on.ep === player.state.ep;
  const t = again ?? (sameEpisode ? on.t : player.state.started ? player.video.currentTime : media.resumeAt || 0);
  again = null;
  hold(page);
  const next = player.hooks.upNext();
  Object.assign(on, { page, seen: 0, told: JSON.stringify(next), id: id(), ep: player.state.ep, audio: audioOf(player), title: $('h3', player.el.now).textContent, t, dur: 0, state: 'LOADING', retried: sameEpisode && on.retried });
  paint();
  // The server on the phone hands these on; the television can't reach 127.0.0.1.
  const path = link => String(link || '').replace(/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?(?=\/)/, '');
  const list = player._ccList || [], shown = player._ccWant && list.find(m => m.id === player.preferredCC()?.id);
  on.sending = true;
  try {
    take(on, await ask('/play', {
      host: on.host, name: on.name, item: {
        src: path(media.src), mode: media.mode, t, title: on.title, subtitle: `Episode ${on.ep}`, poster: media.poster,
        subtitles: list.map(m => ({ url: path(m.url), label: m.label, lang: m.code })), active: path(shown?.url), ep: on.ep, next,
      },
    }));
  } catch (error) { if (tv === on) stop(error.message); } finally { on.sending = false; }
}

/* ---------- what the television is doing ---------- */

function take(on, now) {
  if (tv !== on) return;
  if (!now.active) return stop(`Stopped on ${on.name}`);
  if (now.ep !== on.ep) follow(on, now);
  Object.assign(on, { t: now.t, dur: now.dur || on.dur, state: now.state });
  if (now.failed) {
    // A link that expired gets one fresh one, as in the player.
    if (on.retried || page?.id() !== on.id || page.player.state.ep !== on.ep) return stop(`${on.name} could not play this episode`);
    on.retried = true;
    again = on.t;
    return page.player.hooks.onRefresh?.();
  }
  if (on.state === 'PLAYING' && on.t > 10 && on.dur - on.t > 25) writeProgress(on.id, { ep: on.ep, t: on.t, dur: on.dur, at: Date.now() });
  // The skip switches count on the TV as well.
  const open = page?.id() === on.id && page.player.state.ep === on.ep ? page.player.state : {};
  for (const [part, key] of [[open.intro, 'skipIntro'], [open.outro, 'skipOutro']]) {
    if (part && getPref(key) && part.end - part.start >= 20 && (key === 'skipOutro' || part.start >= 3) && on.state === 'PLAYING' && on.t >= part.start && on.t < part.end - 3 && on.skipped !== part) { on.skipped = part; control('seek', part.end); }
  }
  if (now.ended && !on.ended) {
    on.ended = true;
    const { player } = page || {};
    // The player decides what comes next, as if it had played the episode itself.
    if (player && page.id() === on.id && player.state.ep === on.ep && player.container.isConnected) player.onEnded();
    else return stop('The episode has ended');
  } else if (!now.ended) on.ended = false;
  paint();
}

/** The TV went on to another episode by itself; the page catches up. */
function follow(on, now) {
  const { player, id } = on.page;
  if (id() === on.id) for (const ep of now.done.slice(on.seen)) player.hooks.onEnded(ep, on.dur);
  Object.assign(on, { ep: now.ep, seen: now.done.length, dur: 0, audio: '', ended: false, skipped: null, retried: false });
  if (page?.id() === on.id && page.player.container.isConnected) page.player.hooks.onGoTo(on.ep);
}

/** What has to play next, when that changed since the TV was told. */
function news(on) {
  if (page?.id() !== on.id || page.player.state.ep !== on.ep || !page.player.state.casting) return null;
  const next = page.player.hooks.upNext(), text = JSON.stringify(next);
  if (text === on.told) return null;
  on.told = text;
  return { ep: on.ep, next };
}

async function poll(on) {
  if (tv !== on) return;
  if (!on.sending && !on.busy) {
    on.busy = true;
    try {
      const next = news(on), now = await (next ? ask('/next', next) : ask(''));
      if (!on.sending) take(on, now);
    } catch { /* Koma's own server is restarting */ } finally { on.busy = false; }
  }
}

function stop(message = '') {
  const on = tv;
  if (!on) return;
  tv = null; again = null;
  clearInterval(on.timer);
  shell()?.casting?.(false);
  document.documentElement.classList.remove('casting');
  $('#cast-bar')?.remove();
  giveBack(page?.id() === on.id && page.player.state.ep === on.ep ? on.t : 0);
  if (message) toast(message);
}

async function control(action, t) {
  const on = tv;
  if (!on) return;
  if (action === 'seek') { on.t = Math.max(0, Math.min(on.dur || 1e9, t)); paint(); }
  try {
    const now = await ask('/control', { action, t: on.t });
    if (action === 'stop') stop(); else take(on, now);
  } catch (error) { if (action === 'stop') stop(); else if (tv === on) toast(error.message); }
}

/* ---------- the bar ---------- */

function paint() {
  let bar = $('#cast-bar');
  if (!bar) {
    bar = Object.assign(document.createElement('section'), { id: 'cast-bar' });
    bar.setAttribute('aria-label', 'Playing on a TV');
    bar.innerHTML = `<div class="cast-what">${icon('tv')}<a><b></b><small></small></a><button class="icon-btn" type="button" data-cast-act="stop" aria-label="Stop casting">${icon('x')}</button></div>
      <div class="cast-row"><button class="icon-btn" type="button" data-cast-act="back" aria-label="Back ${skipSeconds()} seconds">−${skipSeconds()}</button>
      <button class="icon-btn" type="button" data-cast-act="play"></button>
      <button class="icon-btn" type="button" data-cast-act="on" aria-label="Forward ${skipSeconds()} seconds">+${skipSeconds()}</button>
      <input type="range" min="0" step="1" aria-label="Position"><span></span></div>`;
    document.body.append(bar);
    document.documentElement.classList.add('casting');
    bar.addEventListener('click', e => {
      const act = e.target.closest('[data-cast-act]')?.dataset.castAct;
      if (act === 'stop') control('stop');
      else if (act === 'play') control(tv?.state === 'PAUSED' ? 'play' : 'pause');
      else if (act) control('seek', tv.t + (act === 'on' ? 1 : -1) * skipSeconds());
    });
    $('input', bar).addEventListener('change', e => { control('seek', Number(e.target.value)); e.target.blur(); });
  }
  const paused = tv.state === 'PAUSED', ready = ['PLAYING', 'PAUSED'].includes(tv.state);
  $('b', bar).textContent = `${tv.title} · Episode ${tv.ep}`;
  $('a', bar).href = `/watch/${tv.id}?ep=${tv.ep}`;
  $('small', bar).textContent = `${ready ? 'On' : 'Loading on'} ${tv.name}`;
  const play = $('[data-cast-act="play"]', bar);
  if (play.dataset.paused !== String(paused)) { play.dataset.paused = paused; play.innerHTML = icon(paused ? 'play' : 'pause'); play.setAttribute('aria-label', paused ? 'Play' : 'Pause'); }
  const range = $('input', bar);
  range.max = Math.round(tv.dur) || 1;
  range.disabled = !tv.dur;
  if (!range.matches(':active')) range.value = Math.round(tv.t);
  $('span', bar).textContent = `${fmt(tv.t)} / ${fmt(tv.dur)}`;
}

/* ---------- picking a television ---------- */

export async function openCast() {
  let dlg = $('#cast');
  if (!dlg) {
    dlg = Object.assign(document.createElement('dialog'), { id: 'cast', className: 'modal' });
    dlg.setAttribute('aria-labelledby', 'cast-title');
    dlg.innerHTML = `<div class="modal-body"><header class="settings-head-top"><h2 id="cast-title">Cast to TV</h2>
      <button class="icon-btn" type="button" data-close aria-label="Close">${icon('x')}</button></header><div data-tvs role="status"></div></div>`;
    document.body.append(dlg);
    dlg.addEventListener('click', e => {
      if (e.target === dlg || e.target.closest('[data-close]')) return dlg.close();
      if (e.target.closest('[data-again]')) return look();
      const pick = e.target.closest('[data-host]');
      if (!pick) return;
      dlg.close();
      if (!page?.player._pending) return toast('Wait until the episode has loaded, then try again');
      if (tv?.host === pick.dataset.host) return;
      if (tv) clearInterval(tv.timer);
      const on = tv = { host: pick.dataset.host, name: pick.dataset.name, t: 0, dur: 0, state: 'LOADING' };
      on.timer = setInterval(() => poll(on), 2000);
      shell()?.casting?.(true);
      send();
    });
  }
  const look = async () => {
    const list = $('[data-tvs]', dlg);
    list.innerHTML = '<p>Looking for TVs on your Wi-Fi…</p>';
    const from = shell()?.lanAddress?.() || '';
    const { devices = [] } = await ask(`/devices?from=${encodeURIComponent(from)}`).catch(() => ({}));
    list.innerHTML = devices.length
      ? `<div class="cast-list">${devices.map(d => `<button class="btn btn-ghost" type="button" data-host="${esc(d.host)}" data-name="${esc(d.name)}">${icon('tv')}${esc(d.name)}${tv?.host === d.host ? ' · Playing' : ''}</button>`).join('')}</div><p class="fine">Keep Koma open while it plays: the video goes through this phone.</p>`
      : `<p>No TV found. It has to be on, on the same network as this device, and have Google Cast built in, like Google TV, Android TV or a Chromecast.${shell()?.ios ? ' Koma also has to be on under Settings → Privacy & Security → Local Network.' : ''}</p>
        <div class="modal-actions"><button class="btn btn-primary" type="button" data-again>Look again</button></div>`;
  };
  dlg.showModal();
  look();
}
