import { esc, icon, img } from './ui.js';

export const chapterLabel = chapter => chapter?.chapter ? `Chapter ${chapter.chapter}` : 'Oneshot';
export const chapterDate = value => {
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? new Date(time).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
};

export function localMangaCover(value, fallbackSize = 512) {
  const source = String(value || '');
  if (!source.startsWith('https://uploads.mangadex.org/covers/')) return source;
  try {
    const url = new URL(source);
    const parts = url.pathname.split('/').filter(Boolean);
    const id = parts[1] || '';
    const original = decodeURIComponent(parts.slice(2).join('/'));
    const sized = /^(.*)\.(256|512)\.jpg$/.exec(original);
    const file = sized?.[1] || original;
    const size = sized?.[2] || String(fallbackSize);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[A-Za-z0-9._-]{1,240}$/.test(file)) return '';
    return `/api/manga/cover/${id}/${size}/${file}`;
  } catch { return ''; }
}

export function mangaCard(manga, { resume = null } = {}) {
  const href = resume?.chapterId
    ? `/read/${resume.chapterId}${resume.page > 1 ? `?page=${resume.page}` : ''}`
    : `/manga/${manga.id}`;
  const line = resume
    ? `${chapterLabel(resume)} · Page ${resume.page}${resume.pages ? ` of ${resume.pages}` : ''}`
    : [manga.year, manga.lastChapter ? `Chapter ${manga.lastChapter}` : ''].filter(Boolean).join(' · ') || 'Manga';
  const small = localMangaCover(manga.coverSmall || manga.cover, 256);
  const large = localMangaCover(manga.cover || manga.coverSmall, 512);
  return `<article class="card manga-card">
    <div class="poster-wrap">
      <a class="poster" href="${href}" tabindex="-1" aria-hidden="true">
        ${img(small || large, '', small && large ? ` srcset="${esc(small)} 256w, ${esc(large)} 512w" sizes="(max-width: 560px) 45vw, (max-width: 1150px) 22vw, 15vw"` : '')}
        <span class="badge fmt">Manga</span>
        <span class="play-hint">${icon('book')}</span>
      </a>
    </div>
    <a class="card-title" href="${href}">${esc(manga.title)}</a>
    <p class="card-meta">${esc(line)}</p>
  </article>`;
}
