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
  if (fill.line) return { ...fill, size: full, lines: [fill.value], lift: 0, cut: false, full };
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
/* A blank written with characters: two underscores, three dots or dashes, an ellipsis. «PRIMERO.-» and «1.-» end in punctuation, no blank. */
const FILLER = /^(?=.*(?:_{2}|\.{3}|…|-{3}))[\s_.…-]{2,}$/;
const LABEL_LINE = /^(.*?)\s*:?\s*((?:_{2}|\.{3}|…|-{3})[_.…-]*)?\s*$/;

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
    const over = [];
    for (const it of line.items.sort((a, b) => a.x - b.x)) {
      const last = segs.at(-1);
      // text written over the line's own text (a value typed on its blank, by this app or another; a signed copy): no part of the line,
      // and the blank under it is taken. The same text drawn again (a bold made of two copies) is only left out.
      if (last && it.x < last.x2 - 0.3 * it.size) {
        if (/[\p{L}\p{N}]/u.test(it.str) && !last.str.includes(it.str.trim())) over.push({ x: it.x, x2: it.x + it.w, y: it.y, size: it.size });
        continue;
      }
      if (last && it.x - last.x2 < 0.3 * it.size) {
        const space = last.str.endsWith(' ') || it.str.startsWith(' ') || it.x - last.x2 < 0.1 * it.size ? '' : ' ';
        last.parts.push({ at: last.str.length + space.length, str: it.str, x: it.x, w: it.w });
        Object.assign(last, { str: last.str + space + it.str, x2: it.x + it.w, w: it.x + it.w - last.x });
      } else segs.push({ str: it.str, x: it.x, x2: it.x + it.w, w: it.w, y: it.y, size: it.size, font: it.font, parts: [{ at: 0, str: it.str, x: it.x, w: it.w }] });
    }
    segs.over = over;
    return segs;
  });
}

/* False for a blank with text written over it (see lineSegments): it is filled already. */
const unwritten = lines => {
  const written = lines.flatMap(segs => segs.over ?? []);
  return s => s.base === undefined || !written.some(o => Math.abs(o.y - s.base) <= 0.6 * Math.max(o.size, s.size ?? o.size)
    && Math.min(o.x2, s.x + s.w) - Math.max(o.x, s.x) > 0.3 * Math.min(s.w, o.x2 - o.x));
};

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

/* Blanks inside a line of a contract («D./D.ª ______, con DNI/NIE ______, y domicilio en ______,», «ARRENDATARIO/A: ______
   (DNI/NIE ____)»): a run of underscores, of six dots or more, or of two ellipses or more. */
const RUN = /_{3,}|\.{6,}|…{2,}[.…]*/g;
/* Titles that stand for a person's name before its blank: «D.», «Dña.», «D./D.ª», «D. / Dña», «Don/Doña», «Sr./Sra.», «Mr./Ms.». */
const NAME_TITLES = new Set(['d', 'da', 'dna', 'dd', 'dda', 'ddna', 'ddona', 'don', 'dona', 'dondona', 'sr', 'sra', 'srsra', 'srta', 'mr', 'mrs', 'ms', 'mrms', 'mrmrs', 'mrmrsms']);
const ROLE = '(?:arrendador|arrendadora|arrendatario|arrendataria|vendedor|vendedora|comprador|compradora|propietario|propietaria|inquilino|inquilina|trabajador|trabajadora|cliente|clienta|profesional|prestador|prestadora|avalista|fiador|fiadora|cedente|cesionario|cesionaria|otorgante|representante|autorizante|solicitante|landlord|tenant|buyer|seller|owner|employer|employee|contractor|client|consultant|guarantor)';
/* A party with a colon before a blank names that party: «ARRENDATARIO/A:», «AVALISTA/FIADOR/A (opcional):», «Landlord:». */
const PARTY_LABEL = new RegExp(`^(?:(?:el|la|the) )?${ROLE}(?: (?:a|o|es|as|s))?(?: (?:(?:y|o|and|or) )?${ROLE}(?: (?:a|o))?)*$`);
const CONNECTOR = /^(?:y|e|con|en|de|del|el|la|su|provisto de|provista de|provisto|provista|titular del?|portador del?|and|with|of|the|at|in)\s+/;
const DNI_TAIL = /\b(?:dni|nie|nif|pasaporte|passport)(?: (?:nie|nif|pasaporte))*(?: (?:n|no|num|numero|number))?$/;
const ADDRESS_LABEL = /^(?:domicilio|direccion)(?: (?:habitual|actual|postal|completo|completa|a efectos de notificaciones?|para notificaciones|de notificaciones))?(?: en)?$|^(?:domiciliad[oa]|vecin[oa]|residente) (?:en|de)$|^(?:residing at|address)$/;

