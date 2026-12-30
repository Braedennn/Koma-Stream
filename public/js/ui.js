// Formatting helpers and shared UI components: cards, rows, hero, dropdowns, episode index.
import { inList, placeOf, shelfOf, SHELVES, watchedSet } from './store.js';
import { icon } from './icons.js';
import { isLitePhone, motionAllowed } from './motion.js';

export { icon };
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------- formatting ---------- */
export const name = a => a.title.english || a.title.romaji;
export const big = a => a.coverImage?.extraLarge || a.coverImage?.large || a.coverImage?.medium || '';
export const small = a => a.coverImage?.medium || a.coverImage?.large || '';
export const tint = a => a.coverImage?.color || '#4b4b8f';
export const score = a => (a.averageScore ? (a.averageScore / 10).toFixed(1) : '');
export const cap = s => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : '');
export const pretty = s => (s ? { TV: 'TV', OVA: 'OVA', ONA: 'ONA', TV_SHORT: 'TV Short' }[s] || cap(s).replace(/_/g, ' ') : '');
export const meta = (...xs) => xs.filter(Boolean).join(' · ');
export const eps = a => a.episodes && `${a.episodes} ${a.episodes === 1 ? 'ep' : 'eps'}`;
export const studio = a => a.studios?.nodes?.[0]?.name;
export const ytId = a => (a.trailer?.site === 'youtube' ? a.trailer.id : null);
export const plain = h => (h
  ? new DOMParser().parseFromString(h.replace(/<br\s*\/?>/gi, '\n'), 'text/html').body.textContent.replace(/\n{3,}/g, '\n\n').trim()
  : '');
export const fuzzyDate = d => (d?.year
  ? new Date(d.year, (d.month || 1) - 1, d.day || 1).toLocaleDateString(undefined, { year: 'numeric', month: d.month ? 'short' : undefined, day: d.day ? 'numeric' : undefined })
  : '');
