/* Rules of Rellenar por mí: which spots of a page are the person's and which detail goes in each. No DOM and no network. */
export const DETAIL_KEYS = ['name', 'dni', 'address', 'email', 'phone', 'iban'];
export const MAX_DETAIL_LENGTH = 200;

/* Labels that name each detail, in Spanish and English (case, accents, dots and slashes do not count). */
export const LABELS = {
  name: ['Nombre', 'Nombre y apellidos', 'Apellidos y nombre', 'Nombre completo', 'Name', 'Full name', 'Name and surname', 'First and last name'],
  dni: ['DNI', 'NIE', 'DNI/NIE', 'NIF', 'ID', 'ID number', 'Identity number', 'National ID', 'National ID number'],
  address: ['Domicilio', 'Dirección', 'Address', 'Home address', 'Postal address'],
  email: ['Correo', 'Correo electrónico', 'Email', 'E-mail', 'Email address'],
  phone: ['Teléfono', 'Móvil', 'Phone', 'Phone number', 'Telephone', 'Mobile', 'Mobile phone'],
  iban: ['IBAN', 'Bank account'],
};

/* Today's date goes in the blanks of these labels; it is no detail the person keeps. */
export const DATE_KEY = 'date';
export const DATE_LABELS = {
  es: ['Fecha', 'Lugar y fecha', 'Fecha y lugar', 'Fecha de firma', 'Fecha firma'],
  en: ['Date', 'Date signed', 'Signature date', 'Date of signature', 'Dated', 'Place and date'],
};

/* A box of the text («[ ]», «☐», «□») is ticked only when its label clearly names the saved DNI/NIE: «DNI» for a DNI, «NIE» for a NIE. */
export const CHECK_KEY = 'check';
export const CHECK_LABELS = { dni: 'dni', nie: 'nie' };

/* Complements that say what a detail is for, not whose it is: «IBAN para la tasa». */
export const PURPOSE = ['para', 'for'];

/* Complements that name the person who fills in: «Nombre del solicitante». Any other complement names someone else. */
export const OTHERS_OK = ['solicitante', 'interesado/a', 'interesado', 'interesada', 'titular', 'declarante', 'firmante',
  'applicant', 'holder', 'account holder', 'signatory', 'signer', 'declarant'];

/* The legible minimum of a value written in a blank; the size a value shrinks to in one line before it takes the free lines
   around its blank; and the smallest size a form field shrinks to, as a viewer's automatic size does. */
export const MIN_FILL_SIZE = 5;
export const ONE_LINE_SIZE = 7;
export const MIN_FIELD_SIZE = 4;
export const LINE_GAP = 1.2;
const WRAP_STEP = 0.5;
const ELLIPSIS = '…';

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

/* The size at which text fits in one line of width, to 0.1 down: size itself when it already fits. */
const oneLineSize = (text, size, width, measure) => {
  const wide = measure(text, size);
  return wide > width ? Math.floor((size * width / wide) * 10) / 10 : size;
};

/* The text cut to width at size, ending in «…». */
function ellipsize(text, size, width, measure) {
  let cut = text.trimEnd();
  while (cut && measure(`${cut}${ELLIPSIS}`, size) > width) cut = cut.slice(0, -1).trimEnd();
  return `${cut}${ELLIPSIS}`;
}

/* How far n lines at size have to go up from base to stay inside room ({ top, bottom }, in points), or null when they
   do not fit in it. A block of lines spans from its first baseline + 1 size to its last baseline - DESCENT size. */
function liftIn(room, base, n, size) {
  const height = n * LINE_GAP * size;
  if (room.top - room.bottom < height - 1e-6) return null;
  const bottom = base - (n - 1) * LINE_GAP * size - DESCENT * size;
  const lift = Math.max(0, room.bottom - bottom);
  return base + lift + ASCENT * size > room.top + 1e-6 ? null : lift;
}

/* { size, lines, lift, cut } for text in width. One line at the spot's size if it fits, else one line at the size that fits
   (to 0.1 down) when that is ONE_LINE_SIZE or more. Else, with a room ({ top, bottom } around base, in points), the largest
   size from the spot's size down to MIN_FILL_SIZE (in steps of 0.5) at which the text fits: in one line, or in lines that fit
   in the room, lifted from base only as much as they need. Without a room, one line down to MIN_FILL_SIZE. Else the lines that
   fit at MIN_FILL_SIZE, the last one ending in «…», with cut true. */
