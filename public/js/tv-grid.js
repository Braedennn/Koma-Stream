// The arithmetic of the remote's up and down, kept apart from the page so it
// can be tested without one. A box is { l, r, cx, w }.

const overlap = (a, b) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l));

/** The column a box stands in. Something that fills the screen is in every
    column at once; its left edge is where the eye reads it from. */
export const columnOf = (b, width) => (b.w > width / 2 ? { l: b.l, r: b.l + 80, cx: b.l + 40, w: 80 } : b);

export const inColumn = (b, col) => overlap(b, col) > 0;

/** Which of a row's boxes a vertical press lands on: the one that shares most
    of the column, and the nearest one when the row has nothing there. */
export function pickInColumn(boxes, col) {
  let best = -1;
  for (let i = 0; i < boxes.length; i++) {
    if (best < 0) { best = i; continue; }
    // Half a pixel of rounding must not decide between two equal boxes.
    const more = overlap(boxes[i], col) - overlap(boxes[best], col);
    const nearer = Math.abs(boxes[best].cx - col.cx) - Math.abs(boxes[i].cx - col.cx);
    if (more > 1 || (more > -1 && nearer > 1)) best = i;
  }
  return best;
}
