import { api } from '../api.js';
import { mangaChaptersPath, mangaFit, mangaMode, saveMangaPage, setMangaFit, setMangaMode } from '../manga-store.js';
import { chapterLabel } from '../manga-ui.js';
import { setActivity } from '../presence.js';
import { $, $$, esc, icon, setTitle } from '../ui.js';

export async function mangaReader(root, { params: [id], query, alive }) {
  root.innerHTML = '<div class="reader-loading"><span class="sk sk-line"></span><p>Opening chapter…</p></div>';
  const data = await api(`/manga/chapter/${id}`);
  if (!alive() || !data.mangaId) return;
  const [manga, feed] = await Promise.all([
    api(`/manga/${data.mangaId}`),
    api(mangaChaptersPath(data.mangaId)).catch(() => ({ chapters: [] })),
  ]);
  if (!alive()) return;
  const chapters = feed.chapters || [];
  let index = chapters.findIndex(chapter => chapter.id === id);
  // Opened from another source than the chosen one: go on from the same chapter number.
  if (index < 0 && data.chapter.chapter) index = chapters.findIndex(chapter => Number(chapter.chapter) === Number(data.chapter.chapter));
  // The feed is newest first: the next chapter is the item before this one.
  const newer = index > 0 ? chapters[index - 1] : null;
  const older = index >= 0 ? chapters[index + 1] || null : null;
  const chapter = data.chapter;
  const total = data.pages;
  const television = document.documentElement.classList.contains('tv') || query.get('tv') === '1';
  let mode = television ? 'paged' : mangaMode();
  let fit = mangaFit(television);
  let current = Math.max(1, Math.min(total, Number(query.get('page')) || 1));
  let scrollFrame = 0;
  let touch = null;
  setTitle(`${chapterLabel(chapter)} · ${manga.title}`);
  setActivity({ details: `${chapterLabel(chapter)} · ${manga.title}`, state: 'Reading manga on Koma', largeImage: manga.coverExternal || undefined, largeText: manga.title });

  root.innerHTML = `<div class="reader-shell" data-mode="${mode}" data-fit="${fit}">
    <header class="reader-toolbar">
      <a class="reader-title" href="/manga/${manga.id}" data-title-link>${icon('left')}<span><b>${esc(manga.title)}</b><small>${esc(chapterLabel(chapter))}${chapter.title ? ` · ${esc(chapter.title)}` : ''}</small></span></a>
      <div class="reader-tools" aria-label="Reading mode">
        <button class="btn btn-ghost btn-sm" type="button" data-mode="paged" aria-pressed="${mode === 'paged'}">Paged</button>
        <button class="btn btn-ghost btn-sm" type="button" data-mode="continuous" aria-pressed="${mode === 'continuous'}">Continuous</button>
        <button class="btn btn-ghost btn-sm reader-fit" type="button" data-fit="screen" aria-pressed="${fit === 'screen'}"${mode === 'continuous' ? ' hidden' : ''}>Fit page</button>
        <button class="btn btn-ghost btn-sm reader-fit" type="button" data-fit="width" aria-pressed="${fit === 'width'}"${mode === 'continuous' ? ' hidden' : ''}>Fit width</button>
      </div>
      <nav class="reader-chapter-nav" aria-label="Chapter navigation">
        ${older ? `<a class="icon-btn" href="/read/${older.id}" aria-label="Previous chapter" title="Previous chapter">${icon('left')}</a>` : '<button class="icon-btn" type="button" disabled aria-label="No previous chapter">' + icon('left') + '</button>'}
        ${newer ? `<a class="icon-btn" href="/read/${newer.id}" aria-label="Next chapter" title="Next chapter">${icon('right')}</a>` : '<button class="icon-btn" type="button" disabled aria-label="No next chapter">' + icon('right') + '</button>'}
      </nav>
    </header>
    <div class="reader-page-bar">
      <button class="icon-btn" type="button" data-page-prev aria-label="Previous page">${icon('left')}</button>
      <label><span class="sr">Page</span><select data-page-select aria-label="Page">${Array.from({ length: total }, (_, i) => `<option value="${i + 1}">Page ${i + 1} of ${total}</option>`).join('')}</select></label>
      <button class="icon-btn" type="button" data-page-next aria-label="Next page">${icon('right')}</button>
      <span class="reader-page-status" role="status" aria-live="polite"></span>
    </div>
    <div class="reader-stage" tabindex="0" aria-label="Manga pages. Use the left and right arrow keys to change pages.">
      ${Array.from({ length: total }, (_, i) => `<figure class="reader-page" data-page="${i + 1}"><img data-src="${data.pageBase}${i + 1}" alt="${esc(chapterLabel(chapter))}, page ${i + 1} of ${total}" decoding="async"><figcaption>Page ${i + 1}</figcaption></figure>`).join('')}
    </div>
    <button class="icon-btn reader-side-nav reader-side-prev" type="button" data-page-prev aria-label="Previous page" title="Previous page">${icon('left')}</button>
    <button class="icon-btn reader-side-nav reader-side-next" type="button" data-page-next aria-label="Next page" title="Next page">${icon('right')}</button>
    <footer class="reader-end">
      <p class="reader-end-label"></p>
      ${newer ? `<a class="btn btn-primary" href="/read/${newer.id}">Next: ${esc(chapterLabel(newer))}${icon('right')}</a>` : `<a class="btn btn-primary" href="/manga/${manga.id}">Back to chapters${icon('right')}</a>`}
    </footer>
  </div>`;

  const shell = $('.reader-shell', root);
  const stage = $('.reader-stage', root);
  const figures = $$('.reader-page', root);
  const select = $('[data-page-select]', root);
  const previous = $$('[data-page-prev]', root);
  const next = $$('[data-page-next]', root);
  const status = $('.reader-page-status', root);

  function loadPage(number) {
    const figure = figures[number - 1];
    const image = figure?.querySelector('img');
    if (!image || image.src) return;
    figure.classList.add('loading');
    image.src = image.dataset.src;
  }
  for (const [i, figure] of figures.entries()) {
    const image = $('img', figure);
    image.addEventListener('load', () => { figure.classList.remove('loading', 'load-error'); image.classList.add('loaded'); });
    image.addEventListener('error', () => {
      if (!image.src) return;
      figure.classList.remove('loading');
      figure.classList.add('load-error');
      if (!$('[data-retry-page]', figure)) {
        const retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn btn-ghost btn-sm';
        retry.dataset.retryPage = String(i + 1);
        retry.textContent = 'Retry page';
        figure.appendChild(retry);
      }
    });
  }

  function paintPage(number) {
    current = number;
    select.value = String(number);
    for (const button of previous) button.disabled = number <= 1;
    for (const button of next) button.disabled = number >= total;
    status.textContent = `${Math.round(number / total * 100)}%`;
    const params = new URLSearchParams(location.search);
    number > 1 ? params.set('page', number) : params.delete('page');
    history.replaceState(history.state, '', location.pathname + (String(params) ? `?${params}` : ''));
    saveMangaPage(manga, chapter, number, total);
  }

  function showPage(number, { scroll = true } = {}) {
    const page = Math.max(1, Math.min(total, Number(number) || 1));
    if (mode === 'paged') {
      for (const [i, figure] of figures.entries()) figure.hidden = i + 1 !== page;
      loadPage(page);
      loadPage(page - 1);
      loadPage(page + 1);
      if (scroll) scrollTo({ top: Math.max(0, shell.offsetTop - 8), behavior: 'auto' });
    } else {
      for (const figure of figures) figure.hidden = false;
      loadPage(page);
      if (scroll) figures[page - 1].scrollIntoView({ block: 'start', behavior: 'auto' });
    }
    paintPage(page);
  }

  function syncTelevisionLayout() {
    document.documentElement.classList.toggle('manga-fit-screen', television && mode === 'paged' && fit === 'screen');
  }

  function changeMode(nextMode) {
    mode = setMangaMode(nextMode);
    shell.dataset.mode = mode;
    $$('button[data-mode]', shell).forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mode === mode)));
    $$('button[data-fit]', shell).forEach(button => { button.hidden = mode === 'continuous'; });
    syncTelevisionLayout();
    showPage(current);
  }

  function changeFit(nextFit) {
    fit = setMangaFit(nextFit, television);
    shell.dataset.fit = fit;
    $$('button[data-fit]', shell).forEach(button => button.setAttribute('aria-pressed', String(button.dataset.fit === fit)));
    syncTelevisionLayout();
    showPage(current);
  }

  shell.addEventListener('click', event => {
    const modeButton = event.target.closest('button[data-mode]');
    if (modeButton) { changeMode(modeButton.dataset.mode); return; }
    const fitButton = event.target.closest('button[data-fit]');
    if (fitButton) { changeFit(fitButton.dataset.fit); return; }
    if (event.target.closest('[data-page-prev]')) { showPage(current - 1); return; }
    if (event.target.closest('[data-page-next]')) { showPage(current + 1); return; }
    const retry = event.target.closest('[data-retry-page]');
    if (retry) {
      const figure = retry.closest('.reader-page');
      const image = $('img', figure);
      retry.remove();
      figure.classList.remove('load-error');
      image.removeAttribute('src');
      image.classList.remove('loaded');
      loadPage(Number(retry.dataset.retryPage));
    }
  });
  select.addEventListener('change', () => showPage(Number(select.value)));

  const lazy = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      loadPage(Number(entry.target.dataset.page));
      lazy.unobserve(entry.target);
    }
  }, { rootMargin: '1200px 0px' }) : null;
  if (lazy) for (const figure of figures) lazy.observe(figure);

  const onScroll = () => {
    if (mode !== 'continuous' || scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (!root.isConnected) return;
      const line = innerHeight * 0.3;
      let page = 1;
      for (const [i, figure] of figures.entries()) {
        if (figure.getBoundingClientRect().top <= line) page = i + 1;
        else break;
      }
      if (page !== current) paintPage(page);
    });
  };
  addEventListener('scroll', onScroll, { passive: true });

  const onKey = event => {
    if (event.target.closest('input, textarea, select, [contenteditable="true"]') || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'ArrowLeft') { event.preventDefault(); showPage(current - 1); }
    else if (event.key === 'ArrowRight') { event.preventDefault(); showPage(current + 1); }
  };
  document.addEventListener('keydown', onKey);
  stage.addEventListener('touchstart', event => {
    const point = event.changedTouches[0];
    touch = point ? { x: point.clientX, y: point.clientY } : null;
  }, { passive: true });
  stage.addEventListener('touchend', event => {
    const point = event.changedTouches[0];
    if (!touch || !point) return;
    const x = point.clientX - touch.x;
    const y = point.clientY - touch.y;
    touch = null;
    if (Math.abs(x) < 60 || Math.abs(x) < Math.abs(y) * 1.25) return;
    showPage(current + (x < 0 ? 1 : -1));
  }, { passive: true });

  const apiForTelevision = {
    key(key) {
      if (document.activeElement !== stage || !root.isConnected) return false;
      if (television && mode === 'paged' && fit === 'width' && (key === 'up' || key === 'down')) {
        const direction = key === 'down' ? 1 : -1;
        const maximum = Math.max(0, document.documentElement.scrollHeight - innerHeight);
        if ((direction < 0 && scrollY > 2) || (direction > 0 && scrollY < maximum - 2)) {
          scrollBy({ top: direction * innerHeight * 0.75, behavior: 'auto' });
          return true;
        }
        // At the edge of the tall page, Up/Down becomes Previous/Next page.
      }
      if (key === 'left' || key === 'up') {
        if (current <= 1) return false;
        showPage(current - 1);
        return true;
      }
      if (key === 'right' || key === 'down' || key === 'center' || key === 'enter') {
        if (current >= total) return false;
        showPage(current + 1);
        return true;
      }
      return false;
    },
  };
  window.komaMangaReader = apiForTelevision;
  const cleanup = () => {
    document.removeEventListener('keydown', onKey);
    removeEventListener('scroll', onScroll);
    lazy?.disconnect();
    if (scrollFrame) cancelAnimationFrame(scrollFrame);
    if (window.komaMangaReader === apiForTelevision) delete window.komaMangaReader;
    document.documentElement.classList.remove('manga-fit-screen');
  };
  addEventListener('koma:route', cleanup, { once: true });

  syncTelevisionLayout();
  showPage(current, { scroll: current > 1 });
}