export function fitLines(text, size, width, measure, { room = null, base = 0 } = {}) {
  const fits = oneLineSize(text, size, width, measure);
  const oneLine = { size: fits, lines: [text], lift: 0, cut: false };
  if (fits >= ONE_LINE_SIZE) return oneLine;
  if (room) {
    for (let s = Math.floor(size / WRAP_STEP) * WRAP_STEP; s >= MIN_FILL_SIZE - 1e-6; s -= WRAP_STEP) {
      if (fits >= s) return oneLine;
      const lines = wrapLines(text, s, width, measure);
      const lift = liftIn(room, base, lines.length, s);
      if (lift !== null) return { size: s, lines, lift, cut: false };
    }
  }
  if (fits >= MIN_FILL_SIZE) return oneLine;
  const most = room ? Math.max(1, Math.floor((room.top - room.bottom) / (LINE_GAP * MIN_FILL_SIZE) + 1e-6)) : 1;
  const all = wrapLines(text, MIN_FILL_SIZE, width, measure);
  const lines = all.slice(0, most - 1);
  lines.push(ellipsize(all.slice(most - 1).join(' '), MIN_FILL_SIZE, width, measure));
  return { size: MIN_FILL_SIZE, lines, lift: room ? liftIn(room, base, lines.length, MIN_FILL_SIZE) ?? 0 : 0, cut: true };
}

/* Kinds of the blanks pdf/ finds drawn as a table cell, inside a box, or left under a title (see blankSpots). */
export const BLANK_KINDS = ['cell', 'box', 'block'];

/* The first baseline of n lines at size in a blank: centred in a cell or a box, from the top in a block. */
const firstBase = (b, n, size) => (b.kind === 'block'
  ? b.y + b.h - ASCENT * size
  : b.y + b.h / 2 - 0.3 * size + (n - 1) * LINE_GAP * size / 2);
const fitsTall = (b, n, size) => n * LINE_GAP * size + DESCENT * size <= b.h + 1e-6;

/* { size, lines, lift, cut } for a value in a blank of pdf/ (b: { kind, x, y, w, h, base }): it never leaves the blank's rect.
   One line at full size if it fits; else one line shrunk to ONE_LINE_SIZE or more; else, from full size down to MIN_FILL_SIZE,
   the lines of the text wrapped to the width that fit in the height; else one line at the size that fits, down to MIN_FILL_SIZE;
   else the lines that fit at MIN_FILL_SIZE, the last ending in «…», cut. */
function fitInBlank(b, full, measure) {
  const text = b.value;
  const at = (size, lines, cut = false) => ({ size, lines, lift: firstBase(b, lines.length, size) - b.base, cut });
  const one = oneLineSize(text, full, b.w, measure);
  if (one >= full || one >= ONE_LINE_SIZE) return at(Math.min(full, one), [text]);
  for (let s = Math.floor(full / WRAP_STEP) * WRAP_STEP; s >= MIN_FILL_SIZE - 1e-6; s -= WRAP_STEP) {
    if (one >= s) return at(one, [text]);
    const lines = wrapLines(text, s, b.w, measure);
    if (lines.length > 1 && fitsTall(b, lines.length, s)) return at(s, lines);
  }
  if (one >= MIN_FILL_SIZE) return at(one, [text]);
  const most = Math.max(1, Math.floor((b.h - DESCENT * MIN_FILL_SIZE) / (LINE_GAP * MIN_FILL_SIZE) + 1e-6));
  const all = wrapLines(text, MIN_FILL_SIZE, b.w, measure);
  const lines = all.slice(0, most - 1);
  lines.push(ellipsize(all.slice(most - 1).join(' '), MIN_FILL_SIZE, b.w, measure));
  return at(MIN_FILL_SIZE, lines, true);
}

/* Font size at which text fits in one line: the spot's size if it fits, else the size that fits, not under MIN_FILL_SIZE. */
export const fitSize = (text, size, width, measure) => Math.max(MIN_FILL_SIZE, oneLineSize(text, size, width, measure));

/* The first fill of these ({ [pageId]: [fill] }) whose value does not fit whole in its blank or field, or undefined. */
export const firstCut = (fills, measure) => Object.values(fills ?? {}).flat().find(f => fitFill(f, measure).cut);

/* A fill with the size and lines its value fits at: a gap within its room (see fitLines); a form field in one line, shrunk
   to fit down to MIN_FIELD_SIZE, with cut true when even that is too wide. Spots without a value and ticked boxes keep theirs. */
export function fitFill(fill, measure) {
  if (isBlank(fill.value) || fill.key === CHECK_KEY || (fill.kind !== 'gap' && fill.kind !== 'field' && !BLANK_KINDS.includes(fill.kind))) return fill;
  const full = fill.full ?? fill.size;
  if (BLANK_KINDS.includes(fill.kind)) return { ...fill, ...fitInBlank(fill, full, measure), full };
  if (fill.kind === 'field') {
    const width = fill.w - 4;
    const fits = Math.min(full, oneLineSize(fill.value, full, width, measure));
    return { ...fill, size: Math.max(MIN_FIELD_SIZE, fits), lines: [fill.value], lift: 0, cut: fits < MIN_FIELD_SIZE, full };
  }
  return { ...fill, ...fitLines(fill.value, full, fill.w - 2, measure, { room: fill.room ?? null, base: fill.base }), full };
}

/* The rect the lines of a fitted fill take ({ x, y, w, h } in points): their own block when they are several or cut,
   the spot itself otherwise. */
