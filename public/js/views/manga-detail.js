import { api } from '../api.js';
import { MANGA_SOURCES, mangaChaptersPath, mangaProgress, mangaSource, setMangaSource } from '../manga-store.js';
import { chapterDate, chapterLabel } from '../manga-ui.js';
import { setActivity } from '../presence.js';
import { $, esc, icon, img, initSelect, pretty, selectHTML, setTitle } from '../ui.js';

export async function mangaDetail(root, { params: [id], alive }) {
  document.documentElement.classList.add('has-hero');
  root.innerHTML = `<section class="d-hero"><div class="d-head"><div class="sk d-poster"></div>
    <div><div class="sk sk-line" style="width:40%;height:14px"></div><div class="sk sk-line" style="width:70%;height:46px;margin-top:16px"></div>
    <div class="sk sk-line" style="width:55%;height:30px;margin-top:18px"></div><div class="sk sk-line" style="width:90%;height:70px;margin-top:18px"></div></div></div></section>`;

  const [manga, feed] = await Promise.all([api(`/manga/${id}`),
    // A source that does not answer must leave the page, and the choice of another source, in place.
    api(mangaChaptersPath(id)).catch(error => ({ chapters: [], error: error.message }))]);
  if (!alive()) return;
  const chapters = feed.chapters || [];
  const saved = mangaProgress(id);
  const resume = saved?.chapterId ? chapters.find(chapter => chapter.id === saved.chapterId) || { id: saved.chapterId, chapter: saved.chapter, title: saved.chapterTitle } : null;
  // The feed is newest first; reading starts with the oldest available chapter.
  const first = chapters[chapters.length - 1];
  const start = resume || first;
  setTitle(manga.title);
  setActivity({ details: manga.title, state: 'Browsing manga on Koma', largeImage: manga.coverExternal || undefined, largeText: manga.title });

  root.innerHTML = `
    <section class="d-hero manga-hero">
      <div class="d-backdrop cover"><img class="d-fill fade" src="${esc(manga.cover)}" alt="" decoding="async"></div>
      <div class="d-head">
        <div class="d-poster">${img(manga.cover, `Cover of ${manga.title}`)}</div>
        <div class="d-info">
          <nav class="crumbs" aria-label="Breadcrumb"><a href="/manga">Manga</a>${icon('right')}<span>${esc(manga.title)}</span></nav>
          <h1>${esc(manga.title)}</h1>
          ${manga.altTitle ? `<p class="d-alt">${esc(manga.altTitle)}</p>` : ''}
          <div class="chips">
            <span class="chip">${icon('book')}Manga</span>
            ${manga.status ? `<span class="chip${manga.status === 'ongoing' ? ' live' : ''}">${esc(pretty(manga.status))}</span>` : ''}
            ${manga.year ? `<span class="chip">${manga.year}</span>` : ''}
            ${manga.lastChapter ? `<span class="chip">Chapter ${esc(manga.lastChapter)}</span>` : ''}
            ${manga.tags.slice(0, 6).map(tag => `<span class="chip">${esc(tag)}</span>`).join('')}
          </div>
          ${manga.description ? `<p class="d-syn clamp">${esc(manga.description.replace(/\s*\n+\s*/g, ' '))}</p>` : ''}
          <div class="d-actions">
            ${start ? `<a class="btn btn-primary" href="/read/${start.id}${saved?.page > 1 ? `?page=${saved.page}` : ''}">${icon('book')}${resume ? `Continue ${chapterLabel(start)}` : chapters.length > 1 ? 'Start reading' : 'Read now'}</a>` : ''}
            <a class="btn btn-ghost" href="#chapters">${icon('grid')}${chapters.length} chapter${chapters.length === 1 ? '' : 's'}</a>
          </div>
        </div>
      </div>
    </section>
    <section class="panel manga-details-panel" id="chapters">
      <div class="manga-chapters-head"><div><h2>Chapters</h2><p>English chapters available to read in Koma.</p></div>
        <div class="manga-chapters-tools">${selectHTML({ name: 'source', label: 'Source', options: MANGA_SOURCES, value: mangaSource(id), any: null, align: 'end' })}
        ${chapters.length > 1 ? '<button class="btn btn-ghost btn-sm" type="button" data-chapter-order>Newest first</button>' : ''}</div></div>
      <div class="manga-chapter-list"></div>
    </section>`;

  let oldest = true;
  const list = $('.manga-chapter-list', root);
  const read = new Set(saved?.read || []);
  const paint = () => {
    const ordered = oldest ? [...chapters].reverse() : chapters;
    list.innerHTML = ordered.length ? ordered.map(chapter => `<a class="manga-chapter${read.has(chapter.id) ? ' read' : ''}${chapter.id === start?.id ? ' current' : ''}" href="/read/${chapter.id}">
      <span class="manga-chapter-number">${esc(chapterLabel(chapter))}</span>
      <span class="manga-chapter-name">${esc(chapter.title || 'Untitled chapter')}<small>${esc([chapter.group, chapterDate(chapter.publishAt)].filter(Boolean).join(' · '))}</small></span>
      <span class="manga-chapter-pages">${chapter.pages ? `${chapter.pages} pages` : ''}</span>
      <span class="manga-chapter-state">${read.has(chapter.id) ? `${icon('check')}Read` : icon('right')}</span>
    </a>`).join('') : `<div class="empty-state"><div class="bubble">${icon('book')}</div><h2>${feed.error ? 'This source didn’t answer' : 'No English chapters here'}</h2><p>${esc(feed.error || 'No English chapters are available to read from this source yet.')}</p></div>`;
  };
  initSelect($('.select[data-name="source"]', root), async source => {
    setMangaSource(id, source);
    await mangaDetail(root, { params: [id], alive });
    if (!alive()) return;
    $('#chapters', root)?.scrollIntoView();
    $('.select[data-name="source"] .select-btn', root)?.focus({ preventScroll: true });
  });
  $('[data-chapter-order]', root)?.addEventListener('click', event => {
    oldest = !oldest;
    event.currentTarget.textContent = oldest ? 'Newest first' : 'Oldest first';
    paint();
  });
  paint();
}
