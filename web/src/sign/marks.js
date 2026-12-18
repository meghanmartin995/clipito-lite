/* Marks drawn on the page with the + menu: Dibujar (ink), Resaltar (hl), Tapar (white) and Tachar (redact). Pure: imports nothing.
   As in Clipito for Mac: the pen draws a free line, the other three are a box dragged over the page.
   A mark is an element like the others ({ t, x, y, s?, k }) with x and y its centre in % of the page, plus
   w and h, its size at scale 1 in % of the page's width and height, and for ink pts, the line as [u, v] pairs from 0 to 1 inside that box. */

export const MARK_KINDS = ['ink', 'hl', 'white', 'redact'];
export const isMark = t => MARK_KINDS.includes(t);

/* What the marks draw with: the pen of Clipito (1.8 pt on a page 612 pt wide), its translucent yellow, white and black. */
export const INK_COLOR = '#1d2138';
/* the pen colours: navy (the pen of Clipito, the default), blue, red, green, purple */
export const INK_COLORS = [INK_COLOR, '#1f5fd6', '#d33a2c', '#1f8a4c', '#6c4ad6'];
export const inkColor = c => (INK_COLORS.includes(c) ? c : INK_COLOR);
export const INK_WIDTH = 0.003; // fraction of the page width
export const HL_COLOR = '#ffe000';
/* the highlighter colours of Clipito for the Mac: yellow, green, blue, pink, orange */
export const HL_COLORS = ['#ffe000', '#7ee07a', '#7cc4ff', '#ff8fc7', '#ffad4d'];
export const hlRgba = c => { const n = parseInt((HL_COLORS.includes(c) ? c : HL_COLOR).slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${HL_OPACITY})`; };
export const HL_OPACITY = 0.55;
const MIN_HL = 2; // a highlighter stroke at least this tall, in % of the page width (12 pt on a 612 pt page)
const MIN_BOX = 0.4; // smaller than this (in % of the page) is a click, not a box
const round = n => Math.round(n * 100) / 100;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* The box between two points of a drag (in % of the page), kept on the page. ratio is the page's height over its width,
   so a highlighter stroke has its height in the same units as a 12 pt marker. null when the drag is too small to be a box. */
export function boxFromDrag(a, b, kind, ratio = 1.294) {
  const x0 = clamp(Math.min(a.x, b.x), 0, 100), x1 = clamp(Math.max(a.x, b.x), 0, 100);
  let y0 = clamp(Math.min(a.y, b.y), 0, 100), y1 = clamp(Math.max(a.y, b.y), 0, 100);
  if (x1 - x0 < MIN_BOX) return null;
  // a flat drag along a line of text covers that line: as tall as a marker stroke (Resaltar, Tapar and Tachar alike)
  const min = MIN_HL / ratio;
  if (y1 - y0 < min) { const c = (y0 + y1) / 2; y0 = clamp(c - min / 2, 0, 100 - min); y1 = y0 + min; }
  return { t: kind, x: round((x0 + x1) / 2), y: round((y0 + y1) / 2), w: round(x1 - x0), h: round(y1 - y0) };
}

/* A pen line from its points (in % of the page): the box around it, padded by the pen's width, and the points inside it.
   ratio as boxFromDrag. null when it is a click (fewer than two points apart). */
export function inkFromPoints(points, ratio = 1.294) {
  const p = points.filter(q => Number.isFinite(q?.x) && Number.isFinite(q?.y));
  if (p.length < 2) return null;
  const xs = p.map(q => q.x), ys = p.map(q => q.y);
  const padX = INK_WIDTH * 100, padY = padX / ratio;
  const x0 = Math.min(...xs) - padX, x1 = Math.max(...xs) + padX, y0 = Math.min(...ys) - padY, y1 = Math.max(...ys) + padY;
  if (Math.max(...xs) - Math.min(...xs) < 0.2 && Math.max(...ys) - Math.min(...ys) < 0.2) return null;
  const w = x1 - x0, h = y1 - y0;
  const pts = p.map(q => [Math.round(((q.x - x0) / w) * 1000) / 1000, Math.round(((q.y - y0) / h) * 1000) / 1000]);
  return { t: 'ink', x: round((x0 + x1) / 2), y: round((y0 + y1) / 2), w: round(w), h: round(h), pts };
}

/* The pen line as an SVG path in a box of width W and height H: smoothed through the midpoints, as Clipito draws it. */
export function inkPath(pts, W = 100, H = 100) {
  if (!pts?.length) return '';
  const P = pts.map(([u, v]) => [round(u * W), round(v * H)]);
  let d = `M${P[0][0]} ${P[0][1]}`;
  if (P.length === 2) return `${d}L${P[1][0]} ${P[1][1]}`;
  for (let i = 1; i < P.length; i++) {
    const [px, py] = P[i - 1], [x, y] = P[i];
    if (i === P.length - 1) d += `Q${px} ${py} ${x} ${y}`;
    else d += `Q${px} ${py} ${round((px + x) / 2)} ${round((py + y) / 2)}`;
  }
  return d;
}

/* The inside of the element on screen (styles in sign.css): the line for ink, nothing for a box, whose colour is its own. */
export function markHTML(item) {
  if (item.t !== 'ink') return '';
  return `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="${inkPath(item.pts)}"/></svg>`;
}

/* The style of the element on screen: its size in % of the page. */
export const markStyle = item => `;width:${item.w}%;height:${item.h}%${item.t === 'hl' && item.c ? `;--hlc:${hlRgba(item.c)}` : ''}${item.t === 'ink' ? `;--inkc:${inkColor(item.c)}` : ''}`;

/* What the PDF download draws, as toDrawable in items.js: x, y the centre and w the width in fractions of the page width,
   h the height in fractions of its height; everything times the element's scale s. */
export function markDrawable(item) {
  const s = item.s || 1;
  if (!(item.w > 0) || !(item.h > 0)) return null;
  const box = { x: item.x / 100, y: item.y / 100, w: (item.w / 100) * s, h: (item.h / 100) * s };
  switch (item.t) {
    case 'ink': return item.pts?.length > 1 ? { ...box, kind: 'ink', pts: item.pts, width: INK_WIDTH * s, color: inkColor(item.c) } : null;
    case 'hl': return { ...box, kind: 'box', color: HL_COLORS.includes(item.c) ? item.c : HL_COLOR, opacity: HL_OPACITY, multiply: true };
    case 'white': return { ...box, kind: 'box', color: '#ffffff' };
    case 'redact': return { ...box, kind: 'box', color: '#000000', redact: true };
    default: return null;
  }
}

/* True when a page's items (as toDrawable gives them) have a redaction: that page is downloaded as an image. */
export const hasRedaction = items => Boolean(items?.some(d => d?.redact));