export function linesBox(fitted) {
  const n = fitted.lines?.length ?? 1;
  if (n <= 1 && !fitted.cut && !fitted.lift) return { x: fitted.x, y: fitted.y, w: fitted.w, h: fitted.h };
  const first = fitted.base + (fitted.lift ?? 0);
  return { x: fitted.x, y: first - (n - 1) * LINE_GAP * fitted.size - DESCENT * fitted.size, w: fitted.w, h: n * LINE_GAP * fitted.size };
}

const OTHER = 'other';
/* The key of a labelled blank that is none of the details nor a date: free text, asked by its label. */
export const TEXT_KEY = 'text';
const SIGN_LABEL = /^\s*(fdo|firma|firmado|sello)\b/i;
const MIN_GAP = 50;
const MAX_GAP = 250;
const MARGIN = 36;
const ASCENT = 1;
const DESCENT = 0.2;
const FILLER = /^[\s_.…-]{2,}$/;
const LABEL_LINE = /^(.*?)\s*:?\s*([_.…-]{2,})?\s*$/;

export const normalize = text => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[\s/_.-]+/g, ' ').trim();
const isBlank = value => typeof value !== 'string' || !value.trim();
const isKey = value => DETAIL_KEYS.includes(value) || value === DATE_KEY;

const LABEL_LIST = [...DETAIL_KEYS.flatMap(key => LABELS[key].map(label => [normalize(label), key])), ...Object.values(DATE_LABELS).flat().map(label => [normalize(label), DATE_KEY])]
  .sort((a, b) => b[0].length - a[0].length);
const OWN = new Set(OTHERS_OK.map(normalize));
const ENGLISH_DATE = new Set(DATE_LABELS.en.map(normalize));

/* A detail key, 'date', 'other' (a label with a complement that names someone else, «Fecha de nacimiento») or null. */
function classify(text) {
  const norm = normalize(text);
  const exact = LABEL_LIST.find(([label]) => label === norm);
  if (exact) return exact[1];
  for (const [label, key] of LABEL_LIST) {
    if (!norm.startsWith(`${label} `)) continue;
    const rest = norm.slice(label.length + 1).replace(/^(del|de la|de|of the|of) /, '');
    return OWN.has(rest) || PURPOSE.some(word => rest === word || rest.startsWith(`${word} `)) ? key : OTHER;
  }
  return null;
}

/* The language a date label is written in, for the form of the date: 'en' or 'es'. */
const dateLang = (...texts) => (texts.some(t => ENGLISH_DATE.has(normalize(t ?? '').replace(/\s*:$/, ''))) ? 'en' : 'es');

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

/* The free band around a blank, as { top, bottom } in points: from the foot of the nearest text above to the head of the
   nearest text below that overlaps the blank across (boxes of itemBox), inside the page margin, and never less than the
   blank's own line. A long value goes onto more lines only inside it, so it never covers other text. */
function roomOf(rect, base, size, items, page) {
  let top = page.h - MARGIN;
  let bottom = MARGIN;
  for (const it of items) {
    if (!it.str.trim() || !(it.w > 0) || it.x >= rect.x + rect.w || it.x + it.w <= rect.x) continue;
    if (Math.abs(it.y - base) <= 0.5 * Math.max(size, it.size)) continue; // the blank's own line
    const box = itemBox(it);
    if (it.y < base) bottom = Math.max(bottom, box.y + box.h);
    else top = Math.min(top, box.y);
  }
  return { top: Math.max(top, base + ASCENT * size), bottom: Math.min(bottom, base - DESCENT * size) };
}

