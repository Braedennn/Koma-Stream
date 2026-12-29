// Notices when a show on the viewer's list gets a new dubbed episode.
// The Windows app runs this file too, so it imports nothing.
const RECHECK_MS = 6 * 3600e3;

/** Looks at one show: the one left alone longest. A whole list at once would only annoy the source. */
export async function checkDubs(ids, key, tell) {
  let seen = {};
  try { seen = JSON.parse(localStorage.getItem(key)) || {}; } catch { /* start over */ }
  const last = id => seen[id]?.at || 0;
  const id = ids.filter(x => Date.now() - last(x) > RECHECK_MS).sort((a, b) => last(a) - last(b))[0];
  if (!id) return;
  const list = await fetch(`/api/stream/episodes?anilistId=${id}&source=anikoto`).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  const known = (list.episodes || []).filter(e => typeof e.dub === 'boolean');
  const before = seen[id]?.n;
  // A source that did not answer says nothing about the dub: the old number stays.
  const newest = known.length ? Math.max(0, ...known.filter(e => e.dub).map(e => Number(e.num))) : before;
  seen[id] = { at: Date.now(), n: newest };
  try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(ids.filter(x => seen[x]).map(x => [x, seen[x]])))); } catch { return; }
  if (before === undefined || !(newest > before)) return; // the first look only learns where the dub is
  const { media } = await fetch(`/api/media?ids=${id}`).then(r => r.json()).catch(() => ({}));
  const title = media?.[0]?.title;
  tell({ id, episode: newest, title: title?.english || title?.romaji || 'A show on your list' });
}
