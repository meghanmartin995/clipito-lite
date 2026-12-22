/* The field map of a document (#224): whose each empty spot is (me, other_party, booking, skip), what goes in it, the questions
   that ask for it and the reading of the answers. No DOM and no network. */

export const FIELD_TYPES = ['name', 'dni', 'address', 'email', 'phone', 'iban', 'date', 'datetime', 'checkin', 'checkout', 'nights',
  'price', 'supplement', 'total', 'deposit', 'count', 'text'];
export const OWNERS = ['me', 'other_party', 'booking', 'skip'];
export const DETAIL_FIELDS = ['name', 'dni', 'address', 'email', 'phone', 'iban'];
export const CONTACT_FIELDS = ['name', 'dni', 'address', 'email', 'phone'];
/* Booking values that repeat from one booking to the next of the same document: they are kept per template. */
export const TEMPLATE_FIELDS = ['price', 'deposit', 'supplement'];
export const LOW_CONFIDENCE = 0.6;
export const MAP_VERSION = 1;

const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTHS_SHORT = MONTHS.map(m => m.slice(0, 3));
const ID_CHARS = /[^A-Za-z0-9:_.-]/g;

export const fold = text => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const isBlank = value => typeof value !== 'string' || !value.trim();

/* A short hash of a text (cyrb53, hex): the key of a document's template, and of its map in this browser. */
export function textHash(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
}

/* The lines of a page, top to bottom: [{ y, text }] from pdf.js items ({ str, x, y, size }). */
export function textLines(items) {
  const live = (items ?? []).filter(it => typeof it.str === 'string' && it.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of live) {
    const line = lines.find(l => Math.abs(l.y - it.y) <= 0.5 * (it.size || 10));
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines.map(l => ({ y: l.y, x: Math.min(...l.items.map(it => it.x)), text: l.items.sort((a, b) => a.x - b.x).map(it => it.str).join(' ').replace(/\s+/g, ' ').trim() }));
}

/* A line that reads like a section title: «2. FICHA PARTICULAR», «REUNIDOS», «PRIMERA. Objeto…», «III. Que…». */
const isHeading = text => {
  const t = text.trim();
  if (t.length < 4 || t.length > 120) return false;
  const letters = t.replace(/[^\p{L}]/gu, '');
  if (letters.length >= 4 && letters === letters.toUpperCase()) return true;
  return /^(\d{1,2}|[IVX]{1,4})\.\s+\p{Lu}/u.test(t) || /^(PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA)\b/.test(t);
};

/* The nearest title above y on the page, or ''. */
export function headingAbove(lines, y) {
  return lines.filter(l => l.y > y + 2 && isHeading(l.text)).sort((a, b) => a.y - b.y)[0]?.text ?? '';
}

/* The line that opens the part of the page a spot is in: the nearest short line above it with no blank on it, for a form that
   groups its blanks by person («De una parte, EL VENDEDOR:», «Datos del solicitante», «Persona autorizada», «Emisor»), or ''. */
export function sectionAbove(lines, y) {
  return lines.filter(l => l.y > y + 2 && !/[_…]{3,}|\.{4,}/.test(l.text) && l.text.length <= 80 && !/[.;,]$/.test(l.text.trim()))
    .sort((a, b) => a.y - b.y)[0]?.text ?? '';
}

/* The party a section names, in lower case: «De otra parte, EL TRABAJADOR O TRABAJADORA:» → «trabajador», «Datos del solicitante» →
   «solicitante», «Persona autorizada» → «persona autorizada», or ''. */
export function sectionRole(text) {
  const role = String(text ?? '').replace(/\([^)]*\)/g, '').trim()
    .replace(/^(y\s+)?de (una|otra) parte[,:]?\s*/i, '').replace(/^datos (del?|de la)\s+/i, '').replace(/^(el|la|los|las)\s+/i, '')
    .replace(/[:.\s]+$/, '').split(/\s+o\s+/i)[0].trim().toLowerCase();
  if (role.length < 3 || role.length > 40 || !/^[\p{L} ]+$/u.test(role) || fieldOfLabel(role) !== 'text') return '';
  // a party is named in a few words («Emisor», «Persona autorizada») or by the way contracts open its part
  const opens = /^((y\s+)?de (una|otra) parte|datos (del?|de la)|persona)\b/i.test(String(text).trim());
  return opens || role.split(' ').length <= 2 ? role : '';
}

/* The text right before a spot on its line: the label of a blank next to it. */
export function labelLeft(lines, spot) {
  const line = lines.find(l => Math.abs(l.y - (spot.base ?? spot.y)) <= Math.max(3, (spot.size ?? 10) * 0.6));
  return line ? line.text.replace(/[_.…\s]{2,}$/g, '').trim() : '';
}

const DETAIL_LABEL = { name: 'Nombre', dni: 'DNI / NIE', address: 'Domicilio', email: 'Correo', phone: 'Teléfono', iban: 'IBAN', date: 'Fecha' };
const overlapsY = (a, b) => a.y < b.y + b.h && b.y < a.y + a.h;

/* The spots the map reads, for each page ({ n, page, items, spots, blanks }): every blank of #223 (cells, boxes, blocks), the form
   fields and the gaps next to a label, without the gaps that lie on the row of a blank: a value never goes next to a label when the
   row has a value cell. Returns { spots: [{ id, page, kind, label, heading, x, y, w, h }], lookup: { id: { pageIndex, spot } } }. */
export function mapSpots(pages) {
  const spots = [];
  const lookup = {};
  pages.forEach(({ n, items, spots: keyed = [], blanks = [] }, pageIndex) => {
    const lines = textLines(items);
    const rows = blanks.filter(b => b.kind === 'cell' || b.kind === 'box' || b.kind === 'block');
    const gaps = keyed.filter(s => (s.kind === 'gap' || s.kind === 'field') && s.key !== 'check' && !rows.some(b => overlapsY(s, b)));
    for (const spot of [...rows, ...gaps]) {
      const id = `p${n}:${spot.id}`.replace(ID_CHARS, '_').slice(0, 80);
      if (lookup[id]) continue;
      const label = spot.label || labelLeft(lines, spot) || DETAIL_LABEL[spot.key] || '';
      lookup[id] = { pageIndex, spot };
      spots.push({ id, page: n, kind: spot.kind, label, heading: headingAbove(lines, spot.y + spot.h), section: sectionAbove(lines, spot.y + spot.h), x: spot.x, y: spot.y, w: spot.w, h: spot.h });
    }
  });
  return { spots, lookup };
}

