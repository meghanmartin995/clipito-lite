/* Added elements: text format, copies, pasted text and what the download draws. Pure: imports nothing.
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

/* What the PDF download draws, as the prototype's CSS sizes it (see styles.css): sizes are fractions of the page width, each times the element's scale s. */
const INK = { black: '#1c1b22', blue: '#1f2a6b' };
const PEN = '#1f2a6b';
/* The company stamp's inks and shapes, as the Clipito Mac app makes them (stamp-art.js draws it). */
export const STAMP_INKS = { blue: '#24398f', violet: '#4a2c86', black: '#1c1c22', red: '#a8232a' };
export const STAMP_SHAPES = ['rect', 'round', 'oval'];
const STAMP_FIELDS = ['name', 'cif', 'address', 'city', 'phone'];
export const STAMP_PAGE_PT = 595; // the stamp keeps its real size on an A4 page: its width in points over this is its width over the page

/* What a stamp shows, from a placed or saved stamp: { shape, ink, name, cif, address, city, phone }. A stamp saved before shapes and inks
   ({ name, cif, city }) is a blue rectangular one. */
export function stampSpec(item = {}) {
  const spec = { shape: STAMP_SHAPES.includes(item.shape) ? item.shape : 'rect', ink: STAMP_INKS[item.ink] ? item.ink : 'blue' };
  for (const f of STAMP_FIELDS) spec[f] = String(item[f] ?? '').trim();
  return spec;
}
export const stampEmpty = spec => STAMP_FIELDS.every(f => !spec[f]);
const CERT_INK = '#000000'; // AutoFirma's default visible signature: black text (pdfLayer2FontColor = black)
const CERT_WIDTH = 0.36; // the certificate stamp's box, as .pl-cert .cert in styles.css (36cqw)
const SIZE = { text: 0.0215, hand: 0.06, drawn: 0.09, check: 0.034, cert: 0.0145 };
const MIN_WIDTH_EM = 8;
/* What Helvetica in a PDF can write: Latin-1 and the extra Windows-1252 marks. */
const WRITABLE = /^[\n\u0020-\u007E\u00A0-\u00FF\u20AC\u201A\u0192\u201E\u2026\u2020\u2021\u02C6\u2030\u0160\u2039\u0152\u017D\u2018\u2019\u201C\u201D\u2022\u2013\u2014\u02DC\u2122\u0161\u203A\u0153\u017E\u0178]*$/;

/* saved: { png, text, ink, initials, today, withCertificate }. Returns a description of what to draw, or null when there is nothing to draw:
   { kind: 'text' | 'textimage', x, y, lines, size, bold, color, align, minWidth }, { kind: 'hand', x, y, text, ink, size },
   { kind: 'drawn', x, y, h, src }, { kind: 'check' | 'cross', x, y, size, color }, { kind: 'stampart', x, y, s, spec } (the stamp's picture at scale s)
   or { kind: 'certstamp', x, y, size, width, lines, color } (the certificate's text, wrapped to width).
   x and y are the centre in fractions of the page; every size is a fraction of the page width. */
export function toDrawable(item, saved = {}) {
  const s = item.s || 1;
  const at = { x: item.x / 100, y: item.y / 100 };
  const textOf = (text, f) => {
    const lines = String(text).replace(/\r\n?/g, '\n').replace(/\s+$/, '').split('\n');
    const size = SIZE.text * s;
    return { ...at, kind: WRITABLE.test(lines.join('\n')) ? 'text' : 'textimage', lines, size, bold: f.bold, color: INK[f.color], align: f.align, minWidth: f.minWidth ? MIN_WIDTH_EM * size : 0 };
  };
  switch (item.t) {
    case 'text': return String(item.text ?? '').trim() ? textOf(item.text, { ...textFormat(item), minWidth: true }) : null;
    case 'date': return saved.today ? textOf(saved.today, { align: 'left', bold: false, color: 'blue' }) : null;
    case 'sig':
      if (saved.png) return { ...at, kind: 'drawn', h: SIZE.drawn * s, src: saved.png };
      return saved.text ? { ...at, kind: 'hand', text: saved.text, ink: saved.ink || PEN, size: SIZE.hand * s } : null;
    case 'ini': return saved.initials ? { ...at, kind: 'hand', text: saved.initials, ink: PEN, size: SIZE.hand * s } : null;
    case 'check': return { ...at, kind: item.cross ? 'cross' : 'check', size: SIZE.check * s, color: PEN };
    case 'stamp': {
      const spec = stampSpec(item);
      return stampEmpty(spec) ? null : { ...at, kind: 'stampart', s, spec };
    }
    case 'cert': return saved.withCertificate && item.lines?.length ? { ...at, kind: 'certstamp', size: SIZE.cert * s, width: CERT_WIDTH * s, lines: item.lines, color: CERT_INK } : null;
    default: return null;
  }
}

/* The certificate stamp as pdf/overlay.js draws it: Courier, whose every character is 0.6 of the font size wide, wrapped by words
   (a word longer than a row by characters) inside the box less its padding (0.8 font sizes each side, 0.6 above and below), 1.15 font sizes a row. */
const COURIER_EM = 0.6;
const CERT_PAD = { x: 0.8, y: 0.6 };
const CERT_LINE = 1.15;
export const CERT_MIN_PT = 6; // the smallest legible Courier: the stamp is never shrunk below it

/* The rows the stamp's lines wrap into, as overlay.js wraps them. */
export function certRows(lines) {
  const fit = Math.floor((CERT_WIDTH / SIZE.cert - 2 * CERT_PAD.x) / COURIER_EM + 1e-9);
  let rows = 0;
  for (const text of lines) {
    let current = 0;
    for (const word of String(text).split(/\s+/).filter(Boolean).map(w => [...w].length)) {
      if (current && current + 1 + word <= fit) { current += 1 + word; continue; }
      if (current) rows += 1;
      rows += Math.ceil(word / fit) - 1;
      current = word - (Math.ceil(word / fit) - 1) * fit;
    }
    if (current) rows += 1;
  }
  return rows;
}

/* The certificate stamp at scale 1 on a page of W by H points as it is seen: { w, h } in % of its width and height, and min, the smallest scale
   that keeps its Courier at CERT_MIN_PT (1 on a page too narrow for that: the stamp is not shrunk there). */
export function certStampSize(lines, W, H) {
  const h = (certRows(lines) * CERT_LINE + 2 * CERT_PAD.y) * SIZE.cert * W / H;
  return { w: 100 * CERT_WIDTH, h: 100 * h, min: Math.min(1, CERT_MIN_PT / (SIZE.cert * W)) };
}

/* The width of the saved signature at scale 1, in % of the page width as the download draws it. handEm: width in em of the typed signature; png: { w, h } in pixels of the drawn one. Null when there is no signature. */
export function signatureWidth(saved = {}, { handEm = 0, png = null } = {}) {
  if (saved.png) return png?.w && png?.h ? 100 * SIZE.drawn * png.w / png.h : null;
  return saved.text && handEm ? 100 * SIZE.hand * handEm : null;
}
