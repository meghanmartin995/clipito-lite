/* Rules of Rellenar por mí: which spots of a page are the person's and which detail goes in each. No DOM and no network. */
export const DETAIL_KEYS = ['name', 'dni', 'address', 'email', 'phone', 'iban'];
export const MAX_DETAIL_LENGTH = 200;

/* Labels that name each detail (case, accents, dots and slashes do not count). */
export const LABELS = {
  name: ['Nombre', 'Nombre y apellidos', 'Apellidos y nombre', 'Nombre completo'],
  dni: ['DNI', 'NIE', 'DNI/NIE', 'NIF'],
  address: ['Domicilio', 'Dirección'],
  email: ['Correo', 'Correo electrónico', 'Email'],
  phone: ['Teléfono', 'Móvil'],
  iban: ['IBAN'],
};

/* Complements that say what a detail is for, not whose it is: «IBAN para la tasa». */
export const PURPOSE = ['para'];

/* Complements that name the person who fills in: «Nombre del solicitante». Any other complement names someone else. */
export const OTHERS_OK = ['solicitante', 'interesado/a', 'interesado', 'interesada', 'titular', 'declarante', 'firmante'];

export const MIN_FILL_SIZE = 7;
export const LINE_GAP = 1.2;

/* Lines of text no wider than width at size: by words, and a word wider than the width is cut by characters. */
function wrapLines(text, size, width, measure) {
  const lines = [];
  let line = '';
  const flush = () => { if (line) lines.push(line); line = ''; };
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && measure(`${line} ${word}`, size) <= width) { line = `${line} ${word}`; continue; }
    flush();
    let rest = word;
    while (measure(rest, size) > width && rest.length > 1) {
      let n = 1;
      while (n < rest.length && measure(rest.slice(0, n + 1), size) <= width) n++;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  flush();
  return lines;
}

/* { size, lines } for text in width: one line at the spot's size if it fits, else one line at the size that fits
   (to 0.1 down, not under MIN_FILL_SIZE), else lines of MIN_FILL_SIZE. */
export function fitLines(text, size, width, measure) {
  const wide = measure(text, size);
  if (!(wide > width)) return { size, lines: [text] };
  const fits = Math.floor((size * width / wide) * 10) / 10;
  if (fits >= MIN_FILL_SIZE) return { size: fits, lines: [text] };
  return { size: MIN_FILL_SIZE, lines: wrapLines(text, MIN_FILL_SIZE, width, measure) };
}

/* Font size at which text fits in one line: the spot's size if it fits, else the size that fits, not under MIN_FILL_SIZE. */
export const fitSize = (text, size, width, measure) => fitLines(text, size, width, measure).size;

/* A fill of a gap with the size and lines its value fits at; fields and spots without a value keep theirs. */
export function fitFill(fill, measure) {
  if (fill.kind !== 'gap' || isBlank(fill.value)) return fill;
  const full = fill.full ?? fill.size;
  return { ...fill, ...fitLines(fill.value, full, fill.w - 2, measure), full };
}

const OTHER = 'other';
const MIN_GAP = 50;
const MAX_GAP = 250;
const MARGIN = 36;
const ASCENT = 1;
const DESCENT = 0.2;
const FILLER = /^[\s_.…-]{2,}$/;
const LABEL_LINE = /^(.*?)\s*:?\s*([_.…-]{2,})?\s*$/;

export const normalize = text => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[\s/_.-]+/g, ' ').trim();
const isBlank = value => typeof value !== 'string' || !value.trim();
const isKey = value => DETAIL_KEYS.includes(value);

const LABEL_LIST = DETAIL_KEYS.flatMap(key => LABELS[key].map(label => [normalize(label), key])).sort((a, b) => b[0].length - a[0].length);
const OWN = new Set(OTHERS_OK.map(normalize));

/* A detail key, 'other' (a label with a complement that names someone else) or null. */
function classify(text) {
  const norm = normalize(text);
  const exact = LABEL_LIST.find(([label]) => label === norm);
  if (exact) return exact[1];
  for (const [label, key] of LABEL_LIST) {
    if (!norm.startsWith(`${label} `)) continue;
    const rest = norm.slice(label.length + 1).replace(/^(del|de la|de) /, '');
    return OWN.has(rest) || PURPOSE.some(word => rest === word || rest.startsWith(`${word} `)) ? key : OTHER;
  }
  return null;
}

export const validId = value => {
  const id = String(value).toUpperCase().replace(/[\s-]/g, '');
  const m = id.match(/^([XYZ]?)(\d{7,8})([A-Z])$/);
  if (!m) return false;
  const n = Number(({ X: '0', Y: '1', Z: '2' }[m[1]] || '') + m[2]);
  return 'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23] === m[3];
};

const MARKER = /\{\{[^{}]*\}\}/;

/* Value for set_detail: a trimmed text of 1 to 200 characters, or null. A {{…}} marker is a value the API masked,
   not the person's detail, so it is null too. */