/* The pages as the map reads them: [{ page, lines: [{ y, text }] }]; masked(text) hides the person's details. */
export const mapPages = (pages, masked = t => t) => pages.map(({ n, items }) => ({
  page: n, lines: textLines(items).slice(0, 200).map(l => ({ y: Math.round(l.y), text: masked(l.text).slice(0, 300) })),
}));

/* The most the map reads: the API takes 150 spots and a document of 24.000 characters (MAX_SPOTS, MAX_FIELD_DOCUMENT_CHARS), with
   the text it writes around each line and each spot. */
export const MAX_MAP_SPOTS = 150;
const MAX_MAP_CHARS = 21000;
const LINE_COST = 10;
const SPOT_COST = 200;

/* The pages and spots of a long document cut to what the map reads (a W-9 or a 20-page contract was refused whole): the first 150
   spots, their labels and titles shorter when they alone are too long, and of the lines, the ones nearest a spot first, in their
   order on the page. A document that fits goes as it is. */
export function fitForMap(pages, spots) {
  let sent = spots.slice(0, MAX_MAP_SPOTS);
  const spotChars = list => list.reduce((n, s) => n + SPOT_COST + (s.label?.length ?? 0) + (s.heading?.length ?? 0), 0);
  if (spotChars(sent) > MAX_MAP_CHARS / 2) sent = sent.map(s => ({ ...s, label: (s.label ?? '').slice(0, 60), heading: (s.heading ?? '').slice(0, 40) }));
  let room = MAX_MAP_CHARS - spotChars(sent);
  const all = pages.flatMap((p, pi) => p.lines.map((l, li) => ({ pi, li, cost: l.text.length + LINE_COST, far: Math.min(...sent.filter(s => s.page === p.page).map(s => Math.abs(l.y - (s.y + s.h / 2))), 1e6 + pi) })));
  if (all.reduce((n, l) => n + l.cost, 0) <= room) return { pages, spots: sent };
  const keep = new Set();
  for (const l of [...all].sort((a, b) => a.far - b.far)) {
    if (l.cost > room) continue;
    room -= l.cost;
    keep.add(`${l.pi}:${l.li}`);
  }
  return { pages: pages.map((p, pi) => ({ ...p, lines: p.lines.filter((_, li) => keep.has(`${pi}:${li}`)) })), spots: sent };
}

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* The text with each of the person's saved details as its {{key}} marker, longest first, case and spacing aside: the map reads
   which party is the person by them, never their values. */
export function maskText(text, details = {}) {
  return DETAIL_FIELDS.filter(key => !isBlank(details[key])).sort((a, b) => details[b].length - details[a].length)
    .reduce((out, key) => out.replace(new RegExp(details[key].trim().split(/\s+/).map(escapeRegExp).join('\\s+'), 'gi'), `{{${key}}}`), String(text ?? ''));
}

/* True when a text of the page holds the person's details or a number that identifies someone: the page image of the map hides it. */
export const hidesData = (text, details = {}) => {
  const t = String(text ?? '');
  return maskText(t, details) !== t || /\b[XYZxyz]?\d{7,8}[A-Za-z]\b/.test(t) || /[\w.+-]+@[\w-]+\.[\w.]+/.test(t)
    || /(?:\+?\d[\d ]{7,14}\d)/.test(t.replace(/\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/g, '')) || /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,}/.test(t);
};

/* ---------- rules: the map without AI ---------- */

const PARTY_WORDS = ['huésped', 'arrendatario', 'arrendataria', 'inquilino', 'inquilina', 'cliente', 'ocupante', 'comprador', 'compradora',
  'cesionario', 'cesionaria', 'viajero', 'viajera', 'alumno', 'alumna', 'paciente', 'trabajador', 'trabajadora', 'beneficiario', 'beneficiaria'];
const OWN_WORDS = ['solicitante', 'interesado', 'interesada', 'declarante', 'firmante', 'titular de la cuenta'];
const SKIP = /\b(firma|sello|registro|rta|referencia|n\.? ?de expediente|capacidad maxima)\b/;
const RULES = [
  ['skip', SKIP],
  ['supplement', /\bsuplementos?\b(?! pactado de)|\bllegada (entre|tardia)\b/],
  ['nights', /\bnoches\b/],
  ['price', /precio (por|cada|\/) ?noche|precio noche|tarifa (diaria|por noche)|precio diario/],
  ['deposit', /\b(deposito|fianza)\b/],
  ['total', /\b(precio|importe) total\b|\btotal final\b|\bimporte\b/],
  ['count', /\b(numero|n) (total )?de (huespedes|personas|ocupantes|viajeros)|\bhuespedes adultos\b|\bocupantes\b/],
  ['checkin', /\b(entrada|llegada|check ?in|fecha de inicio)\b/],
  ['checkout', /\b(salida|check ?out|fecha de fin|fecha de finalizacion)\b/],
  ['email', /\b(correo|e ?mail)\b/],
  ['phone', /\b(telefono|movil)\b/],
  ['iban', /\b(iban|cuenta bancaria)\b/],
  ['dni', /\b(dni|nie|nif|pasaporte|documento identificativo|documento de identidad)\b/],
  ['address', /\b(domicilio|direccion)\b/],
  ['name', /\b(nombre|apellidos|huesped principal)\b/],
  ['date', /\bfecha\b/],
];

/* The field a label names, by rules: one of FIELD_TYPES, 'skip', or 'text' when no rule says. */
export function fieldOfLabel(label) {
  const t = fold(label).replace(/[/()]+/g, ' ');
  for (const [field, rule] of RULES) if (rule.test(t)) return field;
  return 'text';
}

const partyIn = text => {
  const t = fold(text);
  return PARTY_WORDS.find(w => new RegExp(`\\b${fold(w)}s?\\b`).test(t)) ?? null;
};

/* A role as Spanish writes it: lower case, with its accent («huesped» from a label without accents or from the model is «huésped»). */
const ACCENTED = new Map(PARTY_WORDS.filter(w => fold(w) !== w).flatMap(w => [[fold(w), w], [`${fold(w)}es`, `${w}es`]]));
export const spanishRole = role => String(role ?? '').trim().toLowerCase().replace(/^(?:el|la|los|las|the)\s+(?=\S)/, '').split(/\s+/).map(w => ACCENTED.get(fold(w)) ?? w).join(' ');