/* The detail the words right before a blank inside a line name, or TEXT_KEY: a title («D./D.ª», «Don», «Sr.») is a name, and so
   is a party with a colon («ARRENDATARIO/A:»); «con DNI/NIE», «y domicilio a efectos de notificaciones en» and «correo electrónico»
   name the DNI, the address and the email, whoever's they are (the field map says whose). null when the words are no label. */
export function inlineKey(label, colon = false) {
  let n = normalize(String(label).replace(/\be-mail\b/gi, 'email')).replace(/[ºª°]/g, ' ').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();
  while (CONNECTOR.test(n)) n = n.replace(CONNECTOR, '');
  if (!/\p{L}/u.test(n)) return null;
  if (NAME_TITLES.has(n.replace(/ /g, ''))) return 'name';
  if (colon && PARTY_LABEL.test(n)) return 'name';
  const key = classify(n);
  if (isKey(key)) return key;
  if (DNI_TAIL.test(n)) return 'dni';
  if (ADDRESS_LABEL.test(n)) return 'address';
  return TEXT_KEY;
}

/* The label of a blank inside a line, from the text before it: the clause after the last comma, semicolon or open bracket (a note
   in brackets is left out), its last words. colon: the clause ends in «:». A note in brackets right after the blank names it when the
   words before do not («between ______ (name of tenant)»). */
function clauseBefore(before, after = '') {
  const clause = before.replace(/\([^()]*\)/g, ' ').split(/[(,;]|\.\s+(?=\p{Lu}\p{Ll}{2,})/u).at(-1) ?? '';
  const colon = /:\s*$/.test(clause);
  const label = clause.replace(/[:\s]+$/, '').replace(/^[\s.)\]]+/, '').split(/\s+/).slice(-7).join(' ');
  const note = after.match(/^\s*\(([^()]{3,60})\)/)?.[1]?.trim();
  return { label: note && inlineKey(label, colon) === TEXT_KEY ? note : label, colon };
}

/* The spots of a line's segment with blanks inside it (not only one at its end): one per run, labelled by the words before it. */
function inlineSpots(seg, prevTail, measure) {
  const runs = [...seg.str.matchAll(RUN)];
  if (!runs.length) return null;
  const last = runs.at(-1);
  if (runs.length === 1 && !seg.str.slice(last.index + last[0].length).trim()) return null; // «Nombre: ____»: a gap of gapSpots
  return runs.map((run, r) => {
    const from = r ? runs[r - 1].index + runs[r - 1][0].length : 0;
    let before = seg.str.slice(from, run.index);
    // a blank that opens a line takes the end of the line above as its label («… domicilio ______, contacto» / «______.»)
    if (!r && !before.trim() && prevTail) before = prevTail;
    const after = seg.str.slice(run.index + run[0].length, runs[r + 1]?.index ?? seg.str.length);
    // dots that lead to something already written: a page number in an index («Objeto ...... 3»), a value («Nombre ...... Juan»)
    if (/^\s*\d+\s*$/.test(after) || (!/_/.test(run[0]) && r === runs.length - 1 && /^\s*[\p{Lu}\d]/u.test(after))) return null;
    const { label: words, colon } = clauseBefore(before, after);
    const label = /^en$/i.test(words.trim()) ? 'Lugar' : words; // «En ______, a …»: the place where it is signed
    const key = (label.match(/\p{L}/gu) ?? []).length >= 2 && !SIGN_LABEL.test(label) ? inlineKey(label, colon) : null; // «D./D.ª» has no two letters in a row
    const x0 = seg.x + offsetIn(seg, run.index, measure) + 1;
    const x1 = seg.x + offsetIn(seg, run.index + run[0].length, measure) - 1;
    return key && x1 - x0 >= 8 ? { key, label, x0, x1 } : null;
  }).filter(Boolean);
}

