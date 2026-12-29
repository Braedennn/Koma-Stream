import { $, esc, icon, setTitle } from '../ui.js';
import { readProgress, watchedSet } from '../store.js';

const size = bytes => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);

function episode(show, e) {
  const slot = readProgress()[show.id];
  const at = slot?.ep === e.ep && slot.t > 20 ? Math.floor(slot.t) : 0;
  const state = watchedSet(show.id).has(e.ep) ? 'Watched' : at ? `${Math.max(1, Math.round(at / 60))} min in` : '';
  const q = new URLSearchParams({ ep: e.ep, type: e.type, ...(e.type === 'dub' ? { dubLang: e.dubLang } : {}), ...(at ? { t: at } : {}) });
  const text = `<b>Episode ${e.ep}</b><small>${esc([e.audio, size(e.size), state].filter(Boolean).join(' · '))}${e.playable ? '' : ' · Open it in another video player'}</small>`;
  return `<li>${e.playable ? `<a href="/watch/${show.id}?${q}">${icon('play')}<span>${text}</span></a>` : `<div>${icon('film')}<span>${text}</span></div>`}
    <button class="btn btn-ghost btn-sm" type="button" data-dl-remove="${esc(e.key)}" aria-label="Delete episode ${e.ep}">${icon('x')}<span class="lbl">Delete</span></button></li>`;
}

export async function downloads(root, { alive }) {
  setTitle('Downloads');
  const draw = async () => {
    const { shows } = await fetch('/api/downloads').then(r => r.json()).catch(() => ({ shows: [] }));
    if (!alive()) return;
    const all = shows.flatMap(s => s.episodes);
    root.innerHTML = `<div class="page">
      <div class="page-head"><div><h1>Downloads</h1><p>${all.length ? `${all.length} episode${all.length === 1 ? '' : 's'}, ${size(all.reduce((sum, e) => sum + e.size, 0))}. They play without internet.` : 'Episodes you save play here without internet.'}</p></div></div>
      ${shows.map(s => `<section class="dl-show"><img src="${s.cover}" alt="" loading="lazy">
        <div><h2><a href="/anime/${s.id}">${esc(s.title)}</a></h2><ul>${s.episodes.map(e => episode(s, e)).join('')}</ul></div></section>`).join('')
        || `<div class="empty-state"><div class="bubble">${icon('download')}</div><h2>Nothing saved yet</h2><p>Open an episode and press Download to keep it on this device.</p></div>`}
    </div>`;
  };
  root.addEventListener('click', async e => {
    const button = e.target.closest('[data-dl-remove]');
    if (!button || !alive()) return;
    const label = $('.lbl', button);
    // Deleting cannot be undone, so the first press only asks.
    if (!button.dataset.sure) {
      button.dataset.sure = '1';
      label.textContent = 'Delete file?';
      setTimeout(() => { delete button.dataset.sure; label.textContent = 'Delete'; }, 4000);
      return;
    }
    button.disabled = true;
    const r = await fetch('/api/downloads/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: button.dataset.dlRemove }) }).catch(() => null);
    if (r?.ok) return draw();
    label.textContent = (await r?.json().catch(() => null))?.error || 'Could not delete it';
  });
  await draw();
}
