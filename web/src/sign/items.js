/* Added elements: text format, copies and pasted text. Pure: imports nothing.
   An element is { t, x, y, s?, text?, align?, bold?, color? } with x and y in % of the page and s the size scale of the prototype. */

export const ALIGNS = ['left', 'center', 'right'];
export const COLORS = ['black', 'blue'];
export const DEFAULT_TEXT = { align: 'left', bold: false, color: 'blue' };
export const SIZE_STEP = 1.15;
export const SIZE_MIN = 0.5;
export const SIZE_MAX = 2.5;
const SHIFT = 3;

const clampSize = s => Math.max(SIZE_MIN, Math.min(SIZE_MAX, Math.round(s * 1000) / 1000));

/* The text as it is shown and drawn: the stored values over the defaults. */
export function textFormat(item) {
  return { align: ALIGNS.includes(item.align) ? item.align : DEFAULT_TEXT.align, bold: !!item.bold, color: COLORS.includes(item.color) ? item.color : DEFAULT_TEXT.color, s: item.s || 1 };
}

/* A text with one change applied: { align }, { bigger }, { smaller }, { bold } or { color }. Anything else is no change. */
export function formatText(item, change = {}) {
  const f = textFormat(item);
  const next = { ...item };
  if (ALIGNS.includes(change.align)) next.align = change.align;
  if (change.bigger) next.s = clampSize(f.s * SIZE_STEP);
  if (change.smaller) next.s = clampSize(f.s / SIZE_STEP);
  if (typeof change.bold === 'boolean') next.bold = change.bold;
  if (COLORS.includes(change.color)) next.color = change.color;
  return next;
}

/* A copy of an element: a little to the side on the same page, in the same place on another. It has no k, so the page gives it a new one. */
export function copyOf(item, { samePage }) {
  const { k, mine, ...rest } = JSON.parse(JSON.stringify(item));
  return samePage ? { ...rest, x: Math.min(96, item.x + SHIFT), y: Math.min(97, item.y + SHIFT) } : rest;
}

/* New text from what was pasted: line breaks kept, nothing when there is nothing to paste. */
export function textItem(pasted, at = { x: 50, y: 62 }) {
  const text = String(pasted ?? '').replace(/\r\n?/g, '\n').replace(/^\n+|\s+$/g, '');
  if (!text.trim()) return null;
  return { t: 'text', text, x: at.x, y: at.y };
}