const BOOKING = ['checkin', 'checkout', 'nights', 'price', 'supplement', 'total', 'deposit', 'count', 'date', 'datetime', 'text'];

/* The map by rules, for when the API is not there or fails: { parties, me, spots } like the API's. A detail next to a word of another
   party («Huésped», «Arrendatario») is theirs; a detail the person's labels name (a keyed spot) is the person's; dates, prices and
   free text are the booking's. Rules are less sure than the model: their confidence stays at 0.7 at most, and free text at 0.5. */
export function rulesMap(spots, keyedIds = new Map()) {
  const out = spots.map(s => {
    const key = keyedIds.get?.(s.id);
    // A spot whose label names a detail or today's date already (fill/service.js) keeps that field: the rules agree with Rellenar por mí.
    if (key === 'date') return { id: s.id, owner: 'me', party: null, field: 'date', question: '', formula: null, confidence: 0.7 };
    const field = DETAIL_FIELDS.includes(key) ? key : fieldOfLabel(s.label);
    const party = partyIn(`${s.label} ${s.heading}`);
    if (field === 'skip') return { id: s.id, owner: 'skip', party: null, field: 'text', question: '', formula: null, confidence: 0.6 };
    const own = OWN_WORDS.some(w => fold(s.label).includes(w));
    // A keyed detail stays the person's, as Rellenar por mí did before the map: the side question of #180 tells the parties apart.
    let owner = DETAIL_FIELDS.includes(key) ? 'me' : BOOKING.includes(field) ? 'booking' : party && !own ? 'other_party' : own ? 'me' : 'other_party';
    if (field === 'date' && keyedIds.has(s.id)) owner = 'me';
    return {
      id: s.id, owner, party: owner === 'other_party' ? party ?? 'otra parte' : null, field,
      question: '', formula: field === 'nights' ? 'nights' : field === 'total' ? 'total' : null,
      confidence: field === 'text' ? 0.5 : 0.7,
    };
  });
  // Without the API, a spot whose label names a detail stays the person's, as before the map. Another detail in a section where a spot names a party («Huésped principal») or that is a booking's section is that party's.
  out.forEach((entry, i) => {
    if (!DETAIL_FIELDS.includes(entry.field) || keyedIds.has(entry.id) || !(entry.owner === 'me' || entry.party === 'otra parte')) return;
    const sameSection = out.filter((other, j) => spots[j].heading === spots[i].heading && other.party && other.party !== 'otra parte');
    if (sameSection.length) Object.assign(entry, { owner: 'other_party', party: sameSection[0].party });
    else if (/\b(reserva|ficha|estancia|arrendatari|inquilin|huesped)/.test(fold(spots[i].heading))) Object.assign(entry, { owner: 'other_party', party: partyIn(spots[i].heading) ?? 'otra parte' });
  });
  // A form that groups its blanks by person («De una parte, EL VENDEDOR:» … «De otra parte, EL COMPRADOR:»): when the words of the
  // parties do not tell them apart, each section with a name or an ID is a party, and its blanks are that party's.
  const found = new Set(out.map(s => s.party).filter(p => p && p !== 'otra parte'));
  if (found.size < 2) {
    const roleOf = i => sectionRole(spots[i].section ?? '');
    const people = new Set(out.map((e, i) => (['name', 'dni'].includes(e.field) && e.owner !== 'skip' ? roleOf(i) : '')).filter(Boolean));
    if (people.size >= 2) {
      out.forEach((entry, i) => {
        const role = roleOf(i);
        if (!people.has(role) || entry.owner === 'skip') return;
        Object.assign(entry, { owner: 'other_party', party: role, confidence: Math.max(entry.confidence, LOW_CONFIDENCE) });
      });
    }
  }
  const parties = [...new Set(out.map(s => s.party).filter(Boolean))].map(role => ({ role, printed: false }));
  return { parties, me: null, spots: out };
}

/* The map to use: the API's entries where it gave one and the rules' for the rest. An AI entry whose field is a detail different from
   the one the label clearly names keeps the label's: a value never goes where its label says something else. */
export function mergeMap(ai, rules) {
  const byId = new Map((ai?.spots ?? []).map(s => [s.id, s]));
  const spots = rules.spots.map(r => {
    const a = byId.get(r.id);
    if (!a) return r;
    const clash = DETAIL_FIELDS.includes(a.field) && DETAIL_FIELDS.includes(r.field) && a.field !== r.field;
    return clash ? { ...a, field: r.field, confidence: Math.min(a.confidence, 0.5) } : a;
  });
  return stableMap({ parties: ai?.parties?.length ? ai.parties : rules.parties, me: ai?.me ?? null, spots });
}

/* The same map every time for the same document: roles in Spanish with their accents, each party once, in the order its first spot comes
   in the document (the model may list them in any order), and `me` as one of them. The questions then come out the same on every run. */
export function stableMap(map) {
  const spots = map.spots.map(s => (s.party ? { ...s, party: spanishRole(s.party) } : s));
  const first = role => { const i = spots.findIndex(s => s.party === role); return i < 0 ? spots.length : i; };
  const seen = new Set();
  const parties = (map.parties ?? []).map(p => ({ ...p, role: spanishRole(p.role) })).filter(p => p.role && !seen.has(p.role) && seen.add(p.role))
    .map((p, i) => ({ p, i })).sort((a, b) => first(a.p.role) - first(b.p.role) || a.p.role.localeCompare(b.p.role, 'es') || a.i - b.i).map(({ p }) => p);
  return { parties, me: map.me ? spanishRole(map.me) : null, spots };
}

/* The roles of the parties whose spots are still empty: the side question asks which of them is the person. */
export const openParties = map => [...new Set(map.spots.filter(s => s.owner === 'other_party' || s.owner === 'me').map(s => s.party).filter(Boolean))];

/* Owners once the person's side is known (side: a role of the map, or ''): spots of that party are the person's, the others are
   the other party's. Without a side, the map's own `me`. */
export function withSide(map, side, places = null) {
  const me = side ? spanishRole(side) : map.me; // a side kept before roles lost their article («la clienta») still matches
  if (!me) return places ? { ...map, spots: firstOfTwins(map.spots, places) } : map;
  const spots = map.spots.map(s => (s.owner === 'me' || s.owner === 'other_party') && s.party
    ? { ...s, owner: s.party === me ? 'me' : 'other_party' } : s);
  return { ...map, me, spots: places ? firstOfTwins(spots, places) : spots };
}

