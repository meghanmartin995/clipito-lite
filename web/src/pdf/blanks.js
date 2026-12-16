/* Blanks of a page that are no «label ____» line: empty table cells next to their label cell, «Label:» with empty room after it
   inside a bordered box, and a bold title ending in «:» with empty space under it. The table and the box come from the lines and
   rectangles the page draws (pdf.js getOperatorList). The rules are pure; readBlanks is the pdf.js part. */

const TOL = 2; // points two drawn lines may miss each other by and still meet
const MIN_CELL = 6; // smallest side of a cell, in points
const THIN = 2.5; // a filled rectangle this thin or thinner is a line
const MIN_BOX_ROOM = 30; // room after a «Label:» in a box to write in
const BLOCK_ROOM = 2; // free lines under a title (in its font sizes) to call it a block
const PAD_X = 3;
const PAD_Y = 1.5;
const FILLER = /^[\s_.…-]*$/;
const BOLD = /bold|black|heavy|semibold|demi/i;

const r2 = v => Math.round(v * 100) / 100;
const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

/* Draw operations of a pdf.js path buffer (pdf.js DrawOPS). */
const MOVE = 0;
const LINE = 1;
const CURVE = 2;
const QUAD = 3;
const CLOSE = 4;

/* Axis-aligned segments of a path buffer in page space (ctm applied), and whether the path is one rectangle. */
function segmentsOf(buffer, ctm) {
  const segs = [];
  let start = null;
  let at = null;
  let i = 0;
  let curved = false;
  while (i < buffer.length) {
    const op = buffer[i];
    if (op === MOVE) { at = apply(ctm, buffer[i + 1], buffer[i + 2]); start = at; i += 3; }
    else if (op === LINE) { const p = apply(ctm, buffer[i + 1], buffer[i + 2]); if (at) segs.push([at, p]); at = p; i += 3; }
    else if (op === CURVE) { at = apply(ctm, buffer[i + 5], buffer[i + 6]); curved = true; i += 7; }
    else if (op === QUAD) { at = apply(ctm, buffer[i + 3], buffer[i + 4]); curved = true; i += 5; }
    else if (op === CLOSE) { if (at && start && (at[0] !== start[0] || at[1] !== start[1])) segs.push([at, start]); at = start; i += 1; }
    else break;
  }
  return { segs: segs.filter(([a, b]) => Math.abs(a[0] - b[0]) < 0.5 || Math.abs(a[1] - b[1]) < 0.5), curved };
}

const isWhite = color => typeof color === 'string' && /^#f[a-f0-9]f[a-f0-9]f[a-f0-9]$/i.test(color);

/* The lines a page draws: { h: [{ y, x0, x1 }], v: [{ x, y0, y1 }] } in page space, merged where they touch.
   Stroked paths give their straight sides; a filled rectangle gives a line when it is thin, else its four sides (a shaded cell),
   unless it is white or covers most of the page. */