/* Placeholders of a template, written where the value goes: «D/Dña [Nombre y apellidos del vendedor]», «con DNI [DNI]», «En [ciudad]
   a [día/mes/año]», «<Nombre del acreedor>», «[insert name of tenant]». A spot over the placeholder, with cover: the value hides it.
   The key comes from the placeholder's words, else from the words before it («D/Dña [..]» is a name, «domicilio en [..]» an address). */
const PLACEHOLDER = /\[([^[\]]{2,80})\]|<([^<>]{2,60})>/g;
const DATE_PLACEHOLDER = /\b(?:fecha|d[ií]a\s*\/\s*mes|dd\s*\/\s*mm|date)\b/i;
function placeholderSpots(lines, items, page, { skip = new Set(), measure } = {}) {
  const out = [];
  for (const segs of lines) {
    for (const seg of segs) {
      if (skip.has(seg)) continue;
      const found = [];
      let from = 0;
      for (const m of seg.str.matchAll(PLACEHOLDER)) {
        const before = seg.str.slice(from, m.index);
        from = m.index + m[0].length;
        const words = (m[1] ?? m[2]).trim().replace(/^(?:insert|insertar|introducir|indicar|escribir|poner|enter)\s+/i, '');
        if ((words.match(/\p{L}/gu) ?? []).length < 2) continue; // «[ ]», «[x]», «[1]»
        let key = DATE_PLACEHOLDER.test(words) ? DATE_KEY : inlineKey(words);
        if (!isKey(key)) {
          const { label, colon } = clauseBefore(before);
          const byWords = (label.match(/\p{L}/gu) ?? []).length >= 2 ? inlineKey(label, colon) : null;
          if (isKey(byWords) && byWords !== DATE_KEY) key = byWords;
        }
        const x0 = seg.x + offsetIn(seg, m.index, measure);
        const x1 = seg.x + offsetIn(seg, m.index + m[0].length, measure);
        if (x1 - x0 >= 6) found.push({ m, words, key: key || TEXT_KEY, x0, x1 });
      }
      if (!found.length) continue;
      // the rest of the line from the first placeholder: the text between them is drawn again after the values (layLine)
      const at = i => seg.x + offsetIn(seg, i, measure);
      const pieces = [];
      let i = found[0].m.index;
      found.forEach((f, slot) => {
        if (f.m.index > i) pieces.push({ text: seg.str.slice(i, f.m.index), w: at(f.m.index) - at(i) });
        pieces.push({ slot, text: f.m[0], w: f.x1 - f.x0 });
        i = f.m.index + f.m[0].length;
      });
      if (i < seg.str.length) pieces.push({ text: seg.str.slice(i), w: seg.x2 - at(i) });
      const line = { id: `line:${Math.round(found[0].x0)}:${Math.round(seg.y)}`, x: found[0].x0, x2: seg.x2, base: seg.y, size: seg.size, right: Math.max(seg.x2, page.w - MARGIN), pieces, ...(seg.font ? { font: seg.font } : {}) };
      found.forEach((f, slot) => {
        const rect = { x: f.x0, y: seg.y - DESCENT * seg.size, w: f.x1 - f.x0, h: (ASCENT + DESCENT) * seg.size };
        out.push({ ...spot('gap', f.key, rect, seg.size, seg.y), room: roomOf(rect, seg.y, seg.size, items, page), label: f.key === TEXT_KEY ? f.words : normalize(f.words), line, slot, ...(f.key === DATE_KEY ? { lang: dateLang(f.words) } : {}) });
      });
    }
  }
  return out;
}