/* A party written twice in a row (two buyers: «D./D.ª ___, con DNI ___» twice under «PARTE COMPRADORA»; the rows «(1) [name] [e-mail]»
   to «(8)» of the tenants of a UK tenancy): the details go in the first
   set only; the next set close below it is another buyer's, left blank (skip). The same for each other party: two sellers are two people,
   and the second is not the first again. A set far from the last (a signature block, another page) is that party's again.
   places: { id: { page, y } } of the map's spots. */
const TWIN_GAP = 120;
export function firstOfTwins(entries, places) {
  const at = e => places[e.id];
  const groups = new Map();
  for (const e of entries) {
    const key = e.owner === 'me' ? 'me' : e.owner === 'other_party' ? `other:${e.party || ''}` : null;
    if (!key || !DETAIL_FIELDS.includes(e.field) || !at(e)) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(e);
  }
  const skip = new Set();
  for (const group of groups.values()) {
    const sets = group.sort((a, b) => at(a).page - at(b).page || at(b).y - at(a).y);
    const starts = sets.filter((e, i) => e.field === 'name' && sets.slice(i + 1, i + 3).some(x => (x.field === 'dni' || x.field === 'email') && at(x).page === at(e).page && at(e).y - at(x).y <= 40));
    starts.forEach((start, k) => {
      const prev = starts[k - 1];
      if (!prev || at(prev).page !== at(start).page || at(prev).y - at(start).y > TWIN_GAP) return;
      const next = starts[k + 1];
      for (const e of sets) {
        const p = at(e);
        if (p.page !== at(start).page || p.y > at(start).y + 2 || at(start).y - p.y > TWIN_GAP / 2) continue;
        if (next && p.page === at(next).page && p.y <= at(next).y + 2) continue;
        skip.add(e.id);
      }
    });
  }
  return skip.size ? entries.map(e => (skip.has(e.id) ? { ...e, owner: 'skip' } : e)) : entries;
}

/* True when the map names two or more parties, some with empty spots, and does not know which one the person is. */
export const needsSide = map => !map.me && map.parties.length >= 2 && map.spots.some(s => s.owner === 'other_party' && s.party);

/* ---------- values ---------- */

export const validId = value => {
  const id = String(value).toUpperCase().replace(/[\s-]/g, '');
  const m = id.match(/^([XYZ]?)(\d{7,8})([A-Z])$/);
  if (!m) return false;
  const n = Number(({ X: '0', Y: '1', Z: '2' }[m[1]] || '') + m[2]);
  return 'TRWAGMYFPDXBNJZSQVHLCKE'[n % 23] === m[3];
};

const DATE = /^\d{2}\/\d{2}\/\d{4}$/;
const MONEY = /^(?:\d{1,3}(?:\.\d{3})+|\d+)([.,]\d{1,2})?$/; // 90, 90,50, 5.445, 5.445,00

/* True when a value has the shape of its field (the same rule as value_fits of the API): a value never goes into a spot of another type. */
export function fits(field, value) {
  const text = String(value ?? '').trim();
  if (!text || text.length > 200 || /\{\{[^{}]*\}\}/.test(text)) return false;
  switch (field) {
    case 'date': case 'checkin': case 'checkout': return DATE.test(text) || /^\d{2}\/\d{2}\/\d{4} (a partir de las|antes de las|desde las|hasta las)? ?\d{1,2}:\d{2}( h)?$/.test(text);
    case 'datetime': return /^\d{2}\/\d{2}\/\d{4}/.test(text);
    case 'nights': return /^\d{1,3}$/.test(text) && Number(text) > 0;
    case 'price': case 'total': case 'deposit': return MONEY.test(text.replace(/\s?€$/, ''));
    case 'supplement': return true;
    case 'email': return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(text);
    case 'phone': return /^\+?[\d ]{9,16}$/.test(text);
    case 'dni': return /^[A-Za-z0-9 -]{5,20}$/.test(text);
    case 'iban': return /^[A-Z]{2}\d{2}[A-Z0-9 ]{10,32}$/i.test(text);
    case 'name': return /^[\p{L}' .-]{2,80}$/u.test(text);
    default: return true;
  }
}

const pad = n => String(n).padStart(2, '0');
const toDate = (d, m, y) => `${pad(d)}/${pad(m)}/${y}`;
const parseDate = text => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(text ?? '');
  return m ? new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]))) : null;
};
export const money = n => n.toFixed(2).replace('.', ',');
const amount = text => {
  const m = /(\d+(?:[.,]\d{1,2})?)/.exec(String(text ?? '').replace(/(\d)\.(?=\d{3}\b)/g, '$1'));
  return m ? Number(m[1].replace(',', '.')) : null;
};
const monthOf = word => {
  const w = fold(word).slice(0, 3);
  const i = MONTHS_SHORT.indexOf(w === 'set' ? 'sep' : w);
  return i >= 0 ? i + 1 : null;
};
/* The year of a day and month: this year, or the next one when that date has already gone by. */
const yearFor = (d, m, today) => {
  const y = today.getFullYear();
  const candidate = new Date(y, m - 1, d);
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return candidate < start ? y + 1 : y;
};

const MONTH_WORD = '(ene\\w*|feb\\w*|mar\\w*|abr\\w*|may\\w*|jun\\w*|jul\\w*|ago\\w*|sep\\w*|set\\w*|oct\\w*|nov\\w*|dic\\w*)';

/* English dates in the shape the Spanish rules read: «from 23 to 27 December» → «del 23 al 27 de diciembre», «December 3rd» → «3 de diciembre». */
const MONTHS_EN = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MONTHS_ES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const EN_MONTH = `(${MONTHS_EN.join('|')}|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\\.?`;
const esMonth = word => MONTHS_ES[MONTHS_EN.findIndex(m => m.startsWith(word.slice(0, 3)))];
const spanishDates = t => t
  .replace(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${EN_MONTH}\\b`, 'g'), (m, d, month) => `${d} de ${esMonth(month)}`)
  .replace(new RegExp(`\\b${EN_MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'g'), (m, month, d) => `${d} de ${esMonth(month)}`)
  .replace(/\bfrom (?:the )?(\d{1,2})(?:st|nd|rd|th)?\b/g, 'del $1').replace(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(?:to|until|till)\s+(?:the )?(\d{1,2})\b/g, '$1 al $2');