export const when = t => new Date(t * 1000).toLocaleString(undefined, t * 1000 > Date.now()
  ? { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
  : { year: 'numeric', month: 'short', day: 'numeric' });
export function relTime(t) {
  const mins = Math.round((t * 1000 - Date.now()) / 60000);
  if (mins <= 0) return 'Aired';
  if (mins < 60) return `In ${mins}m`;
  if (mins < 1440) return `In ${Math.floor(mins / 60)}h ${mins % 60}m`;
  const d = Math.round(mins / 1440);
  return `In ${d} day${d === 1 ? '' : 's'}`;
}
/** How long ago something aired: "12m ago", "5h ago", "3 days ago". */
export function ago(t, now = Date.now()) {
  const mins = Math.max(1, Math.floor((now / 1000 - t) / 60));
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  const d = Math.floor(mins / 1440);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}
export const latestNote = a => `Ep ${a.latest.episode} · ${ago(a.latest.airingAt)}`;
export const hue = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

/** Episodes aired so far (or the total once finished). */
export const airedCount = a => (a.nextAiringEpisode ? a.nextAiringEpisode.episode - 1 : a.status === 'NOT_YET_RELEASED' ? 0 : a.episodes || 0);

export function setTitle(t) {
  document.title = t ? `${t} | Koma` : 'Koma | Watch anime, track every episode';
}

/* ---------- feedback ---------- */
let toastTimer;
export function toast(msg) {
  const t = $('#toast');
  t.innerHTML = `${icon('check')}<span>${esc(msg)}</span>`;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

export function errorBox(el, err, retry) {
  const missing = err?.status === 404;
  el.innerHTML = `<div class="err" role="alert">
    <div class="bubble">${icon(missing ? 'search' : 'alert')}</div>
    <h2>${missing ? 'We couldn’t find that anime' : 'Something didn’t load'}</h2>
    <p>${esc(missing ? 'It may have been removed from AniList, or the link is wrong.' : err?.message || 'Something went wrong.')}${!missing && err?.status === 429 ? ' AniList is busy right now; wait a few seconds.' : ''}</p>
    ${missing ? `<a class="btn btn-primary" href="/browse">${icon('search')}Browse anime</a>` : `<button class="btn btn-primary" type="button">Try again</button>`}
  </div>`;
  el.querySelector('button')?.addEventListener('click', retry);
}

/* ---------- my list buttons ---------- */
export const listBtn = id => `<button class="btn btn-ghost" type="button" data-list="${id}" aria-pressed="${inList(id)}">${listBtnInner(inList(id))}</button>`;
const listBtnInner = on => `${icon(on ? 'check' : 'plus')}<span>${on ? 'In my list' : 'My list'}</span>`;
// The button on a poster opens the library menu, and shows where the show sits:
// the icon of its shelf, a bookmark for My list, a + when it is on neither.
const quickMark = (id, total) => {
  const at = placeOf(id, total);
  const shelf = SHELVES.find(s => s.id === at);
  return { on: Boolean(at), icon: icon(shelf?.icon || (at ? 'bookmark' : 'plus')), say: shelf?.label || (at ? 'In your library' : 'Add to your library') };
};
export const quickBtn = a => {
  const total = a.status === 'FINISHED' ? airedCount(a) : 0;
  const mark = quickMark(a.id, total);
  return `<button class="quick" type="button" data-list="${a.id}" data-shelf-open="${a.id}" data-total="${total}" aria-pressed="${mark.on}" aria-expanded="false" aria-haspopup="menu" aria-label="${mark.say}" title="${mark.say}">${mark.icon}</button>`;
};
export function syncListButton(b) {
  const id = Number(b.dataset.list);
  if (b.hasAttribute('data-shelf-open')) {
    const mark = quickMark(id, Number(b.dataset.total) || 0);
    b.setAttribute('aria-pressed', mark.on);
    b.innerHTML = mark.icon;
    b.setAttribute('aria-label', mark.say);
    b.title = mark.say;
    return;
  }
  const on = inList(id);
  b.setAttribute('aria-pressed', on);
  // On a television the button opens the library menu, so it says where the
  // show sits: on a shelf, or on My list.
  const shelf = SHELVES.find(s => s.id === shelfOf(id));
  if (shelf && document.documentElement.classList.contains('tv')) {
    b.innerHTML = `${icon('bookmark')}<span>${shelf.label}</span>`;
    return;
  }
  b.innerHTML = listBtnInner(on);
}

/* ---------- images ---------- */
export const img = (src, alt = '', extra = '') =>
  `<img class="fade" src="${esc(src)}" alt="${esc(alt)}" loading="lazy" decoding="async"${extra}>`;

/* ---------- cards ---------- */
// Let the browser pick the smaller cover when the card is small (laptops, phones): about half the bytes per poster.
const posterSet = a => (a.coverImage?.large && a.coverImage?.extraLarge
  ? ` srcset="${esc(a.coverImage.large)} 230w, ${esc(a.coverImage.extraLarge)} 460w" sizes="(max-width: 560px) 45vw, (max-width: 1150px) 22vw, 15vw"`
  : '');

export function card(a, { progress = false, note = '', seen: seenIn = null, dismiss = false, tvDetail = [], play = false } = {}) {
  // On a television a card opens the details page, like everything else:
  // watching takes the whole screen, so arriving there is asked for by the
  // button that says so - never by pointing at a poster.
  const tvNow = () => document.documentElement.classList.contains('tv')
    || new URLSearchParams(location.search).get('tv') === '1';
  const television = tvNow();
  // `play` opens the player instead of the details: at your own next episode, not the newest.
  const href = television || !(progress || play) ? `/anime/${a.id}` : `/watch/${a.id}`;
  // `seen` lets a caller state how many episodes *this* view counts — the continue
  // watching rail knows what you watched here, which is not always everything marked.
  const seen = progress ? (Number.isFinite(seenIn) ? seenIn : watchedSet(a.id).size) : 0;
  const total = a.episodes || airedCount(a);
  const s = score(a);
  const line = note || (progress ? `Episode ${seen + 1} next${total ? ` of ${total}` : ''}` : meta(a.seasonYear, eps(a)));
  const tvLines = television
    ? (Array.isArray(tvDetail) ? tvDetail : []).filter(line => line != null && line !== '').slice(0, 2)
    : [];
  // The trailer id is what the hovered card plays. Most titles have one.
  const yt = ytId(a);
  if (globalThis.KomaAndroid?.render && (television || !play)) { // the native card opens the player only for `progress`
    const html = KomaAndroid.render(JSON.stringify({
      kind: 'card', id: Number(a.id), title: name(a), progress, dismiss, details: tvLines.map(String),
      image: img(a.coverImage?.large || big(a), '', posterSet(a)), quick: quickBtn(a),
      score: s, soon: a.status === 'NOT_YET_RELEASED', format: pretty(a.format), trailer: yt,
      percent: progress && total ? String(Math.min(100, (seen / total) * 100)) : '',
      meta: meta(studio(a), (a.genres || [])[0]), line: String(line),
      icons: { play: icon('play'), star: s && icon('star'), x: dismiss && icon('x') },
    }));
    if (html) return html;
  }
  return `<article class="card"${yt ? ` data-trailer="${esc(yt)}"` : ''}>
    <div class="poster-wrap">
      <a class="poster" href="${href}" tabindex="-1" aria-hidden="true">
        ${img(a.coverImage?.large || big(a), '', posterSet(a))}
        ${s ? `<span class="badge score">${icon('star')}${s}</span>` : a.status === 'NOT_YET_RELEASED' ? '<span class="badge new">Soon</span>' : ''}
        ${a.format ? `<span class="badge fmt">${esc(pretty(a.format))}</span>` : ''}
        <span class="play-hint">${icon('play')}</span>
        ${progress && total ? `<span class="bar"><i style="width:${Math.min(100, (seen / total) * 100)}%"></i></span>` : ''}
      </a>
      <div class="aud-row" data-audio-badge="${a.id}" aria-hidden="true"></div>
      ${quickBtn(a)}
      ${dismiss ? `<button class="card-x" type="button" data-continue-remove="${a.id}" aria-label="Take ${esc(name(a))} out of Continue watching" title="Take out of Continue watching">${icon('x')}</button>` : ''}
      <div class="card-hover">${s ? `<b>${icon('star')}${s}</b>` : ''}<span>${esc(meta(studio(a), (a.genres || [])[0]))}</span></div>
    </div>
    ${tvLines.length
      ? `<div class="card-tv-info"><a class="card-title" href="${href}">${esc(name(a))}</a><div class="card-tv-detail">${tvLines.map(line => `<span>${esc(line)}</span>`).join('')}</div></div>`
      : `<a class="card-title" href="${href}">${esc(name(a))}</a>`}
    <p class="card-meta">${esc(line)}</p>
  </article>`;
}

export const rankCard = (a, i) => `<div class="rank-card"><span class="rank-num" aria-hidden="true">${i + 1}</span>${card(a)}</div>`;

export const genreTile = g => `<a class="genre" style="--h:${hue(g)}" href="/browse?genre=${encodeURIComponent(g)}">${esc(g)}</a>`;

export const skCard = () => '<div class="card" aria-hidden="true"><div class="sk sk-poster"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div></div>';
export const skCards = n => Array.from({ length: n }, skCard).join('');
export const skRow = () => `<section class="row" aria-hidden="true"><div class="row-head"><div class="sk sk-line" style="width:220px;height:24px;margin:0"></div></div>
  <div class="rail"><div class="track">${skCards(9)}</div></div></section>`;

/* ---------- rows ---------- */
export const row = ({ title, sub = '', link = '', linkLabel = 'View all', body, wide = false, id = '' }) =>
  globalThis.KomaAndroid?.render?.(JSON.stringify({
    kind: 'row', title, sub, link, linkLabel, body, wide, id, icons: { left: icon('left'), right: icon('right') },
  })) ?? `
  <section class="row"${id ? ` id="${id}"` : ''}>
    <div class="row-head"><h2 class="section-title">${title}${sub ? `<span>${esc(sub)}</span>` : ''}</h2>${link ? `<a class="link-btn" href="${link}">${linkLabel}${icon('right')}</a>` : ''}</div>
    <div class="rail${wide ? ' wide' : ''}">
      <button class="rail-btn prev" type="button" aria-label="Scroll left" disabled><span>${icon('left')}</span></button>
      <div class="track">${body}</div>
      <button class="rail-btn next" type="button" aria-label="Scroll right"><span>${icon('right')}</span></button>
    </div>
  </section>`;

export function initRails(root) {
  for (const rail of $$('.rail', root)) {
    const track = $('.track', rail);
    const [prev, next] = $$('.rail-btn', rail);
    if (!prev) continue;
    // Scrolling fires continuously: coalesce the state read to one frame and
    // only touch the buttons when their disabled state actually changes.
    let scheduled = false;
    const compute = () => {
      scheduled = false;
      const left = track.scrollLeft;
      const atStart = left < 8;
      const atEnd = left + track.clientWidth >= track.scrollWidth - 8;
      if (prev.disabled !== atStart) prev.disabled = atStart;
      if (next.disabled !== atEnd) next.disabled = atEnd;
    };
    const update = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(compute); } };
    const size = () => {
      const p = $('.poster', track);
      if (p) rail.style.setProperty('--poster-h', `${p.offsetHeight}px`);
      update();
    };
    const smooth = () => (motionAllowed() && !isLitePhone() ? 'smooth' : 'auto');
    prev.addEventListener('click', () => track.scrollBy({ left: -track.clientWidth * 0.85, behavior: smooth() }));
    next.addEventListener('click', () => track.scrollBy({ left: track.clientWidth * 0.85, behavior: smooth() }));
    track.addEventListener('scroll', update, { passive: true });
    new ResizeObserver(size).observe(track);
    size();
  }
}

