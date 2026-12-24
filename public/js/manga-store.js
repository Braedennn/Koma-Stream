// Manga preferences and reading progress. Kept apart from anime libraries and
// account sync; profileKey gives every television profile its own collection.
import { profileKey } from './profiles.js';

const KEY = profileKey('koma.manga.v1');
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHAPTER_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|wc-[0-9a-f]{32}-[0-9A-HJKMNP-TV-Z]{26}|at-[0-9a-f]{32}-\d{1,2}-[A-Za-z0-9_-]{2,40})$/i;
export const MANGA_SOURCES = [['auto', 'Automatic'], ['mangadex', 'MangaDex'], ['weebcentral', 'WeebCentral'], ['atsumaru', 'Atsumaru']];
const isSource = value => MANGA_SOURCES.some(([key]) => key === value);
const HISTORY_CAP = 100;
const READ_CAP = 2000;
const integer = (value, fallback = 0) => Number.isInteger(Number(value)) && Number(value) >= 0 ? Number(value) : fallback;
const cleanId = value => CHAPTER_ID.test(String(value || '')) ? String(value) : '';

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    const items = {};
    for (const [id, entry] of Object.entries(saved?.items || {})) {
      if (!ID.test(id) || !entry || typeof entry !== 'object') continue;
      const chapterId = cleanId(entry.chapterId);
      items[id] = {
        id,
        title: String(entry.title || 'Manga').slice(0, 300),
        cover: String(entry.cover || '').slice(0, 1200),
        chapterId,
        chapter: String(entry.chapter || '').slice(0, 40),
        chapterTitle: String(entry.chapterTitle || '').slice(0, 300),
        page: Math.max(1, integer(entry.page, 1)),
        pages: Math.max(0, integer(entry.pages)),
        at: Math.max(0, integer(entry.at)),
        read: [...new Set((Array.isArray(entry.read) ? entry.read : []).map(cleanId).filter(Boolean))].slice(-READ_CAP),
      };
    }
    return {
      mode: saved?.mode === 'continuous' ? 'continuous' : 'paged',
      fit: saved?.fit === 'width' ? 'width' : 'screen',
      // Early test builds saved Fit width as the implicit TV default. Migrate
      // those saves to a whole page; only the new format preserves an override.
      tvFitVersion: 2,
      tvFit: saved?.tvFitVersion === 2 && saved?.tvFit === 'width' ? 'width' : 'screen',
      items,
      // Only titles moved away from the automatic choice.
      sources: Object.fromEntries(Object.entries(saved?.sources || {}).filter(([id, value]) => ID.test(id) && isSource(value))),
    };
  } catch {
    return { mode: 'paged', fit: 'screen', tvFitVersion: 2, tvFit: 'screen', items: {}, sources: {} };
  }
}

let state = load();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode or full: keep in memory */ }
  dispatchEvent(new Event('koma:manga'));
}
addEventListener('storage', event => {
  if (event.key !== KEY) return;
  state = load();
  dispatchEvent(new Event('koma:manga'));
});

export const mangaMode = () => state.mode;
export function setMangaMode(mode) {
  state.mode = mode === 'continuous' ? 'continuous' : 'paged';
  save();
  return state.mode;
}

export const mangaFit = (television = false) => television ? state.tvFit : state.fit;
export function setMangaFit(fit, television = false) {
  const value = fit === 'width' ? 'width' : 'screen';
  if (television) state.tvFit = value;
  else state.fit = value;
  save();
  return value;
}

export const mangaSource = id => state.sources[id] || 'auto';
export function setMangaSource(id, source) {
  if (source === 'auto' || !isSource(source)) delete state.sources[id];
  else state.sources[id] = source;
  save();
}
export const mangaChaptersPath = id => `/manga/${id}/chapters${state.sources[id] ? `?source=${state.sources[id]}` : ''}`;

export function mangaProgress(id) {
  const entry = state.items[id];
  return entry ? { ...entry, read: [...entry.read] } : null;
}

export const mangaHistory = () => Object.values(state.items)
  .filter(entry => entry.chapterId)
  .sort((a, b) => b.at - a.at)
  .map(entry => ({ ...entry, read: [...entry.read] }));

export function saveMangaPage(manga, chapter, page, pages) {
  const id = cleanId(manga?.id);
  const chapterId = cleanId(chapter?.id);
  if (!id || !chapterId) return;
  const previous = state.items[id] || { read: [] };
  const current = Math.max(1, Math.min(integer(pages, 1), integer(page, 1)));
  const total = Math.max(1, integer(pages, 1));
  const read = new Set(previous.read || []);
  if (current >= total) read.add(chapterId);
  state.items[id] = {
    id,
    title: String(manga.title || previous.title || 'Manga').slice(0, 300),
    cover: String(manga.cover || previous.cover || '').slice(0, 1200),
    chapterId,
    chapter: String(chapter.chapter || '').slice(0, 40),
    chapterTitle: String(chapter.title || '').slice(0, 300),
    page: current,
    pages: total,
    at: Date.now(),
    read: [...read].slice(-READ_CAP),
  };
  const entries = Object.entries(state.items).sort((a, b) => b[1].at - a[1].at);
  state.items = Object.fromEntries(entries.slice(0, HISTORY_CAP));
  save();
}
