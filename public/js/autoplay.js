// What autoplay does when an episode ends. No page or player in here, so the
// rules can be tested on their own. The Windows app keeps the same rules in
// rust/src/views/watch.rs.

/** The episode after `ep` that may play: aired, and not one the viewer skips. */
export function nextPlayable(list, ep, skip = () => false) {
  const next = list.slice(list.indexOf(ep) + 1).find(e => !skip(e.n));
  return next && !next.later ? next : null;
}

/** The episodes that play by themselves after `ep`, in order. */
export function upNext(list, ep, skip, sleepAt = 0) {
  const all = [];
  for (let next = nextPlayable(list, ep, skip); next && !sleepStops(sleepAt, next) && all.length < 50; next = nextPlayable(list, next, skip)) all.push(next);
  return all;
}

/** Does the sleep timer (0 = off) stop playback before `next`? Another season always counts as after it. */
export const sleepStops = (sleepAt, next) => Boolean(sleepAt && (!next || next.media || next.n > sleepAt));