/* ---------- hero spotlight ---------- */
const heroMeta = a => [
  score(a) && `<span class="star">${icon('star')}${score(a)}</span>`,
  pretty(a.format), eps(a), a.seasonYear, a.status === 'RELEASING' && 'Airing',
].filter(Boolean).map(x => `<span>${x}</span>`).join('')
  + `<span class="hero-aud" data-audio-badge="${a.id}"></span>`;

export function hero(list) {
  if (globalThis.KomaAndroid?.render) {
    const html = KomaAndroid.render(JSON.stringify({
      kind: 'hero', icons: { spark: icon('spark'), play: icon('play'), left: icon('left'), right: icon('right') },
      slides: list.map(a => ({
        id: Number(a.id), title: name(a), description: plain(a.description), meta: heroMeta(a),
        banner: a.bannerImage, cover: big(a), button: listBtn(a.id),
        seen: watchedSet(a.id).size > 0, single: a.episodes === 1 || a.format === 'MOVIE',
      })),
    }));
    if (html) return html;
  }
  return `<section class="hero" aria-roledescription="carousel" aria-label="Spotlight">
    <div class="hero-inner">
      ${list.map((a, i) => { const seen = watchedSet(a.id).size;
        return `<article class="slide${i ? '' : ' on'}" aria-roledescription="slide" aria-label="${i + 1} of ${list.length}"${i ? ' aria-hidden="true" inert' : ''}>
        <div class="hero-backdrop${a.bannerImage ? ' has-banner' : ' has-cover'}">
          <img src="${esc(a.bannerImage || big(a))}" alt="" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async">
        </div>
        <div class="hero-body">
          <span class="hero-badge">${icon('spark')}Spotlight ${i + 1} of ${list.length}${icon('right')}</span>
          <h1 class="hero-title">${esc(name(a))}</h1>
          <div class="hero-meta">${heroMeta(a)}</div>
          <p class="hero-sub">${esc(plain(a.description))}</p>
          <div class="hero-actions">
            <a class="btn btn-primary" href="/watch/${a.id}">${icon('play')}${seen ? 'Continue watching' : a.episodes === 1 || a.format === 'MOVIE' ? 'Watch now' : 'Watch Episode 1'}</a>
            ${listBtn(a.id)}
          </div>
        </div>
        <div class="hero-figure${a.bannerImage ? '' : ' cover'}">
          ${a.bannerImage
            ? `<img src="${esc(a.bannerImage)}" alt="" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async">`
            : `<img class="blur" src="${esc(big(a))}" alt="" aria-hidden="true">
               <img class="shot" src="${esc(big(a))}" alt="" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async">`}
        </div>
      </article>`; }).join('')}
      ${list.length > 1 ? `<div class="hero-ctrl">
        <button class="icon-btn" type="button" data-step="-1" aria-label="Previous slide">${icon('left')}</button>
        <div class="dots">${list.map((_, i) => `<button class="dot${i ? '' : ' on'}" type="button" aria-label="Show slide ${i + 1}"><i></i></button>`).join('')}</div>
        <button class="icon-btn" type="button" data-step="1" aria-label="Next slide">${icon('right')}</button>
      </div>` : ''}
    </div>
  </section>`;
}