/* The dates in a text, in order: «del 23 al 27 de diciembre», «23/12 - 27/12/2027», «el 3 de enero de 2027». [{ value, at }] */
export function findDates(text, today = new Date()) {
  const t = spanishDates(fold(text));
  const out = [];
  const add = (d, m, y, at) => {
    if (!(d >= 1 && d <= 31 && m >= 1 && m <= 12)) return;
    const year = y ? (y < 100 ? 2000 + y : y) : yearFor(d, m, today);
    out.push({ value: toDate(d, m, year), at });
  };
  const range = new RegExp(`\\b(?:del?\\s+)?(\\d{1,2})(?:\\s+de\\s+${MONTH_WORD})?\\s+(?:al|a|hasta el|-)\\s+(\\d{1,2})\\s+de\\s+${MONTH_WORD}(?:\\s+(?:de\\s+)?(\\d{4}))?`, 'g');
  const taken = [];
  for (const m of t.matchAll(range)) {
    const m2 = monthOf(m[4]);
    const m1 = m[2] ? monthOf(m[2]) : m2;
    const y2 = m[5] ? Number(m[5]) : null;
    const d1 = Number(m[1]);
    const d2 = Number(m[3]);
    const y1 = y2 && m1 > m2 ? y2 - 1 : y2;
    const year1 = y1 ?? yearFor(d1, m1, today);
    add(d1, m1, year1, m.index);
    add(d2, m2, y2 ?? (m1 > m2 || (m1 === m2 && d2 < d1) ? year1 + 1 : year1), m.index + 1);
    taken.push([m.index, m.index + m[0].length]);
  }
  const free = i => !taken.some(([a, b]) => i >= a && i < b);
  for (const m of t.matchAll(new RegExp(`\\b(\\d{1,2})\\s+de\\s+${MONTH_WORD}(?:\\s+(?:de\\s+)?(\\d{4}))?`, 'g'))) {
    if (free(m.index)) add(Number(m[1]), monthOf(m[2]), m[3] ? Number(m[3]) : null, m.index);
  }
  for (const m of t.matchAll(/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/g)) {
    if (free(m.index) && !/\d[.,]\d{1,2}\s*(€|eur)/.test(t.slice(m.index, m.index + m[0].length + 4))) add(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : null, m.index);
  }
  // «entrada el 23 de diciembre y salida el 27»: a bare day after a date is in its month, or the next one when it is earlier.
  const sorted = out.sort((a, b) => a.at - b.at);
  if (sorted.length === 1) {
    const bare = /\b(?:salida|hasta|al|y el|sale)\s+(?:el\s+)?(\d{1,2})\b(?!\s*(?:de|\/|:|h\b|noches|personas|€|eur))/.exec(t.slice(sorted[0].at + 1));
    if (bare) {
      const [d, m, y] = sorted[0].value.split('/').map(Number);
      const day = Number(bare[1]);
      if (day >= 1 && day <= 31) sorted.push({ value: day > d ? toDate(day, m, y) : toDate(day, m === 12 ? 1 : m + 1, m === 12 ? y + 1 : y), at: sorted[0].at + 1 + bare.index });
    }
  }
  return sorted;
}

/* The times in a text: «a partir de las 16:00», «a las 11», «16h». ['16:00', '11:00'] */
export function findTimes(text) {
  const t = fold(text);
  return [...t.matchAll(/\b(?:a las|las|a partir de las|desde las|antes de las|hasta las)\s+(\d{1,2})(?::(\d{2}))?\s*h?\b|\b(\d{1,2}):(\d{2})\s*h?\b|\b(\d{1,2})\s*h\b/g)]
    .map(m => {
      const h = Number(m[1] ?? m[3] ?? m[5]);
      const min = m[2] ?? m[4] ?? '00';
      return h <= 24 ? `${pad(h)}:${min}` : null;
    }).filter(Boolean);
}