export function rulesOf({ fnArray, argsArray }, OPS, view = [0, 0, 612, 792]) {
  const [ox, oy, X1, Y1] = view;
  const pageArea = (X1 - ox) * (Y1 - oy);
  const STROKES = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const FILLS = new Set([OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const h = [];
  const v = [];
  const stack = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  let fill = '#000000';
  const addSeg = ([a, b]) => {
    if (Math.abs(a[1] - b[1]) < 0.5) h.push({ y: (a[1] + b[1]) / 2 - oy, x0: Math.min(a[0], b[0]) - ox, x1: Math.max(a[0], b[0]) - ox });
    else v.push({ x: (a[0] + b[0]) / 2 - ox, y0: Math.min(a[1], b[1]) - oy, y1: Math.max(a[1], b[1]) - oy });
  };
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = argsArray[i];
    if (fn === OPS.save) stack.push({ ctm, fill });
    else if (fn === OPS.restore) ({ ctm, fill } = stack.pop() ?? { ctm, fill });
    else if (fn === OPS.transform) ctm = mul(ctm, args);
    else if (fn === OPS.setFillRGBColor) fill = args[0];
    else if (fn === OPS.setFillGray || fn === OPS.setFillColor || fn === OPS.setFillColorN || fn === OPS.setFillCMYKColor) fill = '#000000';
    else if (fn === OPS.constructPath) {
      const [paint, data] = args;
      const buffer = data?.[0];
      if (!buffer || (!STROKES.has(paint) && !FILLS.has(paint))) continue;
      const { segs, curved } = segmentsOf(buffer, ctm);
      if (curved || !segs.length) continue;
      if (STROKES.has(paint)) segs.forEach(addSeg);
      if (!FILLS.has(paint) || STROKES.has(paint) || isWhite(fill)) continue;
      const xs = segs.flatMap(([a, b]) => [a[0], b[0]]);
      const ys = segs.flatMap(([a, b]) => [a[1], b[1]]);
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      if ((x1 - x0) * (y1 - y0) > 0.6 * pageArea) continue;
      if (y1 - y0 <= THIN && x1 - x0 > THIN) addSeg([[x0, (y0 + y1) / 2], [x1, (y0 + y1) / 2]]);
      else if (x1 - x0 <= THIN && y1 - y0 > THIN) addSeg([[(x0 + x1) / 2, y0], [(x0 + x1) / 2, y1]]);
      else if (x1 - x0 > THIN && y1 - y0 > THIN) segs.forEach(addSeg);
    }
  }
  return { h: merge(h, 'y', 'x0', 'x1'), v: merge(v, 'x', 'y0', 'y1') };
}

/* Lines on the same level (within TOL) that touch or overlap become one. */
function merge(list, at, lo, hi) {
  const sorted = [...list].sort((a, b) => a[at] - b[at] || a[lo] - b[lo]);
  const out = [];
  for (const l of sorted) {
    const same = out.filter(o => Math.abs(o[at] - l[at]) <= TOL && l[lo] <= o[hi] + TOL && l[hi] >= o[lo] - TOL);
    if (!same.length) { out.push({ ...l }); continue; }
    const into = same[0];
    into[lo] = Math.min(into[lo], l[lo], ...same.map(o => o[lo]));
    into[hi] = Math.max(into[hi], l[hi], ...same.map(o => o[hi]));
    for (const o of same.slice(1)) out.splice(out.indexOf(o), 1);
  }
  return out;
}

const coversH = (h, y, a, b) => h.some(l => Math.abs(l.y - y) <= TOL && l.x0 <= a + TOL && l.x1 >= b - TOL);
const coversV = (v, x, a, b) => v.some(l => Math.abs(l.x - x) <= TOL && l.y0 <= a + TOL && l.y1 >= b - TOL);

/* The cells the lines close: [{ x0, y0, x1, y1 }] in points, the smallest rectangle from each bottom-left corner. */
export function cellsOf({ h, v }) {
  const cells = [];
  const xs = [...new Set(v.map(l => r2(l.x)))].sort((a, b) => a - b);
  const ys = [...new Set(h.map(l => r2(l.y)))].sort((a, b) => a - b);
  for (const y0 of ys) {
    for (const x0 of xs) {
      if (!coversV(v, x0, y0, y0 + MIN_CELL) || !h.some(l => Math.abs(l.y - y0) <= TOL && l.x0 <= x0 + TOL && l.x1 >= x0 + MIN_CELL)) continue;
      let found = null;
      for (const x1 of xs) {
        if (x1 < x0 + MIN_CELL || !coversH(h, y0, x0, x1)) continue;
        if (!coversV(v, x1, y0, y0 + MIN_CELL)) continue;
        const y1 = ys.find(y => y >= y0 + MIN_CELL && coversH(h, y, x0, x1) && coversV(v, x0, y0, y) && coversV(v, x1, y0, y));
        if (y1 !== undefined) { found = { x0, y0, x1, y1 }; break; }
        if (!coversV(v, x1, y0, y0 + MIN_CELL)) continue;
      }
      if (found && !cells.some(c => Math.abs(c.x0 - found.x0) < TOL && Math.abs(c.y0 - found.y0) < TOL && Math.abs(c.x1 - found.x1) < TOL && Math.abs(c.y1 - found.y1) < TOL)) {
        cells.push(found);
      }
    }
  }
  // a cell that holds another one is a frame around a table, not a cell
  return cells.filter(c => !cells.some(o => o !== c && o.x0 >= c.x0 - 0.5 && o.x1 <= c.x1 + 0.5 && o.y0 >= c.y0 - 0.5 && o.y1 <= c.y1 + 0.5));
}

/* Text items in lines and segments: items on one baseline that nearly touch are one segment.
   items: [{ str, x, y, w, size, bold }] with y on the baseline. */
function segmentsOfText(items) {
  const live = items.filter(it => it.str.trim() && it.w > 0).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of live) {
    const line = lines.find(l => Math.abs(l.y - it.y) <= 0.5 * Math.max(l.size, it.size));
    if (line) { line.items.push(it); line.size = Math.max(line.size, it.size); }
    else lines.push({ y: it.y, size: it.size, items: [it] });
  }
  return lines.map(line => {
    const segs = [];
    for (const it of line.items.sort((a, b) => a.x - b.x)) {
      const last = segs.at(-1);
      if (last && it.x - last.x1 < 1.2 * it.size) {
        const space = last.str.endsWith(' ') || it.str.startsWith(' ') || it.x - last.x1 < 0.1 * it.size ? '' : ' ';
        last.str += space + it.str;
        last.x1 = Math.max(last.x1, it.x + it.w);
        last.size = Math.max(last.size, it.size);
        last.boldW += it.bold ? it.w : 0;
        last.allW += it.w;
      } else {
        segs.push({ str: it.str, x0: it.x, x1: it.x + it.w, y: line.y, size: it.size, boldW: it.bold ? it.w : 0, allW: it.w });
      }
    }
    return segs.map(s => ({ ...s, str: s.str.replace(/\s+/g, ' ').trim(), bold: s.boldW >= 0.8 * s.allW }));
  }).filter(segs => segs.length);
}