export function initHero(el) {
  if (!el) return;
  const slides = $$('.slide', el);
  const dots = $$('.dot', el);
  if (slides.length < 2) return;
  let cur = 0;
  const show = n => {
    cur = (n + slides.length) % slides.length;
    slides.forEach((s, i) => {
      const on = i === cur;
      s.classList.toggle('on', on);
      s.toggleAttribute('inert', !on);
      on ? s.removeAttribute('aria-hidden') : s.setAttribute('aria-hidden', 'true');
    });
    dots.forEach((d, i) => {
      d.classList.remove('on');
      if (i === cur) { void d.offsetWidth; d.classList.add('on'); }
    });
  };
  // The progress bar drives autoplay only while motion is allowed. Keep the
  // listener installed so changing the setting does not require rebuilding the
  // page, but ignore every fill event while the static interface is active.
  const syncMotion = () => el.classList.toggle('paused', !motionAllowed());
  syncMotion();
  el.addEventListener('animationend', e => {
    if (e.animationName === 'fill' && motionAllowed()) show(cur + 1);
  });
  dots.forEach((d, i) => d.addEventListener('click', () => show(i)));
  $$('[data-step]', el).forEach(b => b.addEventListener('click', () => show(cur + Number(b.dataset.step))));
  const pause = on => { if (motionAllowed()) el.classList.toggle('paused', on); };
  el.addEventListener('mouseenter', () => pause(true));
  el.addEventListener('mouseleave', () => pause(false));
  el.addEventListener('focusin', () => pause(true));
  el.addEventListener('focusout', () => pause(false));
  let x0 = null;
  el.addEventListener('pointerdown', e => { x0 = e.clientX; });
  el.addEventListener('pointerup', e => {
    if (x0 != null && Math.abs(e.clientX - x0) > 60) show(cur + (e.clientX < x0 ? 1 : -1));
    x0 = null;
  });
}