/* The smallest a line with placeholders is drawn, in parts of its size, when its values make it longer than the room to the margin. */
const MIN_LINE_SCALE = 0.7;

/* A line of a template with its placeholders filled («con DNI [DNI] y con domicilio en [Calle y número].»): the printed rest of the
   line is covered and drawn again after each value, so a value longer than its placeholder keeps its size. values: the value of
   each placeholder, by slot (blank: its placeholder stays). { size, cover, pieces: [{ text, x, w, slot?, filled }] }, or null when
   no placeholder of the line has a value. A line longer than the room to the margin is drawn smaller, down to MIN_LINE_SCALE. */
export function layLine(line, values, measure = (t, size) => String(t).length * size * 0.5) {
  const filled = slot => slot !== undefined && !isBlank(values[slot]);
  if (!line.pieces.some(p => filled(p.slot))) return null;
  const width = p => (filled(p.slot) ? measure(values[p.slot].trim(), line.size) + 2 : p.w);
  const total = line.pieces.reduce((n, p) => n + width(p), 0);
  const room = line.right - line.x;
  const k = total > room ? Math.max(MIN_LINE_SCALE, room / total) : 1;
  let x = line.x;
  const pieces = line.pieces.map(p => {
    const out = { ...p, text: filled(p.slot) ? values[p.slot].trim() : p.text, x, w: width(p) * k, filled: filled(p.slot) };
    x += out.w;
    return out;
  });
  return { size: line.size * k, cover: coverBox({ x: line.x, y: line.base, w: line.x2 - line.x, size: line.size }), pieces };
}

/* The lines with placeholders of a page's fills, laid out: { marks: covers and the printed text drawn again, at: { fill id:
   { x, w, size, base } } where each placeholder's value goes }. */
export function lineLayouts(fills, measure) {
  const byLine = new Map();
  for (const f of fills) if (f.line) (byLine.has(f.line.id) ? byLine.get(f.line.id) : byLine.set(f.line.id, { line: f.line, fills: [] }).get(f.line.id)).fills.push(f);
  const marks = [];
  const at = {};
  for (const { line, fills: mine } of byLine.values()) {
    const values = [];
    for (const f of mine) if (isBlank(values[f.slot])) values[f.slot] = f.value;
    const laid = layLine(line, values, measure);
    if (!laid) continue;
    marks.push({ kind: 'cover', ...laid.cover });
    for (const p of laid.pieces) {
      if (p.slot !== undefined) {
        const f = mine.find(x => x.slot === p.slot && !isBlank(x.value)) ?? mine.find(x => x.slot === p.slot);
        if (f) at[f.id] = { x: p.x, w: p.w, size: laid.size, base: line.base };
        if (f && !isBlank(f.value)) continue;
      }
      if (p.text.trim()) marks.push({ kind: 'text', x: p.x, y: line.base, w: p.w, size: laid.size, text: p.text, ...(line.font ? { font: line.font } : {}) });
    }
  }
  return { marks, at };
}

/* The line of underscores or dots right above a label that starts under it, alone on its row or with other lines only
   («_______    _______» over «Tenant's Signature    Date»). null when there is none. */
function lineOver(lines, seg) {
  for (const row of lines) {
    const dy = row[0].y - seg.y;
    if (dy < 0.5 * seg.size || dy > 2.2 * seg.size) continue;
    const line = row.find(s => FILLER.test(s.str) && s.x <= seg.x + 6 && s.x2 >= seg.x + Math.min(seg.w, 20));
    if (line && row.every(s => FILLER.test(s.str))) return line;
  }
  return null;
}

