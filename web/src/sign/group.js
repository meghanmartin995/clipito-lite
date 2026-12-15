/* Several added elements chosen together: the box dragged over the page, moving them as one and removing them in one step.
   An element is named by its key "page:index" (page and index in that page's adds, both 0-based). */

export const keyOf = (page, index) => `${page}:${index}`;

export function parseKey(key) {
  const [page, index] = String(key).split(':').map(Number);
  return { page, index };
}

/* The box between two points on screen: { left, top, right, bottom }, whatever the direction of the drag. */
export function boxFrom(x0, y0, x1, y1) {
  return { left: Math.min(x0, x1), top: Math.min(y0, y1), right: Math.max(x0, x1), bottom: Math.max(y0, y1) };
}

/* True when the two boxes share at least one point: an element the dragged box only touches is chosen too. */
export function touches(a, b) {
  return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
}

/* The keys with key added, or without it when it was there (Shift + click). */
export function toggleKey(keys, key) {
  return keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key];
}

/* The positions (in % of the page) after moving every element by dx, dy. The move is cut for all of them at once,
   so none leaves [lo, hi] and the group keeps its shape at the edge of the page. */
export function moveGroup(from, dx, dy, lo = 2, hi = 98) {
  if (!from.length) return [];
  const xs = from.map(p => p.x);
  const ys = from.map(p => p.y);
  const cut = (d, min, max) => Math.max(lo - min, Math.min(hi - max, d));
  const mx = cut(dx, Math.min(...xs), Math.max(...xs));
  const my = cut(dy, Math.min(...ys), Math.max(...ys));
  return from.map(p => ({ x: p.x + mx, y: p.y + my }));
}

/* Removes the elements named by keys from pages[k].adds and returns them. Keys that name nothing are left out. */
export function removeMany(pages, keys) {
  const named = [...new Set(keys)].map(parseKey).filter(({ page, index }) => pages[page]?.adds?.[index]);
  named.sort((a, b) => a.page - b.page || b.index - a.index);
  return named.map(({ page, index }) => pages[page].adds.splice(index, 1)[0]);
}
