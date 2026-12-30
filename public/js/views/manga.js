import { api } from '../api.js';
import { mangaHistory } from '../manga-store.js';
import { mangaCard } from '../manga-ui.js';
import { $, errorBox, esc, icon, initRails, initSelect, row, selectHTML, setTitle, skCards } from '../ui.js';

const SORTS = [['latest', 'Latest chapters'], ['updated', 'Recently updated'], ['title', 'Title A–Z']];
const headingFor = search => search ? `Manga results for “${search}”` : 'Manga';

export async function manga(root, { query, alive }) {
  const initialSearch = (query.get('search') || '').trim();
  const initialSort = query.get('sort') || '';
  const initialTag = query.get('tag') || '';
  const { tags } = await api('/manga/tags').catch(() => ({ tags: initialTag.split(',').filter(Boolean) }));
  if (!alive()) return;
  const continueReading = mangaHistory();
  setTitle(headingFor(initialSearch));
  root.innerHTML = `<div class="page manga-catalogue">
    <div class="page-head"><div><h1>${esc(headingFor(initialSearch))}</h1><p>Browse and read manga, with your reading progress kept on this device.</p></div></div>
    ${continueReading.length && !initialSearch && !initialTag ? `<section class="manga-continue" aria-label="Continue reading">${row({
      title: 'Continue reading', sub: 'Pick up on the exact page you left',
      body: continueReading.slice(0, 12).map(entry => mangaCard(entry, { resume: entry })).join(''),
    })}</section>` : ''}
    <form class="filter-bar" role="search" aria-label="Search manga">
      <label class="field">${icon('search')}<span class="sr">Manga title</span><input name="search" type="search" value="${esc(initialSearch)}" placeholder="Search manga" autocomplete="off" maxlength="100"></label>
      ${selectHTML({ name: 'tag', label: 'Tags', value: initialTag, options: tags.map(t => [t, t]), find: true, multi: true })}
      ${selectHTML({ name: 'sort', label: 'Sort', value: initialSort, options: SORTS, any: initialSearch ? 'Best match' : 'Most popular', align: 'right' })}
    </form>
    <div class="active-filters" aria-live="polite"></div>
    <div class="grid" id="manga-grid"></div>
    <div class="sentinel"></div>
    <button class="btn btn-ghost more" type="button" hidden>Load more</button>
  </div>`;
  initRails(root);

  const form = $('.filter-bar', root);
  const input = $('input[name="search"]', form);
  const sort = $('.select[data-name="sort"]', form);
  const tag = $('.select[data-name="tag"]', form);
  const grid = $('#manga-grid', root);
  const more = $('.more', root);
  const chips = $('.active-filters', root);
  let page = 1;
  let hasNext = false;
  let loading = false;
  let request = 0;
  let total = '';

  const state = () => ({ search: input.value.trim(), tag: tag.dataset.value || '', sort: sort.dataset.value || '' });
  const parameters = () => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(state())) if (value) params.set(key, value);
    return params;
  };
  const paintStatus = () => {
    const current = state();
    chips.innerHTML = `<span class="total">${esc(total)}</span>`
      + (current.search ? `<button class="chip-x" type="button" data-clear="search">“${esc(current.search)}”${icon('x')}</button>` : '')
      + current.tag.split(',').filter(Boolean).map(t => `<button class="chip-x" type="button" data-clear="tag" data-tag="${esc(t)}">${esc(t)}${icon('x')}</button>`).join('')
      + (current.search || current.tag ? '<button class="clear" type="button" data-clear="all">Clear all</button>' : '');
  };

  async function load(reset = false) {
    if (reset) { page = 1; grid.innerHTML = skCards(12); }
    loading = true;
    more.hidden = true;
    const id = ++request;
    const params = parameters();
    params.set('page', page);
    try {
      const data = await api('/manga?' + params);
      if (id !== request || !alive()) return;
      if (page === 1) grid.innerHTML = '';
      grid.insertAdjacentHTML('beforeend', data.media.map(item => mangaCard(item)).join(''));
      if (page === 1 && !data.media.length) {
        grid.innerHTML = `<div class="empty-state"><div class="bubble">${icon('search')}</div><h2>No manga match</h2><p>${state().tag ? 'Try removing a tag.' : 'Try another title or a shorter search.'}</p></div>`;
      }
      total = data.pageInfo.total ? `${data.pageInfo.total.toLocaleString()} titles` : '';
      hasNext = data.pageInfo.hasNextPage;
      more.hidden = !hasNext;
      page = data.pageInfo.next || page + 1;
      paintStatus();
    } catch (error) {
      if (id !== request || !alive()) return;
      if (page === 1) errorBox(grid, error, () => load(true));
      else { more.hidden = false; more.textContent = 'Loading failed. Try again'; }
    } finally {
      if (id === request) loading = false;
    }
  }

  const apply = () => {
    const params = parameters();
    history.replaceState(history.state, '', '/manga' + (String(params) ? `?${params}` : ''));
    dispatchEvent(new Event('koma:url'));
    const heading = headingFor(state().search);
    $('h1', root).textContent = heading;
    $('.manga-continue', root)?.toggleAttribute('hidden', Boolean(state().search || state().tag));
    setTitle(heading);
    load(true);
  };
  initSelect(sort, apply);
  initSelect(tag, apply);
  let typing;
  input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(apply, 400); });
  form.addEventListener('submit', event => { event.preventDefault(); clearTimeout(typing); apply(); });
  chips.addEventListener('click', event => {
    const button = event.target.closest('[data-clear]');
    if (!button) return;
    const what = button.dataset.clear;
    if (what !== 'tag') input.value = '';
    if (what === 'all') tag.setValue('');
    if (what === 'tag') tag.setValue(tag.dataset.value.split(',').filter(t => t !== button.dataset.tag).join(','));
    apply();
  });
  more.addEventListener('click', () => { more.textContent = 'Load more'; load(); });

  const observer = new IntersectionObserver(([entry]) => {
    if (!root.isConnected) return observer.disconnect();
    if (entry.isIntersecting && hasNext && !loading) load();
  }, { rootMargin: '900px 0px' });
  observer.observe($('.sentinel', root));

  paintStatus();
  await load(true);
}