/* ---------- custom dropdown ---------- */
export function selectHTML({ name: key, label, options, value = '', any = 'Any', find = options.length > 12, align = '', multi = false }) {
  if (multi) {
    // Multi-selects hold a comma-joined value; the button shows a chip per pick.
    const sel = String(value).split(',').map(s => s.trim()).filter(Boolean);
    const labelOf = v => options.find(([ov]) => String(ov) === String(v))?.[1] || v;
    const chips = sel.map(v => `<span class="sel-chip" data-val="${esc(v)}">${esc(labelOf(v))}<i role="button" tabindex="-1" aria-label="Remove">${icon('x')}</i></span>`).join('');
    return `<div class="select multi${sel.length ? ' set' : ''}${align ? ` ${align}` : ''}" data-name="${key}" data-value="${esc(sel.join(','))}" data-multi="true">
      <button type="button" class="select-btn" aria-haspopup="listbox" aria-expanded="false"><small>${esc(label)}</small><span class="val">${chips || `<span class="ph">Any ${esc(label.toLowerCase())}</span>`}</span>${icon('down')}</button>
      <div class="select-menu" role="listbox" aria-multiselectable="true" aria-label="${esc(label)}" tabindex="-1">
        ${find ? `<div class="select-find"><input type="text" placeholder="Filter ${esc(label.toLowerCase())}" aria-label="Filter ${esc(label)}" autocomplete="off"></div>` : ''}
        ${options.map(([v, l]) => `<div class="opt" role="option" data-value="${esc(v)}" aria-selected="${sel.includes(String(v))}"><span>${esc(l)}</span>${icon('check')}</div>`).join('')}
        <div class="opt-empty" hidden>No matches</div>
      </div>
    </div>`;
  }
  const all = any == null ? options : [['', any], ...options];
  const cur = all.find(([v]) => String(v) === String(value)) || all[0];
  return `<div class="select${value !== '' && any != null ? ' set' : ''}${align ? ` ${align}` : ''}" data-name="${key}" data-value="${esc(cur[0])}">
    <button type="button" class="select-btn" aria-haspopup="listbox" aria-expanded="false"><small>${esc(label)}</small><span class="val">${esc(cur[1])}</span>${icon('down')}</button>
    <div class="select-menu" role="listbox" aria-label="${esc(label)}" tabindex="-1">
      ${find ? `<div class="select-find"><input type="text" placeholder="Filter ${esc(label.toLowerCase())}" aria-label="Filter ${esc(label)}" autocomplete="off"></div>` : ''}
      ${all.map(([v, l]) => `<div class="opt" role="option" data-value="${esc(v)}" aria-selected="${String(v) === String(cur[0])}"><span>${esc(l)}</span>${icon('check')}</div>`).join('')}
      <div class="opt-empty" hidden>No matches</div>
    </div>
  </div>`;
}