const inside = (seg, c) => {
  const cx = (seg.x0 + seg.x1) / 2;
  const cy = seg.y + 0.3 * seg.size;
  return cx > c.x0 && cx < c.x1 && cy > c.y0 && cy < c.y1;
};
const textOf = segs => segs.map(s => s.str).join(' ').replace(/\s+/g, ' ').trim();
const overlap = (a0, a1, b0, b1) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
const labelText = text => text.replace(/\s*:\s*$/, '').trim();

/* A blank in a rect, padded inside it. */
function blank(kind, label, rect, size) {
  const padY = rect.y1 - rect.y0 > 4 * PAD_Y + 6 ? PAD_Y : 0.5;
  const x = rect.x0 + PAD_X;
  const y = rect.y0 + padY;
  const w = rect.x1 - rect.x0 - 2 * PAD_X;
  const h = rect.y1 - rect.y0 - 2 * padY;
  const s = Math.min(size, 11, Math.max(4, h / 1.4));
  return { kind, label, x: r2(x), y: r2(y), w: r2(w), h: r2(h), size: r2(s), multiline: h >= 2.4 * s };
}

/* The blanks of a page and its cells: { blanks, cells }. cells: [{ x, y, w, h }], every cell the drawn lines close.
   blanks: [{ kind: 'cell' | 'box' | 'block', label, x, y, w, h, size, multiline }] in points from the corner of the
   visible box, y from the bottom; x, y, w, h is the room to write in, already inside the borders and padding.
   - cell: an empty cell (or one with only underscores or dots) with a label cell on its left or, without one, above it.
   - box: «Label:» inside a drawn box or cell with room after it, to the next text on its line or the box's edge.
   - block: a bold line ending in «:» outside any box, with at least two free lines under it, down to the next text or drawn line.
   label: the label as printed, without its final «:». heading: the nearest bold line above the blank, alone on its line ('' if none). */