/* Gaps next to a known label. blanksOnly: only the ones drawn with underscores or dots (a page with form fields). skip: segments that are a date already. */
function gapSpots(lines, items, page, { blanksOnly = false, skip = new Set() } = {}) {
  const out = [];
  for (const segs of lines) {
    segs.forEach((seg, i) => {
      if (skip.has(seg)) return;
      const m = seg.str.match(LABEL_LINE);
      let key = m && classify(m[1]);
      // a labelled blank of something else («Matrícula: ____», «Concepto: ____»): a spot of free text, asked by its label in the chat
      const other = !isKey(key) && m && (m[2] || (segs[i + 1] && FILLER.test(segs[i + 1].str))) && /\p{L}{2,}/u.test(m[1]) && !SIGN_LABEL.test(m[1]);
      if (other) key = TEXT_KEY;
      else if (!isKey(key)) return;
      const next = segs[i + 1];
      if (key === DATE_KEY && next && skip.has(next)) return;
      const size = seg.size;
      const extra = key === DATE_KEY ? { lang: dateLang(m[1]) } : {};
      const at = (x0, x1, base) => {
        const rect = { x: x0, y: base - DESCENT * size, w: x1 - x0, h: (ASCENT + DESCENT) * size };
        out.push({ ...spot('gap', key, rect, size, base), room: roomOf(rect, base, size, items, page), label: other ? m[1].trim() : normalize(m[1]), ...extra });
      };
      if (m[2]) {
        const trimmed = seg.str.replace(/\s+$/, '').length;
        const charW = seg.w / seg.str.length;
        return at(seg.x + (trimmed - m[2].length) * charW + 2, seg.x + trimmed * charW, seg.y);
      }
      if (next && FILLER.test(next.str)) return at(next.x, next.x2, seg.y);
      if (blanksOnly || other) return;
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

/* Words that only say more about a detail in the label of a blank, not whose it is: «Domicilio habitual y procedencia», «DNI/NIE/pasaporte». */
const NEUTRAL = new Set(['habitual', 'actual', 'postal', 'completo', 'completa', 'contacto', 'de', 'y', 'procedencia', 'pasaporte', 'passport', 'identificativo', 'movil', 'mobile']);

/* The detail a blank's label names, or null. The text after its last «X: » counts («ARRENDATARIO/A: Nombre y apellidos»), and a
   label with a note in brackets counts by either part («Huésped principal (nombre y apellidos)», «Documento identificativo (DNI / NIE / pasaporte)»).
   Words that only say more about the detail do not count («Domicilio habitual»); any other complement names something else («Fecha límite para…»). */
export function classifyBlank(label) {
  const text = String(label ?? '').split(/:\s+/).at(-1).trim();
  const m = text.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  for (const part of m ? [m[1], m[2]] : [text]) {
    const key = classify(part);
    if (isKey(key)) return key;
    if (key !== OTHER) continue;
    const norm = normalize(part);
    const found = LABEL_LIST.find(([l]) => norm.startsWith(`${l} `) && norm.slice(l.length + 1).split(' ').every(w => NEUTRAL.has(w)));
    if (found) return found[1];
  }
  return null;
}

/* Spots of the blanks pdf/ finds (findPageBlanks): [{ id, key, kind: 'cell' | 'box' | 'block', label, heading, x, y, w, h, size, base, multiline }]
   in PDF points. key is the detail the label names (classifyBlank) or null; base is the baseline of one line at size, centred in a cell
   or a box and at the top of a block. A value written there stays inside x, y, w, h (fitFill). */
export function blankSpots({ blanks = [] }) {
  return blanks.map(b => {
    const key = classifyBlank(b.label);
    const rect = { x: b.x, y: b.y, w: b.w, h: b.h };
    const base = firstBase({ ...b, ...rect }, 1, b.size);
    const s = { key, kind: b.kind, ...rect, size: b.size, base };
    return { id: spotId(s), ...s, label: b.label, heading: b.heading ?? '', multiline: Boolean(b.multiline), ...(key === DATE_KEY ? { lang: dateLang(b.label) } : {}) };
  });
}

/* True when a rect crosses a border of one of the cells: it overlaps the cell without lying inside it. */
const crossesCell = (r, cells) => cells.some(c => overlaps(r, c) && !(r.x >= c.x - 1 && r.x + r.w <= c.x + c.w + 1 && r.y >= c.y - 1 && r.y + r.h <= c.y + c.h + 1));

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
    const s = spot('field', key, { x: f.x, y: f.y, w: f.w, h: f.h }, size, f.y + (f.h - size) / 2 + 0.22 * size, f.name);
    out.push(key === DATE_KEY ? { ...s, lang: dateLang(label?.str.match(LABEL_LINE)?.[1], f.name) } : s);
  }
  return out;
}

/* The label of a check box: the text right after it on its line, or right before it. */
function labelBeside(field, lines) {
  const segs = lines.flat().filter(s => s.y >= field.y - 2 && s.y <= field.y + field.h + 2);
  const right = segs.filter(s => s.x >= field.x + field.w - 2 && s.x - (field.x + field.w) < 3 * s.size).sort((a, b) => a.x - b.x)[0];
  return right ?? segs.filter(s => s.x2 <= field.x + 2 && field.x - s.x2 < 3 * s.size).sort((a, b) => b.x2 - a.x2)[0];
}

/* Check boxes of the form whose label (or name) is clearly DNI or NIE: ticked like the boxes of the text, in their own field.
   labels: the texts that label a check box, which are no label of a gap. */
function checkFieldSpots(fields, lines) {
  const spots = [];
  const labels = new Set();
  for (const f of fields) {
    if (f.kind !== 'check') continue;
    const label = labelBeside(f, lines);
    if (label) labels.add(label);
    if (f.readOnly || (f.value && f.value !== 'Off')) continue;
    const test = CHECK_LABELS[normalize(label?.str ?? '').replace(/[:;,]+$/, '')] ?? CHECK_LABELS[normalize(f.name)];
    if (!test) continue;
    const size = Math.min(11, Math.max(7, f.h * 0.8));
    spots.push({ ...spot('field', CHECK_KEY, { x: f.x, y: f.y, w: f.w, h: f.h }, size, f.y + (f.h - size) / 2 + 0.22 * size, f.name), test });
  }
  return { spots, labels };
}

const BLANK = '(?:_{2,}|\\.{6,}|…{2,})';
const DATE_SEP = '(?:\\/|-|day of|dia de|de|of)';
const DATE_GROUP = new RegExp(`${BLANK}(?:\\s*${DATE_SEP}\\s*(?:\\d{2}${BLANK}|${BLANK}|\\d{2,4}))+`, 'g');
const DATE_TOKEN = new RegExp(`\\d{2}${BLANK}|${BLANK}|\\d{2,4}`, 'g'); // «20___»: a year whose century is printed
const DATE_INTRO = /(^|[^a-z])(a|el|en|este|esta|this|fecha|date|dated|day|dia|on)\s*:?\s*$/;
const OTHER_DATE = /\b(nacimiento|caducidad|expedicion|vencimiento|validez|inicio|fin|alta|baja|entrada|salida|birth|expiry|expiration|issue|issued|start|end)\b/;
const PARTS = ['day', 'month', 'year'];
const plain = text => { const p = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); return p.length === text.length ? p : text.toLowerCase(); };

/* Where character i of a segment starts, in points from its left: by the font's widths when measure is given, else by its share of the characters. */
const offsetIn = (seg, i, measure) => {
  const whole = measure?.(seg.str, seg.size);
  return whole ? seg.w * measure(seg.str.slice(0, i), seg.size) / whole : seg.w * i / seg.str.length;
};

/* The blanks of a date in the text, one spot per part: «a __ de ____ de ____», «Fecha: __ / __ / 2026», «this __ day of ____», or «__ / __ / ____» at the start of a line.
   A date of something else («Fecha de nacimiento: __/__/____») and a date already written are no blanks. used: the segments that hold a date. */
function dateSpots(lines, measure) {
  const out = [];
  const used = new Set();
  for (const segs of lines) {
    segs.forEach((seg, i) => {
      const text = plain(seg.str);
      const before = plain(segs.slice(0, i).map(s => s.str).join(' '));
      for (const g of text.matchAll(DATE_GROUP)) {
        const lead = `${before} ${text.slice(0, g.index)}`;
        const sep = /[/-]/.test(g[0].replace(new RegExp(BLANK, 'g'), ' ')) ? 'num' : /\bof\b/.test(g[0]) ? 'of' : 'de';
        if (OTHER_DATE.test(lead) || !(DATE_INTRO.test(lead) || (sep === 'num' && !lead.trim()))) continue;
        const tokens = [...g[0].matchAll(DATE_TOKEN)].slice(0, PARTS.length);
        tokens.forEach((t, k) => {
          const century = /^\d{2}\D/.test(t[0]) ? 2 : 0; // «20___»: only the blank after the «20» is filled, with the last two digits
          if (!century && /\d/.test(t[0])) return;
          const x0 = seg.x + offsetIn(seg, g.index + t.index + century, measure);
          const w = seg.x + offsetIn(seg, g.index + t.index + t[0].length, measure) - x0;
          const size = seg.size;
          out.push({ ...spot('gap', DATE_KEY, { x: x0, y: seg.y - DESCENT * size, w, h: (ASCENT + DESCENT) * size }, size, seg.y), part: PARTS[k], sep, ...(century ? { century: true } : {}) });
        });
        used.add(seg);
      }
    });
  }
  return { spots: out, used };
}

const BOX = /\[\s?\]|☐|□/g;

/* The boxes of the text with a label that clearly names a DNI or a NIE: «[ ] DNI  [ ] NIE  [ ] Pasaporte». Other boxes are left alone. */
function checkSpots(lines, measure) {
  const out = [];
  for (const seg of lines.flat()) {
    const boxes = [...seg.str.matchAll(BOX)];
    boxes.forEach((b, k) => {
      const end = boxes[k + 1]?.index ?? seg.str.length;
      const test = CHECK_LABELS[normalize(seg.str.slice(b.index + b[0].length, end)).replace(/[:;,]+$/, '')];
      if (!test) return;
      const size = seg.size;
      const x0 = seg.x + offsetIn(seg, b.index, measure);
      const w = Math.max(seg.x + offsetIn(seg, b.index + b[0].length, measure) - x0, 0.8 * size);
      out.push({ ...spot('gap', CHECK_KEY, { x: x0, y: seg.y - DESCENT * size, w, h: (ASCENT + DESCENT) * size }, size, seg.y), test });
    });
  }
  return out;
}

/* Spots of one page: [{ id, key, kind: 'field' | 'gap' | 'cell' | 'box' | 'block', name?, label?, heading?, multiline?, x, y, w, h, size, base, room?, part?, sep?, lang?, test? }] in PDF points, origin bottom left.
   room ({ top, bottom }) is the free band around a blank next to a label (see roomOf).
   key is a detail, 'date' (today's date goes there) or 'check' (a box ticked when it names the saved DNI/NIE).
   A page with text fields takes its fields and the blanks drawn with underscores that no field covers; any other page takes every gap next to a known label.
   A check box of the form labelled DNI or NIE is a 'check' spot of kind 'field' (with its name), like a box of the text; the label of a
   check box is no label of a gap, and no gap lies over a field.
   measure(text, size), optional: the width of a text, to place the blanks of a date and the boxes inside their text.
   blanks, cells: what pdf/ finds drawn on the page (findPageBlanks, findPageCells). A blank whose label names a detail is a spot of
   its kind ('cell', 'box' or 'block', see blankSpots); a gap next to a label never crosses a cell's border nor lies over such a blank. */
export function findSpots({ fields = [], text = [], size = { w: 612, h: 792 }, measure, blanks = [], cells = [] }) {
  const lines = lineSegments(text);
  const dates = dateSpots(lines, measure);
  const checks = checkSpots(lines, measure);
  const boxes = checkFieldSpots(fields, lines);
  const skip = new Set([...dates.used, ...boxes.labels]);
  const drawn = blankSpots({ blanks }).filter(s => isKey(s.key));
  const free = s => !fields.some(f => overlaps(s, f));
  const clear = s => !crossesCell(s, cells) && !drawn.some(d => overlaps(s, d));
  const gaps = opts => gapSpots(lines, text, size, { ...opts, skip }).filter(clear);
  if (!fields.some(f => f.kind === 'text')) return [...[...gaps({}), ...dates.spots, ...checks, ...drawn].filter(free), ...boxes.spots];
  return [...fieldSpots(fields, lines), ...[...gaps({ blanksOnly: true }), ...dates.spots, ...checks, ...drawn].filter(free), ...boxes.spots];
}

/* Saved fills placed again on the spots found now, so a document filled by another version of the app (or saved before a fix)
   shows and writes its values where this version puts them. A fill takes the spot with its id, else the nearest unused spot
   with its key, kind, label, name and part; it keeps its value (and theirs). A fill with no such spot stays where it was.
   { fills, moved }: moved is true when a fill changed place. */
export function realignFills(fills, spots) {
  const used = new Set();
  const same = (f, s) => s.key === f.key && s.kind === f.kind && (s.name ?? null) === (f.name ?? null) && (s.part ?? null) === (f.part ?? null)
    && (!f.label || !s.label || f.label === s.label);
  const byId = new Map(spots.map(s => [s.id, s]));
  const picks = fills.map(f => {
    const s = byId.get(f.id);
    if (s && same(f, s)) { used.add(s); return s; }
    return null;
  });
  let moved = false;
  const out = fills.map((f, i) => {
    let s = picks[i];
    if (!s) {
      s = spots.filter(c => !used.has(c) && same(f, c))
        .sort((a, b) => Math.hypot(a.x - f.x, a.base - f.base) - Math.hypot(b.x - f.x, b.base - f.base))[0];
      if (!s) return f;
      used.add(s);
    }
    const { value, theirs, shift } = f;
    const next = { ...s, value, ...(theirs ? { theirs } : {}), ...(shift ? { shift } : {}) };
    if (['id', 'x', 'y', 'w', 'h', 'size', 'base'].some(k => next[k] !== f[k])) moved = true;
    return next;
  });
  return { fills: out, moved };
}

export const neededKeys = spots => DETAIL_KEYS.filter(key => spots.some(s => s.key === key));
export const missingKeys = (spots, details) => neededKeys(spots).filter(key => isBlank(details?.[key]));

const MONTHS = {
  es: ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};
const pad = n => String(n).padStart(2, '0');

/* What a date spot says today: its part (with a zero in front in numeric blanks, the month's name after «de» or «of») or the whole date. */
export function dateValue(s, today = new Date()) {
  const d = today.getDate();
  const m = today.getMonth();
  if (s.part === 'day') return s.sep === 'num' ? pad(d) : String(d);
  if (s.part === 'month') return s.sep === 'num' ? pad(m + 1) : MONTHS[s.sep === 'of' ? 'en' : 'es'][m];
  if (s.part === 'year') return String(today.getFullYear()).slice(s.century ? 2 : 0);
  return s.lang === 'en' ? `${d} ${MONTHS.en[m]} ${today.getFullYear()}` : `${pad(d)}/${pad(m + 1)}/${today.getFullYear()}`;
}

/* A date typed in the chat: «20/01/2027», «20-1-27», «el 20 de enero», «20 enero 2027», «hoy», «mañana», «ayer». null when it is none.
   Without a year it is this year's. */
export function readDate(text, today = new Date()) {
  const t = String(text ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
  const day0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const shift = n => new Date(day0.getFullYear(), day0.getMonth(), day0.getDate() + n);
  if (/^(?:el\s+)?(?:dia\s+de\s+)?hoy\b|^today\b/.test(t)) return day0;
  if (/^(?:pasado\s+)?manana\b/.test(t)) return shift(/^pasado/.test(t) ? 2 : 1);
  if (/^(?:the\s+day\s+after\s+)?tomorrow\b/.test(t)) return shift(/^the/.test(t) ? 2 : 1);
  if (/^(?:ayer|yesterday)\b/.test(t)) return shift(-1);
  const make = (d, m, y) => {
    let year = y === undefined ? today.getFullYear() : Number(y);
    if (y !== undefined && String(y).length === 2) year += 2000;
    const date = new Date(year, m, d);
    return date.getFullYear() === year && date.getMonth() === m && date.getDate() === d ? date : null;
  };
  const num = /(?:^|\D)(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{4}|\d{2}))?(?!\d)/.exec(t);
  if (num) return make(Number(num[1]), Number(num[2]) - 1, num[3]);
  const named = new RegExp(`(?:^|\\D)(\\d{1,2})\\s*(?:de\\s+)?(${MONTHS.es.join('|')}|setiembre)(?:\\s*(?:de|del|,)?\\s*(\\d{4}))?`).exec(t);
  if (named) return make(Number(named[1]), named[2] === 'setiembre' ? 8 : MONTHS.es.indexOf(named[2]), named[3]);
  // in English: «3 January 2027», «the 3rd of January», «January 3, 2027»
  const months = MONTHS.en.map(m => m.toLowerCase());
  const en = new RegExp(`(?:^|\\D)(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(${months.join('|')})(?:,?\\s*(\\d{4}))?`).exec(t)
    ?? (m => m && [m[0], m[2], m[1], m[3]])(new RegExp(`(${months.join('|')})\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?`).exec(t));
  if (en) return make(Number(en[1]), months.indexOf(en[2]), en[3]);
  return null;
}

/* «17 de diciembre de 2026» */
export const longDate = date => `${date.getDate()} de ${MONTHS.es[date.getMonth()]} de ${date.getFullYear()}`;

/* True when the saved DNI/NIE is the kind the box names. */
function ticks(s, details) {
  const id = String(details?.dni ?? '').toUpperCase().replace(/[\s-]/g, '');
  return validId(id) && (s.test === 'nie' ? /^[XYZ]/.test(id) : /^\d/.test(id));
}

/* Fills for the spots; a value the person already typed in the same spot stays. A date spot takes the date given (today's by default;
   null leaves it empty until the chat asks «¿Pongo la fecha de hoy?»);
   a box is ticked with «X» only when it names the saved DNI/NIE, and is left out otherwise. */
export function fillSpots(spots, details, previous = [], today = new Date()) {
  return spots.flatMap(spot => {
    const before = previous.find(p => p.id === spot.id);
    const kept = before?.value;
    const s = before?.shift ? { ...spot, shift: before.shift } : spot; // a value the person dragged stays where she put it
    if (s.key === TEXT_KEY) return []; // free text: the chat asks it by its label
    if (s.key === CHECK_KEY) return ticks(s, details) ? [{ ...s, value: kept ?? 'X' }] : [];
    if (s.key === DATE_KEY) return [{ ...s, value: kept || (today ? dateValue(s, today) : '') }];
    return [{ ...s, value: kept || (isBlank(details?.[s.key]) ? '' : details[s.key].trim()) }];
  });
}

/* Fills that had the old value (or none) take the new one; the blanks of another party (theirs) stay empty. { fills, changed }: fills is { [pageId]: [fill] }. */
export function updateFills(fills, before, after) {
  let changed = 0;
  const next = {};
  for (const [pageId, list] of Object.entries(fills ?? {})) {
    next[pageId] = list.map(fill => {
      const value = after?.[fill.key];
      if (fill.theirs || isBlank(value) || value === fill.value || (fill.value && fill.value !== before?.[fill.key])) return fill;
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

/* Box an edit covers: the box of its text, a point more on each side, and a little more below, where the descenders of a serif
   font (p, y, the parentheses) reach further than DESCENT and would otherwise leave their tips under the cover. */
const COVER_DESCENT = 0.26;
export const coverBox = item => {
  const box = itemBox(item);
  const more = (COVER_DESCENT - DESCENT) * item.size;
  return { x: box.x - 1, y: box.y - more, w: box.w + 2, h: box.h + more };
};

/* True when a blank (a spot or a fill, { x, y, w, h }) lies in the text of an edit: its centre is inside the box the edit covers.
   The edit replaced that text, blanks and all, so the blank is no longer there to fill or to draw. */
export function underEdit(spot, edits = []) {
  const cx = spot.x + spot.w / 2;
  const cy = spot.y + spot.h / 2;
  return edits.some(edit => {
    const box = coverBox(edit);
    return cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h;
  });
}

/* A fill where the person dragged it: shift is { x, y } in points, kept on the fill; a fill without one is where its spot is. */
export function shifted(fill) {
  const dx = fill?.shift?.x || 0;
  const dy = fill?.shift?.y || 0;
  if (!dx && !dy) return fill;
  const room = fill.room ? { ...fill.room, top: fill.room.top + dy, bottom: fill.room.bottom + dy } : fill.room;
  return { ...fill, x: fill.x + dx, y: fill.y + dy, base: fill.base + dy, ...(room ? { room } : {}) };
}

/* The marks pdf/ writes: form values by source and name, and text and covers by page. */
export function toMarks(doc, measure) {
  const marks = { fields: {}, pages: {} };
  const add = (pageId, mark) => (marks.pages[pageId] ||= []).push(mark);
  for (const page of doc.pages ?? []) {
    if (!page.src) continue;
    const edits = doc.pdfEdits?.[page.id] ?? [];
    for (const placed of doc.fills?.[page.id] ?? []) {
      if (isBlank(placed.value) || underEdit(placed, edits)) continue;
      const fill = placed.kind === 'field' ? placed : shifted(placed);
      if (fill.kind === 'field') (marks.fields[page.src] ||= {})[fill.name] = fill.value;
      else {
        const { size, lines, lift = 0 } = measure ? fitFill(fill, measure) : { size: fill.size, lines: [fill.value] };
        lines.forEach((text, i) => add(page.id, { kind: 'text', x: fill.x + 1, y: fill.base + lift - i * LINE_GAP * size, size, text }));
      }
    }
    for (const edit of edits) {
      const cover = { kind: 'cover', ...coverBox(edit) };
      if (edit.bg?.color) cover.color = edit.bg.color;
      if (edit.bg?.patch) cover.patch = edit.bg.patch;
      add(page.id, cover);
      if (edit.text) add(page.id, { kind: 'text', x: edit.x, y: edit.y, size: edit.size, text: edit.text, ...(edit.font ? { font: edit.font } : {}) });
    }
  }
  return marks;
}

/* The text items with the edits of the page applied: an edit replaces the string of its item. */
export const applyEdits = (items, edits = []) => items.map((item, i) => {
  const edit = edits.find(e => e.item === i);
  return edit ? { ...item, str: edit.text } : item;
});

/* A text folded to compare: lower case, without accents, every run of spaces one space. at[k] is the index in the text of
   the folded character k; at[folded length] is the text's length. */
function fold(text) {
  let out = '';
  const at = [];
  let space = false;
  for (let i = 0; i < text.length;) {
    const ch = String.fromCodePoint(text.codePointAt(i));
    if (/\s/.test(ch)) {
      if (!space) { out += ' '; at.push(i); }
      space = true;
    } else {
      space = false;
      const plain = ch.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
      out += plain;
      for (let k = 0; k < plain.length; k++) at.push(i);
    }
    i += ch.length;
  }
  at.push(text.length);
  return { text: out, at };
}

/* Where term is in text, ignoring case, accents and the number of spaces: [{ start, end }] in the text, without overlaps. */
function foldedMatches(text, term) {
  const wanted = fold(term).text.trim();
  if (!wanted) return [];
  const { text: folded, at } = fold(text);
  const out = [];
  for (let from = folded.indexOf(wanted); from >= 0; from = folded.indexOf(wanted, from + wanted.length)) {
    out.push({ start: at[from], end: at[from + wanted.length] });
  }
  return out;
}

/* Occurrences of term in the items, ignoring case, accents and the number of spaces: [{ item, start, end }]. */
export function findMatches(items, term) {
  if (!term) return [];
  const out = [];
  items.forEach((it, item) => {
    for (const m of foldedMatches(it.str, term)) out.push({ item, ...m });
  });
  return out;
}

/* The items of a page in lines, as the text the chat reads (ask/ pageLines): each line its items left to right, the text they make
   joined by a space, and where each item starts in it. */
function textLines(items) {
  const live = items.map((it, item) => ({ ...it, item })).filter(it => typeof it.str === 'string' && it.str.trim())
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of live) {
    const line = lines.find(l => Math.abs(l.y - it.y) <= 0.5 * (it.size || 10));
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines.map(l => {
    let text = '';
    const parts = l.items.sort((a, b) => a.x - b.x).map(it => {
      if (text) text += ' ';
      const part = { item: it.item, str: it.str, from: text.length };
      text += it.str;
      return part;
    });
    return { text, parts };
  });
}

/* Replaces find by replace in the items: { count, edits: [{ item, text }] }. Case, accents and the number of spaces do not matter.
   A text inside one item changes in that item. A text over several items of one line (a line pdf.js reads in pieces, as the chat
   reads it whole) goes into its first item, with what was before it in that item and what follows it in the last one, and the
   other items it takes are left empty. */
export function replaceMatches(items, find, replace) {
  const edits = [];
  let count = 0;
  items.forEach((it, item) => {
    const found = foldedMatches(it.str, find);
    if (!found.length) return;
    count += found.length;
    let text = it.str;
    for (const m of [...found].reverse()) text = text.slice(0, m.start) + replace + text.slice(m.end);
    edits.push({ item, text });
  });
  if (count) return { count, edits };
  for (const line of textLines(items)) {
    const taken = new Set();
    const texts = new Map();
    for (const m of foldedMatches(line.text, find)) {
      const parts = line.parts.filter(p => p.from < m.end && p.from + p.str.length > m.start);
      if (parts.length < 2 || parts.some(p => taken.has(p.item))) continue;
      const first = parts[0];
      const last = parts.at(-1);
      parts.forEach(p => { taken.add(p.item); texts.set(p.item, ''); });
      texts.set(first.item, first.str.slice(0, Math.max(0, m.start - first.from)) + replace + last.str.slice(Math.max(0, m.end - last.from)));
      count++;
    }
    texts.forEach((text, item) => edits.push({ item, text }));
  }
  return { count, edits };
}

/* Box of one match inside its item, by character share of the item's width. */
export function matchBox(item, match) {
  const len = item.str.length || 1;
  const box = itemBox(item);
  return { ...box, x: box.x + (box.w * match.start) / len, w: (box.w * (match.end - match.start)) / len };
}