function closeSelects(except) {
  for (const s of $$('.select.open')) if (s !== except) s._close(false);
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('.select')) closeSelects(); });

export function initSelect(el, onChange) {
  const multi = el.dataset.multi === 'true';
  const btn = $('.select-btn', el);
  const menu = $('.select-menu', el);
  const find = $('.select-find input', el);
  const visible = () => $$('.opt:not([hidden])', menu);
  const labelOf = v => $(`.opt[data-value="${v}"] span`, menu)?.textContent || v;
  let active = -1;
  let typed = '';
  let typedAt = 0;

  const setActive = (i, scroll = true) => {
    const o = visible();
    o.forEach(x => x.classList.remove('active'));
    active = Math.max(0, Math.min(o.length - 1, i));
    if (!o[active]) return;
    o[active].classList.add('active');
    if (!scroll) return;
    // Only the menu may scroll. scrollIntoView() also scrolls every scrollable
    // ancestor, including the page, which made a television jump to the top
    // or bottom of Browse whenever the active option changed.
    const mr = menu.getBoundingClientRect();
    const r = o[active].getBoundingClientRect();
    if (r.top < mr.top) menu.scrollTop -= mr.top - r.top;
    else if (r.bottom > mr.bottom) menu.scrollTop += r.bottom - mr.bottom;
  };
  const moveActive = delta => {
    const o = visible();
    if (!o.length) return false;
    const at = o.findIndex(x => x.classList.contains('active'));
    setActive(Math.max(0, Math.min(o.length - 1, (at < 0 ? 0 : at) + delta)));
    return true;
  };
  const pickActive = () => {
    const o = visible().find(x => x.classList.contains('active')) || visible()[0];
    if (!o) return false;
    o.click();
    return true;
  };
  const filter = q => {
    let n = 0;
    for (const o of $$('.opt', menu)) {
      const hit = o.textContent.toLowerCase().includes(q.toLowerCase());
      o.hidden = !hit;
      n += hit;
    }
    $('.opt-empty', menu).hidden = n > 0;
    setActive(0);
  };
  const open = () => {
    if (el.classList.contains('open')) return;
    closeSelects(el);
    el.classList.add('open');
    el.classList.remove('flip');
    if (menu.getBoundingClientRect().right > document.documentElement.clientWidth - 8) el.classList.add('flip');
    btn.setAttribute('aria-expanded', 'true');
    setActive(Math.max(0, visible().findIndex(x => x.getAttribute('aria-selected') === 'true')));
    // On a television the selector keeps the focus. Moving it into the menu
    // makes the WebView zoom or pan towards the list, while the remote only
    // needs the highlighted option. The mouse version still focuses the menu
    // so its filter field and keyboard navigation work as before.
    if (document.documentElement.classList.contains('tv')) {
      btn.focus({ preventScroll: true });
      return;
    }
    (find || menu).focus({ preventScroll: true });
  };
  const close = (focus = true) => {
    if (!el.classList.contains('open')) return;
    el.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    if (find) { find.value = ''; filter(''); }
    if (focus) btn.focus({ preventScroll: true });
  };
  const paintMultiBtn = () => {
    const list = el.dataset.value ? el.dataset.value.split(',').filter(Boolean) : [];
    $('.val', el).innerHTML = list.map(v => `<span class="sel-chip" data-val="${esc(v)}">${esc(labelOf(v))}<i role="button" tabindex="-1" aria-label="Remove">${icon('x')}</i></span>`).join('')
      || `<span class="ph">Any ${esc($('small', btn).textContent.toLowerCase())}</span>`;
    el.classList.toggle('set', list.length > 0);
  };
  const set = (v, notify) => {
    if (multi) {
      const list = el.dataset.value ? el.dataset.value.split(',').filter(Boolean) : [];
      const value = String(v);
      const added = !list.includes(value);
      if (added) list.push(value);
      el.dataset.value = list.join(',');
      $$('.opt', menu).forEach(x => x.setAttribute('aria-selected', list.includes(x.dataset.value)));
      paintMultiBtn();
      if (notify && added) onChange?.(el.dataset.value);
      return;
    }
    const o = $$('.opt', menu).find(x => x.dataset.value === String(v)) || $('.opt', menu);
    el.dataset.value = o.dataset.value;
    $$('.opt', menu).forEach(x => x.setAttribute('aria-selected', x === o));
    $('.val', el).textContent = o.textContent.trim();
    el.classList.toggle('set', o.dataset.value !== '' && $('.opt', menu).dataset.value === '');
    if (notify) onChange?.(o.dataset.value);
  };
  const remove = (v, notify) => {
    if (!multi) return;
    const list = el.dataset.value ? el.dataset.value.split(',').filter(Boolean) : [];
    const at = list.indexOf(String(v));
    if (at < 0) return;
    list.splice(at, 1);
    el.dataset.value = list.join(',');
    $$('.opt', menu).forEach(x => x.setAttribute('aria-selected', list.includes(x.dataset.value)));
    paintMultiBtn();
    if (notify) onChange?.(el.dataset.value);
  };
  el._close = close;
  el._move = moveActive;
  el._pick = pickActive;
  el.setValue = v => {
    if (multi) { el.dataset.value = String(v ?? ''); $$('.opt', menu).forEach(x => x.setAttribute('aria-selected', el.dataset.value.split(',').includes(x.dataset.value))); paintMultiBtn(); }
    else set(v, false);
  };

  btn.addEventListener('click', e => {
    const x = e.target.closest('.sel-chip i');
    if (x) { remove(x.closest('.sel-chip').dataset.val, true); return; } // remove one chip without opening the menu
    el.classList.contains('open') ? close() : open();
  });
  // A menu that keeps its grip after the focus has left it steals the next
  // centre-button press: selecting a rail category could quietly choose a
  // filter instead and leave the viewer on Browse.
  el.addEventListener('focusout', e => {
    if (!el.contains(e.relatedTarget)) close(false);
  });
  // On a television the arrows move the focus and nothing else: the list
  // opens with the middle button, the way everything else does.
  btn.addEventListener('keydown', e => {
    if (document.documentElement.classList.contains('tv')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
  });
  menu.addEventListener('click', e => {
    const o = e.target.closest('.opt');
    if (!o) return;
    set(o.dataset.value, multi ? true : o.getAttribute('aria-selected') !== 'true');
    if (!multi) close();
  });
  menu.addEventListener('mousemove', e => {
    const o = e.target.closest('.opt');
    if (o && !o.classList.contains('active')) setActive(visible().indexOf(o), false);
  });
  find?.addEventListener('input', () => filter(find.value));
  el.addEventListener('keydown', e => {
    if (!el.classList.contains('open')) return;
    const o = visible();
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive(active + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(active - 1); }
    else if (e.key === 'Home' && !find) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && !find) { e.preventDefault(); setActive(o.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); if (o[active]) { set(o[active].dataset.value, true); if (!multi) close(); } }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Tab') close(false);
    else if (!find && e.key.length === 1) {
      // Type-ahead: letters typed in quick succession build a prefix, like a native <select>.
      typed = Date.now() - typedAt > 700 ? e.key : typed + e.key;
      typedAt = Date.now();
      const i = o.findIndex(x => x.textContent.trim().toLowerCase().startsWith(typed.toLowerCase()));
      if (i >= 0) setActive(i);
    }
  });
}