export function cleanDetail(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && text.length <= MAX_DETAIL_LENGTH && !MARKER.test(text) ? text : null;
}

/* The schema calls the DNI/NIE «id». */
export const detailKey = schemaKey => (schemaKey === 'id' ? 'dni' : schemaKey);

/* Lines of text items, each merged into segments: items that touch are one text. */
function lineSegments(items) {
  const live = items.filter(it => it.str.trim() && it.w > 0).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of live) {
    const line = lines.find(l => Math.abs(l.y - it.y) <= 0.5 * it.size);
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines.map(line => {
    const segs = [];
    for (const it of line.items.sort((a, b) => a.x - b.x)) {
      const last = segs.at(-1);
      if (last && it.x - last.x2 < 0.3 * it.size) {
        const space = last.str.endsWith(' ') || it.str.startsWith(' ') || it.x - last.x2 < 0.1 * it.size ? '' : ' ';
        Object.assign(last, { str: last.str + space + it.str, x2: it.x + it.w, w: it.x + it.w - last.x });
      } else segs.push({ str: it.str, x: it.x, x2: it.x + it.w, w: it.w, y: it.y, size: it.size });
    }
    return segs;
  });
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const spotId = s => `${s.kind}:${s.name ?? ''}:${Math.round(s.x)}:${Math.round(s.base)}`;
const spot = (kind, key, rect, size, base, name) => {
  const s = { key, kind, ...(name === undefined ? {} : { name }), ...rect, size, base };
  return { id: spotId(s), ...s };
};

function gapSpots(lines, items, page) {
  const out = [];
  for (const segs of lines) {
    segs.forEach((seg, i) => {
      const m = seg.str.match(LABEL_LINE);
      const key = m && classify(m[1]);
      if (!isKey(key)) return;
      const size = seg.size;
      const at = (x0, x1, base) => out.push(spot('gap', key, { x: x0, y: base - DESCENT * size, w: x1 - x0, h: (ASCENT + DESCENT) * size }, size, base));
      if (m[2]) {
        const trimmed = seg.str.replace(/\s+$/, '').length;
        const charW = seg.w / seg.str.length;
        return at(seg.x + (trimmed - m[2].length) * charW + 2, seg.x + trimmed * charW, seg.y);
      }
      const next = segs[i + 1];
      if (next && FILLER.test(next.str)) return at(next.x, next.x2, seg.y);
      const x0 = seg.x2 + 4;
      const limit = next ? next.x - 4 : page.w - MARGIN;
      if (limit - x0 >= MIN_GAP) return at(x0, Math.min(limit, x0 + MAX_GAP), seg.y);
      // no room on the line: the gap goes below the label, if nothing is there
      const base = seg.y - 1.6 * size;
      const rect = { x: seg.x, y: base - DESCENT * size, w: Math.min(MAX_GAP, page.w - MARGIN - seg.x), h: (ASCENT + DESCENT) * size };
      if (rect.w < MIN_GAP || items.some(it => it.str.trim() && overlaps(rect, { x: it.x, y: it.y - DESCENT * it.size, w: it.w, h: (ASCENT + DESCENT) * it.size }))) return;
      at(rect.x, rect.x + rect.w, base);
    });
  }
  return out;
}

/* The label a field has to its left, or above if there is none. */
function labelNear(field, lines) {
  const segs = lines.flat();
  const left = segs.filter(s => s.x2 <= field.x + 3 && s.y >= field.y - 2 && s.y <= field.y + field.h)
    .sort((a, b) => b.x2 - a.x2)[0];
  if (left) return left;
  return segs.filter(s => s.y >= field.y + field.h - 2 && s.y - (field.y + field.h) < 3 * s.size && s.x <= field.x + field.w && s.x2 >= field.x - 2)
    .sort((a, b) => a.y - b.y)[0];
}

function fieldSpots(fields, lines) {
  const out = [];
  for (const f of fields) {
    if (f.kind !== 'text' || f.readOnly || !isBlank(f.value)) continue;
    const label = labelNear(f, lines);
    const byName = classify(f.name);
    const byLabel = label ? classify(label.str.match(LABEL_LINE)?.[1] ?? '') : null;
    if (byName === OTHER || byLabel === OTHER) continue;
    const key = isKey(byName) ? byName : isKey(byLabel) ? byLabel : null;
    if (!key) continue;
    const size = Math.min(11, Math.max(7, f.h * 0.55));
    out.push(spot('field', key, { x: f.x, y: f.y, w: f.w, h: f.h }, size, f.y + (f.h - size) / 2 + 0.22 * size, f.name));
  }
  return out;
}

/* Spots of one page: [{ id, key, kind: 'field' | 'gap', name?, x, y, w, h, size, base }] in PDF points, origin bottom left.
   A page with text fields takes its fields; any other page takes the gaps next to a known label. */
export function findSpots({ fields = [], text = [], size = { w: 612, h: 792 } }) {
  const lines = lineSegments(text);
  return fields.some(f => f.kind === 'text') ? fieldSpots(fields, lines) : gapSpots(lines, text, size);
}

export const neededKeys = spots => DETAIL_KEYS.filter(key => spots.some(s => s.key === key));
export const missingKeys = (spots, details) => neededKeys(spots).filter(key => isBlank(details?.[key]));

/* Fills for the spots; a value the person already typed in the same spot stays. */
export function fillSpots(spots, details, previous = []) {
  return spots.map(s => {
    const kept = previous.find(p => p.id === s.id)?.value;
    return { ...s, value: kept || (isBlank(details?.[s.key]) ? '' : details[s.key].trim()) };
  });
}

/* Fills that had the old value (or none) take the new one. { fills, changed }: fills is { [pageId]: [fill] }. */
export function updateFills(fills, before, after) {
  let changed = 0;
  const next = {};
  for (const [pageId, list] of Object.entries(fills ?? {})) {
    next[pageId] = list.map(fill => {
      const value = after?.[fill.key];
      if (isBlank(value) || value === fill.value || (fill.value && fill.value !== before?.[fill.key])) return fill;
      changed++;
      return { ...fill, value };
    });
  }
  return { fills: next, changed };
}

/* A box in PDF points over the sheet as the person sees it (turned): percentages of the sheet, a rotate in degrees
   and cqw, the width of one point in percent of the sheet width, for font sizes. */
export function placeOnSheet(rect, size, rot = 0) {
  const { w: W, h: H } = size;
  const cx = rect.x + rect.w / 2;
  const cyTop = H - (rect.y + rect.h / 2);
  const [sw, sh] = rot % 180 ? [H, W] : [W, H];
  const [px, py] = rot === 90 ? [H - cyTop, cx] : rot === 180 ? [W - cx, H - cyTop] : rot === 270 ? [cyTop, W - cx] : [cx, cyTop];
  return {
    left: ((px - rect.w / 2) / sw) * 100, top: ((py - rect.h / 2) / sh) * 100,
    width: (rect.w / sw) * 100, height: (rect.h / sh) * 100, rotate: rot, cqw: 100 / sw,
  };
}

/* Box of a text item, and of the box an edit covers. */
export const itemBox = item => ({ x: item.x, y: item.y - DESCENT * item.size, w: item.w, h: (ASCENT + DESCENT) * item.size });

/* The marks pdf/ writes: form values by source and name, and text and covers by page. */
export function toMarks(doc, measure) {
  const marks = { fields: {}, pages: {} };
  const add = (pageId, mark) => (marks.pages[pageId] ||= []).push(mark);
  for (const page of doc.pages ?? []) {
    if (!page.src) continue;
    for (const fill of doc.fills?.[page.id] ?? []) {
      if (isBlank(fill.value)) continue;
      if (fill.kind === 'field') (marks.fields[page.src] ||= {})[fill.name] = fill.value;
      else {
        const { size, lines } = measure ? fitFill(fill, measure) : { size: fill.size, lines: [fill.value] };
        lines.forEach((text, i) => add(page.id, { kind: 'text', x: fill.x + 1, y: fill.base - i * LINE_GAP * size, size, text }));
      }
    }
    for (const edit of doc.pdfEdits?.[page.id] ?? []) {
      const box = itemBox(edit);
      add(page.id, { kind: 'cover', x: box.x - 1, y: box.y, w: box.w + 2, h: box.h });
      if (edit.text) add(page.id, { kind: 'text', x: edit.x, y: edit.y, size: edit.size, text: edit.text });
    }
  }
  return marks;
}

/* The text items with the edits of the page applied: an edit replaces the string of its item. */
export const applyEdits = (items, edits = []) => items.map((item, i) => {
  const edit = edits.find(e => e.item === i);
  return edit ? { ...item, str: edit.text } : item;
});

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* Occurrences of term (case insensitive) in the items: [{ item, start, end }]. */
export function findMatches(items, term) {
  if (!term) return [];
  const out = [];
  items.forEach((it, item) => {
    for (const m of it.str.matchAll(new RegExp(escapeRegExp(term), 'gi'))) out.push({ item, start: m.index, end: m.index + m[0].length });
  });
  return out;
}

/* Box of one match inside its item, by character share of the item's width. */
export function matchBox(item, match) {
  const len = item.str.length || 1;
  const box = itemBox(item);
  return { ...box, x: box.x + (box.w * match.start) / len, w: (box.w * (match.end - match.start)) / len };
}

/* Replaces term by text in every item that has it: { count, edits: [{ item, text }] }. */
export function replaceMatches(items, find, replace) {
  const re = new RegExp(escapeRegExp(find), 'gi');
  const edits = [];
  let count = 0;
  items.forEach((it, item) => {
    const n = [...it.str.matchAll(re)].length;
    if (!n) return;
    count += n;
    edits.push({ item, text: it.str.replace(re, () => replace) });
  });
  return { count, edits };
}
