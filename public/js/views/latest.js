import { api } from '../api.js';
import { $, card, icon, latestNote, setTitle, skCards } from '../ui.js';

export async function latest(root, { alive }) {
  setTitle('Latest releases');
  root.innerHTML = `<div class="page">
    <div class="page-head"><div><h1>Latest releases</h1><p>New episodes from the past week, newest first.</p></div></div>
    <div class="grid" id="grid">${skCards(12)}</div>
  </div>`;
  const { media } = await api('/latest');
  if (!alive()) return;
  if (media.length) $('#grid', root).innerHTML = media.map(a => card(a, { note: latestNote(a), ep: a.latest.episode })).join('');
  else $('#grid', root).outerHTML = `<div class="empty-state"><div class="bubble">${icon('clock')}</div><h2>Nothing new this week</h2><p>New episodes show up here as soon as they air.</p></div>`;
}