const title = text => text.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (all, sep, ch) => sep + ch.toUpperCase());
const FILLER = /^(?:(?:pues|vale|ok|si|sí|es|son|para|se llama|llamada|llamado|el|la|huesped|huésped|inquilin[oa]|arrendatari[oa]|cliente|nombre|principal)(?:\s+|\s*:\s*))+/i;
const NAME_PART = /^[\p{L}][\p{L}'-]*$/u;
const LINKS = new Set(['de', 'del', 'la', 'las', 'los', 'y']);
const STOPS = new Set(['dni', 'nie', 'pasaporte', 'noche', 'noches', 'euros', 'precio', 'entrada', 'salida', 'somos', 'adultos', 'ninos', 'menores', 'del', 'al', 'a', 'con', 'en', 'desde', 'hasta', 'telefono', 'correo', 'vive', 'domicilio', 'calle', 'avenida', 'avda', 'plaza', 'paseo', 'camino', 'ronda', 'carretera', 'urbanizacion']);

/* A person's name in an answer: a part between commas of two to five words, after «para», «es», «se llama»…, before a number, a date
   word or the next comma. */
export function findName(text) {
  const clean = String(text).replace(/\b[XYZxyz]?\d{7,8}[A-Za-z]\b/g, ',').replace(/[\w.+-]+@[\w.-]+/g, ',');
  for (const part of clean.split(/[,;\n]|\s+y\s+(?=\d)/)) {
    const words = part.trim().replace(FILLER, '').split(/\s+/).filter(Boolean);
    const cut = [];
    for (const w of words) {
      const f = fold(w);
      if (!cut.length && LINKS.has(f)) continue;
      if (!NAME_PART.test(w) || (STOPS.has(f) && !(LINKS.has(f) && cut.length))) break;
      cut.push(w);
    }
    while (cut.length && LINKS.has(fold(cut.at(-1)))) cut.pop();
    if (cut.length >= 2 && cut.length <= 6) return title(cut.join(' ')).replace(/\b(De|Del|La|Las|Los|Y)\b(?!$)/g, w => w.toLowerCase());
  }
  return null;
}

const ADDRESS = /\b((?:c\/|calle|avda\.?|avenida|plaza|pza\.?|paseo|camino|ronda|carretera|ctra\.?|urb\.?|urbanizacion|urbanización)\s[^,;]+(?:,\s*(?:\d{1,4}[^,;]*|\d{5}[^,;]*))?(?:,\s*\d{5}\s[^,;]+)?)/i;

/* Reads an answer by rules: { values: { id: value } } for the entries ({ id, field, label, owner }) it can answer. current: the ids the
   question asked for; a bare number or free text only answers them. */
export function parseAnswer(text, entries, { today = new Date(), current = [] } = {}) {
  const values = {};
  const raw = String(text ?? '').trim();
  const t = fold(raw);
  const open = field => entries.filter(e => e.field === field);
  const put = (entry, value) => { if (entry && values[entry.id] === undefined && fits(entry.field, value)) values[entry.id] = value; };
  const asked = entries.filter(e => current.includes(e.id));

  const ids = [...raw.matchAll(/\b([XYZxyz]?\d{7,8}[A-Za-z])\b/g)].map(m => m[1].toUpperCase()).filter(validId);
  const passport = /pasaporte\s*(?:n(?:º|o|um)?\.?\s*)?([A-Za-z0-9]{6,12})/i.exec(raw)?.[1];
  put(open('dni')[0], ids[0] ?? passport?.toUpperCase());
  put(open('email')[0], /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(raw)?.[0]);
  // an IBAN, typed in groups of four or all together: «ES91 2100 0418 4502 0005 1332»; its digits are never a phone
  const iban = /\b([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?)\b/i.exec(raw)?.[1];
  if (iban) put(open('iban')[0], iban.toUpperCase().replace(/\s+/g, ' '));
  const noIban = iban ? raw.replace(iban, ' ') : raw;
  const phone = [...noIban.matchAll(/(?:^|[^\d/])(\+?\d[\d ]{7,14}\d)(?![\d/])/g)].map(m => m[1].trim()).find(p => {
    const digits = p.replace(/\D/g, '');
    return digits.length >= 9 && digits.length <= 12 && !ids.some(id => id.includes(digits));
  });
  put(open('phone')[0], phone);
  if (open('name').length) put(open('name')[0], findName(raw));
  const address = ADDRESS.exec(raw)?.[1]?.trim();
  if (address) put(open('address')[0], address.replace(/\s+/g, ' '));

  // Dates: the first two are the stay's entry and exit when the document asks for them; a single one answers the date asked.
  const dates = findDates(raw, today).map(d => d.value);
  const times = findTimes(raw.replace(/\d{1,2}[/.-]\d{1,2}([/.-]\d{2,4})?/g, ''));
  const stay = [...open('checkin'), ...open('datetime')].slice(0, 1);
  const leave = open('checkout');
  const withTime = (entry, date, time) => {
    if (!time) return date;
    const label = fold(entry.label);
    return label.includes('a partir de') ? `${date} a partir de las ${time} h` : label.includes('antes de') ? `${date} antes de las ${time} h` : `${date} ${time}`;
  };
  if (dates.length >= 2 && stay.length && leave.length) {
    put(stay[0], withTime(stay[0], dates[0], times[0]));
    put(leave[0], withTime(leave[0], dates[1], times[1]));
  } else if (dates.length === 1) {
    const target = asked.find(e => ['date', 'checkin', 'checkout', 'datetime'].includes(e.field))
      ?? (open('date').length === 1 && !stay.length ? open('date')[0] : null);
    if (target) put(target, withTime(target, dates[0], times[0]));
  }
  const deadline = /\b(?:pago|pagar|limite|antes del)\b[^\d]{0,20}/.exec(t);
  if (deadline && dates.length) {
    const after = findDates(raw.slice(deadline.index), today)[0]?.value;
    if (after) put(open('date')[0], after);
  }

  const nights = /\b(\d{1,3})\s+(?:noches?|nights?)\b/.exec(t);
  if (nights) put(open('nights')[0], nights[1]);
  const perNight = /(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur(?:os)?)?\s*(?:(?:la|por|cada|\/|a la)\s*noche|(?:a|per|each|\/)\s*night)/.exec(t)
    ?? /(?:precio|tarifa)[^\d]{0,15}(\d+(?:[.,]\d{1,2})?)/.exec(t);
  if (perNight) put(open('price')[0], money(Number(perNight[1].replace(',', '.'))));
  const deposit = /(?:fianza|deposito|deposit)[^\d]{0,15}(\d+(?:[.,]\d{1,2})?)/.exec(t);
  if (deposit) put(open('deposit')[0], money(Number(deposit[1].replace(',', '.'))));
  const adults = /\b(\d{1,2})\s+adult(?:[oa]s?|s)?\b/.exec(t);
  const kids = /\b(\d{1,2})\s+(?:nin[oa]s?|menores?|bebes?|hij[oa]s?|child(?:ren)?|kids?|bab(?:y|ies))\b/.exec(t);
  const people = /\b(?:somos|para)\s+(\d{1,2})\b(?!\s*(?:de|noches|€|eur))|\b(\d{1,2})\s+(?:personas|huespedes|ocupantes|people|persons|guests)\b|\bwe(?: are|'re)\s+(\d{1,2})\b/.exec(t);
  const count = open('count')[0];
  if (count && (adults || kids || people)) {
    const a = adults ? Number(adults[1]) : kids ? 0 : Number(people[1] ?? people[2] ?? people[3]);
    const m = kids ? Number(kids[1]) : 0;
    put(count, /xa\b/.test(fold(count.label)) ? `${a}A + ${m}M = ${a + m}T` : String(a + m));
  }

  // What only the question asked can take: a bare number, a yes or no, or the whole answer as free text.
  for (const entry of asked) {
    if (values[entry.id] !== undefined) continue;
    if (['price', 'deposit', 'total'].includes(entry.field) && /^(?:\d{1,3}(?:\.\d{3})+|\d+)([.,]\d{1,2})?\s*(€|euros?)?$/.test(t)) put(entry, money(amount(t)));
    else if (entry.field === 'nights' && /^\d{1,3}$/.test(t)) put(entry, t);
    else if (entry.field === 'count' && /^\d{1,2}$/.test(t)) put(entry, t);
    else if (entry.field === 'supplement' && asked.length === 1) put(entry, /^(si|sí|vale|ok)\b/i.test(t) ? 'Sí' : /^no\b/.test(t) ? 'No' : raw);
    else if (entry.field === 'text' && asked.length === 1) put(entry, raw.charAt(0).toUpperCase() + raw.slice(1));
    else if (entry.field === 'address' && asked.length === 1 && raw.length > 5) put(entry, raw);
    else if (entry.field === 'name' && asked.length === 1) put(entry, findName(raw) ?? (fits('name', raw) && raw.split(/\s+/).length >= 2 ? title(raw) : undefined));
  }
  return { values };
}

/* Values that follow from others: the nights from the entry and exit dates, the stay's total from nights × price, and a final total
   that adds the supplements. Only empty entries are computed; { id: value }. */
export function derive(entries, values) {
  const get = field => entries.filter(e => e.field === field).map(e => values[e.id]).find(v => !isBlank(v));
  const out = {};
  const inDate = parseDate(get('checkin') ?? entries.filter(e => e.field === 'datetime').map(e => values[e.id]).find(Boolean));
  const outDate = parseDate(get('checkout'));
  let nights = Number(get('nights')) || null;
  if (inDate && outDate && outDate > inDate) {
    const n = Math.round((outDate - inDate) / 864e5);
    for (const e of entries.filter(x => x.field === 'nights' && isBlank(values[x.id]))) out[e.id] = String(n);
    nights ??= n;
  }
  const price = amount(get('price'));
  const supplements = entries.filter(e => e.field === 'supplement').map(e => values[e.id]).filter(v => !isBlank(v) && !/^(no|sí|si)$/i.test(v.trim()))
    .map(amount).filter(n => n !== null).reduce((a, b) => a + b, 0);
  const yes = entries.filter(e => e.field === 'supplement' && /^(sí|si)$/i.test((values[e.id] ?? '').trim())).map(e => amount(fold(e.label).replace(/\d{1,2}:\d{2}/g, ''))).filter(n => n !== null)
    .reduce((a, b) => a + b, 0);
  if (nights && price !== null) {
    const stay = nights * price;
    const totals = entries.filter(e => e.field === 'total');
    totals.forEach((e, i) => {
      if (!isBlank(values[e.id])) return;
      const final = /final|a pagar/.test(fold(e.label)) || (totals.length === 1 && (supplements || yes)) || i > 0;
      out[e.id] = money(final ? stay + supplements + yes : stay);
    });
  }
  return out;
}

/* ---------- questions ---------- */

const SHORT = { name: 'nombre', dni: 'DNI', address: 'domicilio', email: 'correo', phone: 'teléfono', iban: 'IBAN' };
const listOf = list => { const words = [...new Set(list)]; return words.length > 1 ? `${words.slice(0, -1).join(', ')} y ${words.at(-1)}` : words[0]; };
const article = role => (/(a|\bparte)$/.test(role) && !/(huesped|cliente|ocupante|paciente)$/.test(fold(role)) ? 'la' : 'el');

/* The entries still to ask: the other party's and the booking's without a value, not skipped, and the person's own when the map was
   not sure (they are asked instead of guessed). Derived fields are not asked while what they come from can still be answered. */
export function pendingEntries(entries, values, skipped = new Set()) {
  const has = field => entries.some(e => e.field === field);
  return entries.filter(e => {
    if (!isBlank(values[e.id]) || skipped.has(e.id) || e.owner === 'skip') return false;
    if (e.owner === 'me') return e.confidence < LOW_CONFIDENCE || !DETAIL_FIELDS.includes(e.field);
    if (e.field === 'nights' && (has('checkin') || has('datetime')) && has('checkout')) return false;
    if (e.field === 'total' && has('price')) return false;
    return true;
  });
}

/* The next question: { text, ids, group } for the first group of pending entries, in the order of the document. The other party's
   name and DNI go together («¿Quién es el huésped? (nombre y DNI)»), then their other details, the dates, the price and each other
   entry on its own, with the map's question. null when nothing is left. */
export function nextQuestion(entries, values, skipped = new Set()) {
  const pending = pendingEntries(entries, values, skipped);
  if (!pending.length) return null;
  const groupOf = e => {
    if (e.part) return `when:${e.run}`;
    if (e.owner === 'other_party' && ['name', 'dni'].includes(e.field)) return `who:${e.party ?? ''}`;
    if (e.owner === 'other_party' && DETAIL_FIELDS.includes(e.field)) return `contact:${e.party ?? ''}`;
    if (['checkin', 'checkout'].includes(e.field) || (e.field === 'datetime' && entries.some(x => x.field === 'checkout'))) return 'dates';
    return `one:${e.id}`;
  };
  const group = groupOf(pending[0]);
  const members = pending.filter(e => groupOf(e) === group);
  const role = members[0].party ? spanishRole(members[0].party) : 'la otra parte';
  const the = members[0].party ? `${article(role)} ${role}` : role;
  const ofThe = the.replace(/^el /, 'l ');
  let text;
  // a company has a NIF, not a DNI: «¿NIF de la empresa?»
  const short = e => (e.field === 'dni' && COMPANY.test(fold(role)) ? 'NIF' : SHORT[e.field]);
  // the blanks of someone who signs for a company or a studio («Actúa en su nombre D./Dña. ___, con DNI ___»): the question is about that person
  const signer = members.some(e => SIGNS_FOR.test(fold(`${e.label ?? ''} ${e.question ?? ''}`)));
  if (group.startsWith('who:') && signer) text = members.length > 1 ? `¿Quién firma por ${the}? (${listOf(members.map(e => SHORT[e.field]))})` : members[0].field === 'name' ? `¿Quién firma por ${the}?` : `¿DNI de quien firma por ${the}?`;
  else if (group.startsWith('who:')) text = members.length > 1 ? `¿Quién es ${the}? (${listOf(members.map(short))})` : members[0].field === 'name' ? `¿Quién es ${the}?` : `¿${short(members[0])} de${ofThe.startsWith('l ') ? ofThe : ` ${ofThe}`}?`;
  else if (group.startsWith('contact:')) text = `¿${listOf(members.map(short)).replace(/^./, c => c.toUpperCase())} de${ofThe.startsWith('l ') ? ofThe : ` ${ofThe}`}?`;
  else if (group.startsWith('when:')) text = String(members.find(e => e.question)?.question ?? '').replace(/^¿\s*(d[ií]a|mes|a[nñ]o)\b/i, '¿Fecha').replace(/^¿Fecha (?:de la |del |de )fecha\b/i, '¿Fecha').replace(/^(?!¿Fecha).*$/s, '¿Fecha?');
  else if (group === 'dates') text = members.length > 1 ? '¿Fechas de entrada y salida?' : members[0].field === 'checkout' ? '¿Fecha de salida?' : '¿Fecha de entrada?';
  // a price that is not a night's (the rent of a lease, the price of a sale) is asked with the map's words
  else if (members[0].field === 'price' && !/noche|night/i.test(`${members[0].label ?? ''} ${members[0].question ?? ''}`)) text = members[0].question || '¿Precio?';
  // an amount the document asks more than once (deposits A and B, the price and the rest) is asked with the map's words, never «¿Depósito?» three times
  else if (['total', 'deposit', 'count', 'nights'].includes(members[0].field) && members[0].question && entries.filter(e => e.field === members[0].field).length > 1) text = members[0].question;
  // a detail that is nobody's (the address of the flat being sold) is asked with the map's words, not as someone's «¿Domicilio?»
  else if (members[0].owner === 'booking' && DETAIL_FIELDS.includes(members[0].field) && members[0].question) text = members[0].question;
  else text = OWN_QUESTION.includes(members[0].field) ? members[0].question || defaultQuestion(members[0]) : defaultQuestion(members[0]);
  return { text, ids: members.map(e => e.id), group };
}

const COMPANY = /\b(empresa|sociedad|entidad|compania|company|employer|empleador|empleadora|asociacion|fundacion|ayuntamiento)\b/;
const SIGNS_FOR = /\b(en (su )?nombre|en representacion|representad|representante|actua|apoderad|on behalf|represent)/;

/* The fields whose question comes from the map: for the others the type says what to ask, the same words on every run. */
const OWN_QUESTION = ['text', 'date', 'datetime', 'supplement'];
const DEFAULT_QUESTIONS = {
  name: '¿Nombre y apellidos?', dni: '¿DNI, NIE o pasaporte?', address: '¿Domicilio?', email: '¿Correo electrónico?', phone: '¿Teléfono?',
  iban: '¿IBAN?', date: '¿Qué fecha?', datetime: '¿Qué fecha y hora?', checkin: '¿Fecha de entrada?', checkout: '¿Fecha de salida?',
  nights: '¿Cuántas noches?', price: '¿Precio por noche?', supplement: '¿Suplementos?', total: '¿Importe total?', deposit: '¿Depósito?',
  count: '¿Cuántas personas? (adultos y menores)',
};
/* The question for an entry without one from the map: the type's, or its label as a question. */
export function defaultQuestion(entry) {
  if (entry.field !== 'text') return DEFAULT_QUESTIONS[entry.field];
  const label = String(entry.label ?? '').replace(/[:.\s]+$/, '').trim();
  if (!label) return '¿Qué pongo aquí?';
  // words of a sentence before its blank («distribuidos en», «de la tesis doctoral titulada»): asked with the blank after them
  if (FRAGMENT.test(label)) return `¿Qué va en «${label.slice(-80)} …»?`;
  return `¿${label.charAt(0).toUpperCase()}${label.slice(1, 90)}?`;
}
const FRAGMENT = /^\p{Ll}|\s(?:en|de|del|la|el|los|las|a|al|con|por|para|que|y|o|su|sus|titulad[oa]|denominad[oa]|of|in|at|by|for|the|and|to|as|on)$/u;

/* The values one answer gives every entry of the question asked: an answer to «¿Domicilio, correo y teléfono?» that names one address
   fills every address the question asked for, so none of them is asked again. { id: value } for the empty ones. */
export function spreadAnswer(entries, asked, values) {
  const out = {};
  const members = entries.filter(e => asked.includes(e.id));
  for (const e of members) {
    if (!isBlank(values[e.id])) continue;
    const twin = members.find(o => o.field === e.field && o.party === e.party && !isBlank(values[o.id]));
    if (twin && e.field !== 'text') out[e.id] = values[twin.id];
  }
  return out;
}

/* The question about the person's side: «¿Eres el titular o el huésped?». */
export const sideQuestion = roles => `¿Eres ${listOf(roles.map(spanishRole).map(r => `${article(r)} ${r}`)).replace(/ y ([^,]+)$/, ' o $1')}?`;

/* ---------- contacts and templates ---------- */

/* The other party's details among the values, as a contact ({ name, dni, address, email, phone }), or null without a name or DNI. */
export function contactFrom(entries, values) {
  const contact = {};
  for (const e of entries) {
    if (e.owner !== 'other_party' || !CONTACT_FIELDS.includes(e.field) || isBlank(values[e.id]) || contact[e.field]) continue;
    contact[e.field] = values[e.id].trim();
  }
  return contact.name || contact.dni ? contact : null;
}

/* Values of a contact for the other party's empty entries that fit them. */
export function fillFromContact(entries, contact, values = {}) {
  const out = {};
  for (const e of entries) {
    if (e.owner !== 'other_party' || !isBlank(values[e.id]) || isBlank(contact?.[e.field])) continue;
    if (fits(e.field, contact[e.field])) out[e.id] = contact[e.field];
  }
  return out;
}

/* The contact an answer names: «rellénalo para Ana», «es para Ana López», or only «Ana López». The contact with the most words of the
   name, the latest one on a tie, or null. */
export function contactIn(text, contacts) {
  const t = fold(text).replace(/^(rellena(lo)?|ponlo|ponle|pon|es|son)\s+(para|a|de)?\s*/, '').replace(/^para\s+/, '').replace(/[.!?¿¡]/g, '').trim();
  if (!t || t.split(' ').length > 5) return null;
  const words = t.split(' ');
  const scored = contacts.map(c => {
    const name = fold(c.name).split(' ');
    const hits = words.filter(w => name.includes(w)).length;
    return { c, hits, all: hits === words.length };
  }).filter(s => s.all && s.hits).sort((a, b) => b.hits - a.hits || (b.c.savedAt ?? 0) - (a.c.savedAt ?? 0));
  return scored[0]?.c ?? null;
}

/* The values of a booking that repeat for this template: { price, deposit, supplement } from the entries with a value. */
export function templateFrom(entries, values) {
  const out = {};
  for (const e of entries) if (TEMPLATE_FIELDS.includes(e.field) && !isBlank(values[e.id]) && !out[e.field]) out[e.field] = values[e.id];
  return out;
}

/* Values for the empty booking entries of a template's saved values. */
export function fillFromTemplate(entries, saved, values = {}) {
  const out = {};
  for (const e of entries) {
    if (e.owner !== 'booking' || !TEMPLATE_FIELDS.includes(e.field) || !isBlank(values[e.id]) || isBlank(saved?.[e.field])) continue;
    if (fits(e.field, saved[e.field])) out[e.id] = saved[e.field];
  }
  return out;
}