/* Gaps next to a known label. blanksOnly: only the ones drawn with underscores or dots (a page with form fields). skip: segments that are a date already. */
function gapSpots(lines, items, page, { blanksOnly = false, skip = new Set(), measure } = {}) {
  const out = [];
  let prevTail = '';
  for (const segs of lines) {
    const tail = prevTail;
    prevTail = /[.:;]\s*$|[_.…]{3,}\s*[,.;]?\s*$/.test(segs.at(-1)?.str ?? '') ? '' : (segs.at(-1)?.str ?? '');
    segs.forEach((seg, i) => {
      if (skip.has(seg)) return;
      const inline = inlineSpots(seg, i ? '' : tail, measure);
      if (inline) {
        for (const s of inline) {
          const rect = { x: s.x0, y: seg.y - DESCENT * seg.size, w: s.x1 - s.x0, h: (ASCENT + DESCENT) * seg.size };
          out.push({ ...spot('gap', s.key, rect, seg.size, seg.y), room: roomOf(rect, seg.y, seg.size, items, page), label: s.key === TEXT_KEY ? s.label : normalize(s.label), ...(s.key === DATE_KEY ? { lang: dateLang(s.label) } : {}) });
        }
        return;
      }
      // a line that ends in a placeholder («(1) [name]   [e-mail address]»): the placeholder is the blank (placeholderSpots), not the room after it
      const last = [...seg.str.matchAll(PLACEHOLDER)].at(-1);
      if (last && !seg.str.slice(last.index + last[0].length).trim() && ((last[1] ?? last[2]).match(/\p{L}/gu) ?? []).length >= 2) return;
      const m = seg.str.match(LABEL_LINE);
      let key = m && classify(m[1]);
      const blankAfter = m && (m[2] || (segs[i + 1] && FILLER.test(segs[i + 1].str)));
      // a title or a party before its blank («D./D.ª ______», «ARRENDATARIO/A: ______», «con DNI ______»), or before the room
      // a drawn line leaves on the line («D./D.ª [line], con DNI/NIE [line], y»)
      let byWords = false;
      if (!isKey(key) && m) {
        const { label, colon } = clauseBefore(`${m[1]}${/:\s*(?:[_.…-]{2,})?\s*$/.test(seg.str) ? ':' : ''}`);
        const words = inlineKey(label, colon);
        if (isKey(words) && (blankAfter || (!blanksOnly && segs[i + 1] && segs[i + 1].x - seg.x2 - 8 >= MIN_GAP))) { key = words; byWords = label; }
      }
      // a labelled blank of something else («Matrícula: ____», «Concepto: ____»): a spot of free text, asked by its label in the chat
      const other = !isKey(key) && blankAfter && /\p{L}{2,}/u.test(m[1]) && !SIGN_LABEL.test(m[1]);
      if (other) key = TEXT_KEY;
      else if (!isKey(key)) return;
      const next = segs[i + 1];
      if (key === DATE_KEY && next && skip.has(next)) return;
      const size = seg.size;
      const extra = key === DATE_KEY ? { lang: dateLang(m[1]) } : {};
      const at = (x0, x1, base) => {
        const rect = { x: x0, y: base - DESCENT * size, w: x1 - x0, h: (ASCENT + DESCENT) * size };
        out.push({ ...spot('gap', key, rect, size, base), room: roomOf(rect, base, size, items, page), label: other ? m[1].trim() : normalize(byWords || m[1]), ...extra });
      };
      if (m[2]) {
        const trimmed = seg.str.replace(/\s+$/, '').length;
        const charW = seg.w / seg.str.length;
        return at(seg.x + (trimmed - m[2].length) * charW + 2, seg.x + trimmed * charW, seg.y);
      }
      if (next && FILLER.test(next.str)) return at(next.x, next.x2, seg.y);
      // a label under its line («_______ / Date», the foot of a signature block): the value goes on the line above
      const over = !other && lineOver(lines, seg);
      if (over) return at(over.x + 2, over.x2, over.y);
      if (blanksOnly || other) return;
      const x0 = seg.x2 + 4;
      const limit = next ? next.x - 4 : page.w - MARGIN;
      if (limit - x0 >= MIN_GAP) return at(x0, Math.min(limit, x0 + MAX_GAP), seg.y);
      if (byWords) return; // a title or a party is a label only with its blank on its line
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
    // a title or the end of a sentence as the label («D./Dª. [field] , DNI/NIE/Pasaporte [field]»)
    const byWords = label && !isKey(byLabel) ? inlineKey(clauseBefore(label.str).label, /:\s*$/.test(label.str)) : null;
    const key = isKey(byName) ? byName : isKey(byLabel) ? byLabel : isKey(byWords) && byWords !== DATE_KEY ? byWords : null;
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

/* Where the character i of a segment starts, in points from its left: in the text item it falls in (a placeholder in red is an item
   of its own), by the widths of the characters before it in that item. */
const offsetIn = (seg, i, measure) => {
  const part = seg.parts?.findLast(p => p.at <= i) ?? { at: 0, str: seg.str, x: seg.x, w: seg.w };
  const local = Math.min(i - part.at, part.str.length);
  const whole = measure?.(part.str, seg.size);
  return part.x - seg.x + (whole ? part.w * measure(part.str.slice(0, local), seg.size) / whole : part.w * local / part.str.length);
};

/* The blanks of a date in the text, one spot per part: «a __ de ____ de ____», «Fecha: __ / __ / 2026», «this __ day of ____», or «__ / __ / ____» at the start of a line.
   A date of something else («Fecha de nacimiento: __/__/____») and a date already written are no blanks. used: the segments that hold a date. */
function dateSpots(lines, measure) {
  const out = [];
  const used = new Set();
  for (const segs of lines) {
    const { seg, spans } = joinLine(segs);
    const text = plain(seg.str);
    for (const g of text.matchAll(DATE_GROUP)) {
      const lead = text.slice(0, g.index);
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
      for (const [a, b, s] of spans) if (a < g.index + g[0].length && b > g.index) used.add(s);
    }
  }
  return { spots: out, used };
}

/* A line as one segment, for the dates: its segments joined with a space, and a gap between two of them wider than a word's space
   written as a blank, where the blank is only room («En ____, a [room] de [room] de 20__», a form whose day and month are left as
   space). spans: [start, end, segment] of each segment in the joined text. */
const GAP_BLANK = '______';
function joinLine(segs) {
  if (segs.length === 1) return { seg: segs[0], spans: [[0, segs[0].str.length, segs[0]]] };
  let str = '';
  const parts = [];
  const spans = [];
  segs.forEach((s, k) => {
    if (k) {
      const gap = s.x - segs[k - 1].x2;
      str += ' ';
      if (gap >= Math.max(12, 1.2 * s.size)) {
        parts.push({ at: str.length, str: GAP_BLANK, x: segs[k - 1].x2 + 2, w: gap - 4 });
        str += `${GAP_BLANK} `;
      }
    }
    const start = str.length;
    for (const p of s.parts ?? [{ at: 0, str: s.str, x: s.x, w: s.w }]) parts.push({ ...p, at: start + p.at });
    str += s.str;
    spans.push([start, str.length, s]);
  });
  return { seg: { str, x: segs[0].x, x2: segs.at(-1).x2, w: segs.at(-1).x2 - segs[0].x, y: segs[0].y, size: segs[0].size, parts }, spans };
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
  const open = unwritten(lines);
  const free = s => !fields.some(f => overlaps(s, f)) && open(s);
  const clear = s => !crossesCell(s, cells) && !drawn.some(d => overlaps(s, d));
  const gaps = opts => [...gapSpots(lines, text, size, { ...opts, skip, measure }), ...placeholderSpots(lines, text, size, { skip, measure })].filter(clear);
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
    const live = (doc.fills?.[page.id] ?? []).filter(f => !underEdit(f, edits));
    const laid = lineLayouts(live, measure ?? ((t, size) => String(t).length * size * 0.5));
    laid.marks.forEach(m => add(page.id, m));
    for (const placed of live) {
      if (isBlank(placed.value)) continue;
      if (placed.line) {
        const at = laid.at[placed.id];
        if (at) add(page.id, { kind: 'text', x: at.x + 1, y: at.base, size: at.size, text: placed.value.trim() });
        continue;
      }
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