export const switchHTML = (id, label, checked) =>
  `<label class="switch"><input type="checkbox" id="${id}"${checked ? ' checked' : ''}><span class="knob"></span>${esc(label)}</label>`;

/* ---------- episodes ---------- */
/**
 * Merge AniList's airing schedule (numbers, dates) with streaming-service episode
 * listings (titles, thumbnails, links) into one list of episodes. When the local
 * streaming source carries more episodes than AniList lists (source-side extras,
 * AniList undercounts), `sourceEps` extends the list so nothing playable is hidden.
 *
 * `offset` is where this part of the show starts inside a list that is numbered
 * for the whole franchise: a show split into cours is one entry per part, but
 * the lists the sites keep run through the whole season.
 */
/** "Filler" or "Recap" beside an episode. `flags` is what episodeFlags() answered, or nothing yet. */
/** What the viewer wants to know before picking an episode: filler, a recap, dubbed. */
export const episodeTag = (flags, { n, dub }) => {
  const tag = flags?.filler.has(n) ? 'Filler' : flags?.recap.has(n) ? 'Recap' : '';
  return [tag, dub && 'Dub'].filter(Boolean).map(t => `<em class="ep-kind">${t}</em>`).join('');
};

export function episodeIndex(a, schedule, sourceEps = [], offset = 0) {
  if (globalThis.KomaAndroid?.episodeIndex) {
    const { streamingEpisodes, description, episodes, nextAiringEpisode, format, status } = a;
    const rows = KomaAndroid.episodeIndex(JSON.stringify({
      show: { streamingEpisodes, description, episodes, nextAiringEpisode, format, status },
      schedule, source: sourceEps, offset,
    }));
    if (rows) return JSON.parse(rows);
  }
  const oneOff = ['MOVIE', 'SPECIAL', 'OVA', 'ONA'].includes(a.format);
  const named = new Map();
  (a.streamingEpisodes || []).forEach((e, i) => {
    const n = Number(e.title.match(/Episode\s+(\d+)/i)?.[1] ?? i + 1);
    if (!named.has(n)) named.set(n, { ...e, title: e.title.replace(/^Episode\s+\d+\s*[-:–]\s*/i, '') });
  });
  const stripNum = t => String(t || '').replace(/^Episode\s+\d+\s*[-:–]\s*/i, '');
  // A title that says nothing cannot be shown: "Episode 12", or AniList's
  // "Untitled" for the listings it carries without a name. The episode's
  // number is the honest fallback.
  const realTitle = t => {
    const v = stripNum(t).trim();
    return v && !/^episode\s*\d+$/i.test(v) && !/^untitled$/i.test(v) ? v : '';
  };
  const src = new Map(sourceEps.filter(e => e.num !== null && e.num !== '' && Number.isFinite(Number(e.num))).map(e => [Number(e.num), e]));
  const dates = new Map(schedule.map(s => [s.episode, s.airingAt]));
  // AniList's streamingEpisodes and the local streaming source both sometimes
  // carry a whole franchise listing (every season merged) on one entry, which
  // would leak other seasons' episodes into this one as unplayable ghosts.
  // When AniList declares how many episodes this entry has — or where its
  // airing currently is — neither list may extend past that; only an entry
  // with no declared count at all trusts them fully.
  const listsMax = (arrs) => Math.max(0, ...arrs.flat());
  // Some AniList entries explicitly count a listed episode 0 in their total.
  // It is a special, not another regular episode after the finale. A franchise
  // listing alone is not proof: the next cour shares it but not the extra count.
  const hasZero = (named.has(0) || src.has(0) || dates.has(0))
    && /\b(?:includes?|including)\s+(?:episode|ep\.?)\s*0\b/i.test(String(a.description || ''));
  // A standalone movie/special/OVA is one entry regardless of a missing
  // episode count, and "includes episode 0" describes a TV season, not it.
  const declared = Math.max(0, (a.episodes || 0) - (hasZero && !oneOff ? 1 : 0));
  const cap = Math.max(declared, a.nextAiringEpisode ? a.nextAiringEpisode.episode - 1 : 0);
  const highest = listsMax([[...named.keys()], [...src.keys()], [...dates.keys()]]);
  const total = Math.min(3000, Math.max(declared, cap ? Math.min(highest, cap) : highest,
    a.nextAiringEpisode?.episode || 0, oneOff ? 1 : 0));
  const aired = a.nextAiringEpisode ? a.nextAiringEpisode.episode - 1 : a.status === 'NOT_YET_RELEASED' ? 0 : Infinity;
  return Array.from({ length: total }, (_, i) => {
    const n = i + 1;
    // AniList's list is numbered for the whole season, so this part starts
    // `offset` episodes in; the source's list is already this part's.
    const s = named.get(n + offset);
    const x = src.get(n);
    const xt = x ? realTitle(x.title) : '';
    // The source's own title wins when it says something; AniList's "Untitled"
    // says nothing, and the number is shown instead.
    const st = s ? realTitle(s.title) : '';
    const title = xt || st || (a.format === 'MOVIE' && total === 1 ? 'Feature' : '');
    return {
      n, title,
      thumb: x?.thumb || s?.thumbnail, url: s?.url, site: s?.site, at: dates.get(n), later: n > aired, dub: x?.dub === true,
    };
  });
}