export function findBlanks({ items = [], rules = { h: [], v: [] }, size = { w: 612, h: 792 } }) {
  const lines = segmentsOfText(items);
  const segs = lines.flat();
  const cells = cellsOf(rules).map(c => ({ ...c, segs: segs.filter(s => inside(s, c)) }));
  const out = [];
  const isEmpty = c => c.segs.every(s => FILLER.test(s.str));

  const labelCells = new Set();
  for (const c of cells) {
    if (!isEmpty(c)) continue;
    const height = c.y1 - c.y0;
    const width = c.x1 - c.x0;
    const left = cells.filter(o => !isEmpty(o) && Math.abs(o.x1 - c.x0) <= TOL && overlap(o.y0, o.y1, c.y0, c.y1) >= 0.5 * height)
      .sort((a, b) => overlap(b.y0, b.y1, c.y0, c.y1) - overlap(a.y0, a.y1, c.y0, c.y1))[0];
    const above = left ? null : cells.filter(o => !isEmpty(o) && Math.abs(o.y0 - c.y1) <= TOL && overlap(o.x0, o.x1, c.x0, c.x1) >= 0.5 * width)[0];
    const label = left ?? above;
    if (!label) continue;
    labelCells.add(label);
    const own = label.segs.filter(s => !FILLER.test(s.str));
    out.push(blank('cell', labelText(textOf(own)), c, own[0]?.size ?? 10));
  }

  for (const c of cells) {
    if (isEmpty(c) || labelCells.has(c)) continue;
    for (const line of lines) {
      const row = line.filter(s => c.segs.includes(s));
      row.forEach((s, i) => {
        if (!/:$/.test(s.str)) return;
        const next = row[i + 1];
        const x0 = s.x1 + 2;
        const x1 = next ? next.x0 - 4 : c.x1;
        if (x1 - x0 < MIN_BOX_ROOM) return;
        const rect = { x0, x1, y0: Math.max(c.y0, s.y - 0.45 * s.size), y1: Math.min(c.y1, s.y + 1.05 * s.size) };
        out.push(blank('box', labelText(s.str), rect, s.size));
      });
    }
  }

  const free = lines.filter(segsOfLine => !segsOfLine.some(s => cells.some(c => inside(s, c))));
  const right = Math.max(...segs.map(s => s.x1), 0);
  for (const line of free) {
    if (line.length !== 1) continue;
    const t = line[0];
    if (!t.bold || !/:$/.test(t.str)) continue;
    const x0 = t.x0;
    const x1 = Math.max(right, t.x1);
    const top = t.y - 0.35 * t.size;
    const textBelow = segs.filter(s => s.y < t.y - 0.5 * t.size && overlap(s.x0, s.x1, x0, x1) > 0).map(s => s.y + 0.85 * s.size);
    const rulesBelow = rules.h.filter(l => l.y < top && overlap(l.x0, l.x1, x0, x1) > 0).map(l => l.y);
    const cellsBelow = cells.filter(c => c.y1 < top && overlap(c.x0, c.x1, x0, x1) > 0).map(c => c.y1);
    const bottom = Math.max(36, ...textBelow, ...rulesBelow, ...cellsBelow);
    if (top - bottom < BLOCK_ROOM * t.size) continue;
    out.push(blank('block', labelText(t.str), { x0: x0 - PAD_X, x1: Math.min(size.w, x1 + PAD_X), y0: bottom + 0.2 * t.size, y1: top }, t.size));
  }
  // the heading of each blank: the nearest bold line above it, alone on its line, outside any box and not ending in «:»
  const headings = free.filter(l => l.length === 1 && l[0].bold && !/:$/.test(l[0].str)).map(l => l[0]);
  for (const b of out) {
    const top = b.y + b.h;
    const h = headings.filter(s => s.y > top + 0.2 * s.size).sort((p, q) => p.y - q.y)[0];
    b.heading = h ? h.str : '';
  }
  return { blanks: out.sort((a, b) => b.y + b.h - (a.y + a.h) || a.x - b.x), cells: cells.map(({ x0, y0, x1, y1 }) => ({ x: r2(x0), y: r2(y0), w: r2(x1 - x0), h: r2(y1 - y0) })) };
}

/* The blanks and cells of page n (0-based) of a pdf.js document (see findBlanks), in points from the corner of its visible box. Bold comes from the font's name,
   which pdf.js keeps when the document is opened with fontExtraProperties. */
export async function readBlanks(pdf, n, OPS) {
  const page = await pdf.getPage(n + 1);
  const view = page.view;
  const [ox, oy] = view;
  const ops = await page.getOperatorList();
  const { items } = await page.getTextContent();
  const boldOf = new Map();
  const isBold = name => {
    if (!boldOf.has(name)) {
      let font = null;
      try { font = page.commonObjs.get(name); } catch { /* not loaded: not bold */ }
      boldOf.set(name, BOLD.test(font?.name ?? '') || font?.bold === true || font?.black === true);
    }
    return boldOf.get(name);
  };
  const text = items.filter(it => typeof it.str === 'string').map(it => ({
    str: it.str, x: it.transform[4] - ox, y: it.transform[5] - oy, w: it.width,
    size: Math.hypot(it.transform[2], it.transform[3]) || it.height, bold: isBold(it.fontName),
  }));
  return findBlanks({ items: text, rules: rulesOf(ops, OPS, view), size: { w: view[2] - ox, h: view[3] - oy } });
}
