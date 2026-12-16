/* Reads the details a person pasted (messy, any order, one or several people) into the fields a document needs.
   Step 1 is local and always runs: DNI/NIE/CIF, email, phone, IBAN, CP, dates, amounts by rule, then address, city and name by
   heuristics. Step 2, when an askApi is given, asks the model (POST /api/fields/answer, Haiku) for what the rules missed; local
   values of checked formats always win. No DOM; the only network is askApi.

   extractDatos(text, fields, { askApi, signal, mine, today, timeoutMs })
     fields: [{ id, label, party?, kind? }]   kind: name dni address cp city province email phone iban date amount other
     → { values: { [id]: string }, parties: { [party]: { name, dni, … } }, unknown: [id], warnings: [{ id?, kind, value, reason }] } */
import { validId } from './fieldmap.js';

export const KINDS = ['name', 'dni', 'address', 'cp', 'city', 'province', 'email', 'phone', 'iban', 'date', 'amount', 'other'];
export const AI_TIMEOUT_MS = 6000;
const AI_WINDOW = 600; // MAX_ANSWER_CHARS of the API
const AI_WINDOWS = 4;

/* ---------- text ---------- */

/* Lower case without accents, one character for each character, so positions in the folded text are positions in the text. */
export const fold = text => {
  let out = '';
  for (const c of String(text ?? '')) {
    const f = c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    out += f.length === c.length ? f : c;
  }
  return out;
};
const stem = word => {
  const w = fold(word);
  return w.length >= 5 ? w.replace(/(es|as|os|a|o|s)$/, '') : w;
};
const LINKS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'i', 'da', 'das', 'do', 'dos', 'van', 'von', 'di', 'el']);
const titleCase = text => String(text).toLowerCase().split(/(\s+|-)/)
  .map((w, i) => (i > 0 && LINKS.has(w) ? w : w.replace(/^(\p{L})/u, c => c.toUpperCase()).replace(/^(\p{L}')(\p{L})/u, (a, b, c) => b + c.toUpperCase())))
  .join('');

/* ---------- formats ---------- */

const CIF_LETTERS = 'JABCDEFGHI';
export function validCif(value) {
  const m = /^([ABCDEFGHJNPQRSUVW])(\d{7})([0-9A-J])$/.exec(String(value).toUpperCase().replace(/[\s.-]/g, ''));
  if (!m) return false;
  let sum = 0;
  [...m[2]].forEach((d, i) => {
    const n = Number(d);
    if (i % 2) sum += n;
    else { const x = n * 2; sum += Math.floor(x / 10) + (x % 10); }
  });
  const control = (10 - (sum % 10)) % 10;
  if ('KPQSNW'.includes(m[1])) return m[3] === CIF_LETTERS[control];
  if ('ABEH'.includes(m[1])) return m[3] === String(control);
  return m[3] === String(control) || m[3] === CIF_LETTERS[control];
}
export const validDni = value => validId(value) || validCif(value);

export function validIban(value) {
  const s = String(value).toUpperCase().replace(/[\s.-]/g, '');
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s) || (s.startsWith('ES') && s.length !== 24)) return false;
  const digits = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
export const formatIban = value => String(value).toUpperCase().replace(/[\s.-]/g, '').replace(/(.{4})(?=.)/g, '$1 ');
export const formatDni = value => String(value).toUpperCase().replace(/[\s.-]/g, '');
export function formatPhone(value) {
  const digits = String(value).replace(/[^\d+]/g, '');
  const es = /^(?:\+34|0034|34)?([6789]\d{8})$/.exec(digits);
  if (es) return es[1].replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3');
  return digits.startsWith('00') ? `+${digits.slice(2)}` : digits;
}
const pad = n => String(n).padStart(2, '0');
const realDate = (d, m, y) => { const t = new Date(y, m - 1, d); return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d; };
const dateText = date => `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
const money = n => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ','));
const parseMoney = text => {
  let t = String(text).replace(/\s/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(t)) t = t.replace(/,/g, '');
  else t = t.replace(',', '.');
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
export const PROVINCES = ['Álava', 'Albacete', 'Alicante', 'Almería', 'Ávila', 'Badajoz', 'Illes Balears', 'Barcelona', 'Burgos', 'Cáceres',
  'Cádiz', 'Castellón', 'Ciudad Real', 'Córdoba', 'A Coruña', 'Cuenca', 'Girona', 'Granada', 'Guadalajara', 'Gipuzkoa', 'Huelva', 'Huesca',
  'Jaén', 'León', 'Lleida', 'La Rioja', 'Lugo', 'Madrid', 'Málaga', 'Murcia', 'Navarra', 'Ourense', 'Asturias', 'Palencia', 'Las Palmas',
  'Pontevedra', 'Salamanca', 'Santa Cruz de Tenerife', 'Cantabria', 'Segovia', 'Sevilla', 'Soria', 'Tarragona', 'Teruel', 'Toledo', 'Valencia',
  'Valladolid', 'Bizkaia', 'Zamora', 'Zaragoza', 'Ceuta', 'Melilla'];
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MONTH_RE = '(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sept?|oct|nov|dic)\\.?';
const monthOf = word => { const w = word.slice(0, 3); return w === 'set' ? 9 : MONTHS.findIndex(m => m.startsWith(w)) + 1; };

/* A value of a kind in its tidy form, or null when it does not have the shape of the kind. */
export function normalizeValue(kind, value, { today = new Date() } = {}) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!text || text.length > 200) return null;
  switch (kind) {
    case 'dni': return validDni(text) ? formatDni(text) : null;
    case 'iban': return validIban(text) ? formatIban(text) : null;
    case 'email': return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(text) ? text.toLowerCase() : null;
    case 'phone': { const d = text.replace(/\D/g, ''); return d.length >= 9 && d.length <= 15 && /^[+\d\s().-]+$/.test(text) ? formatPhone(text) : null; }
    case 'cp': return /^(0[1-9]|[1-4]\d|5[0-2])\d{3}$/.test(text) ? text : null;
    case 'date': {
      const d = findDates(text, today)[0];
      return d ? d.value : null;
    }
    case 'amount': { const n = parseMoney(text.replace(/\s?(€|eur(os)?)$/i, '')); return n !== null && n >= 0 ? money(n) : null; }
    case 'name': return /^[\p{L}' .,&-]{2,80}$/u.test(text) && /\p{L}{2}/u.test(text) ? titleCase(text).replace(/\b(S\.?l\.?u?\.?|S\.?a\.?|Slu|Sl|Sa|Cb|C\.b\.)$/i, s => s.toUpperCase()) : null;
    case 'city': case 'province': return /^[\p{L}' .-]{2,60}$/u.test(text) ? titleCase(text) : null;
    default: return text;
  }
}

/* ---------- kinds of fields ---------- */

const KIND_WORDS = [
  ['email', /\b(e-?mail|correo)/],
  ['phone', /\b(telefono|tel|tlf|tfno|movil|phone|mobile|whatsapp)\b/],
  ['iban', /\b(iban|ccc|cuenta bancaria|numero de cuenta|cuenta|bank account)\b/],
  ['cp', /\b(c\.? ?p\.?|codigo postal|cod\.? postal|postal code|zip)(\b|$)/],
  ['province', /\bprovincia\b/],
  ['city', /\b(localidad|ciudad|municipio|poblacion|city|town)\b/],
  ['address', /\b(domicilio|direccion|address|residencia|calle)\b/],
  ['dni', /\b(dni|nie|nif|cif|pasaporte|documento de identidad|id number)\b/],
  ['date', /\b(fecha|date)\b/],
  ['amount', /\b(importe|precio|renta|fianza|cantidad|euros|total|cuota|alquiler|deposito|pago mensual|price|amount|rent|salario|sueldo)\b|€/],
  ['name', /\b(nombre|apellidos|name|razon social|denominacion)\b/],
];
export const kindOfLabel = label => KIND_WORDS.find(([, re]) => re.test(fold(label)))?.[0] ?? 'other';
const kindOf = field => (KINDS.includes(field.kind) ? field.kind : kindOfLabel(field.label));

/* ---------- parties ---------- */

const PARTY_GROUPS = [
  ['arrendador', 'propietario', 'casero', 'landlord', 'dueno', 'cedente'],
  ['arrendatario', 'inquilino', 'tenant', 'cesionario'],
  ['vendedor', 'transmitente', 'seller'],
  ['comprador', 'adquirente', 'buyer'],
  ['trabajador', 'empleado', 'employee'],
  ['empresa', 'empleador', 'employer'],
  ['prestamista'], ['prestatario'], ['fiador', 'avalista', 'garante'],
  ['huesped', 'guest'], ['anfitrion', 'host'], ['cliente', 'client'], ['proveedor', 'supplier'],
  ['representante'], ['solicitante'], ['titular'], ['contratante'], ['contratista'], ['autorizado'], ['autorizante'],
].map(group => group.map(stem));
const SKIP_PARTY_WORDS = new Set(['parte', 'datos', 'del', 'de', 'la', 'el', 'los', 'las', 'senor', 'senora', 'sr', 'sra']);
const MINE_RE = /\b(yo|soy|mis datos|los mios|mi nombre|mi parte)\b/g;

/* Stem → party for every party of the fields: the words of its name and their synonyms. */
function partyWords(parties) {
  const map = new Map();
  for (const party of parties) {
    for (const word of fold(party).split(/[^\p{L}]+/u).filter(w => w.length >= 4 && !SKIP_PARTY_WORDS.has(w))) {
      const s = stem(word);
      if (!map.has(s)) map.set(s, party);
      for (const syn of PARTY_GROUPS.find(g => g.includes(s)) ?? []) if (!map.has(syn)) map.set(syn, party);
    }
  }
  return map;
}

/* The text cut at the words that name a party: [{ party, start, end }]. A chunk starts at the beginning of its line or part
   («Nombre del inquilino: …» belongs to the tenant), when what comes before the party word there is a short label. */
function partyChunks(text, parties, mine) {
  const f = fold(text);
  const words = partyWords(parties);
  const marks = [];
  for (const m of f.matchAll(/\p{L}+/gu)) {
    const party = words.get(stem(m[0]));
    if (party) marks.push({ party, at: m.index, end: m.index + m[0].length });
  }
  if (mine) for (const m of f.matchAll(MINE_RE)) marks.push({ party: mine, at: m.index, end: m.index + m[0].length });
  marks.sort((a, b) => a.at - b.at);
  const starts = [];
  for (const mark of marks) {
    const before = f.slice(0, mark.at);
    const cut = Math.max(...['\n', ';', ',', '/', '|', '. '].map(sep => before.lastIndexOf(sep) + sep.length - 1));
    const head = before.slice(cut + 1);
    let start = head.length <= 30 && !/[\d@]/.test(head) ? cut + 1 : mark.at;
    const prev = starts.at(-1);
    if (prev && prev.party === mark.party) continue;
    if (prev && start < prev.markEnd) start = mark.at;
    starts.push({ party: mark.party, start, markAt: mark.at, markEnd: mark.end });
  }
  return starts.map((s, i) => ({ party: s.party, start: s.start, end: i + 1 < starts.length ? starts[i + 1].start : text.length, marks: [[s.markAt, s.markEnd]] }));
}

/* Without party words, two or more DNIs are two or more people: cut between them at the last line, «;», «/» or comma. */
function peopleChunks(text) {
  const ids = [...text.matchAll(/\b([XYZxyz]?\d{7,8}[-\s]?[A-Za-z]|[A-Za-z]\d{7}[0-9A-Ja-j])\b/g)].filter(m => validDni(m[1]));
  if (ids.length < 2) return null;
  const cuts = [0];
  for (let i = 1; i < ids.length; i++) {
    const from = ids[i - 1].index + ids[i - 1][0].length;
    const between = text.slice(from, ids[i].index);
    // the next person's name sits right before their DNI: cut at the last separator before it
    let at = -1;
    for (const sep of [/\n/g, /;/g, /\s\/\s|\|/g, /\s+y\s+/g, /,/g]) {
      const all = [...between.matchAll(sep)];
      if (all.length) { at = all.at(-1).index; break; }
    }
    cuts.push(from + (at >= 0 ? at : 0));
  }
  return cuts.map((c, i) => ({ start: c, end: i + 1 < cuts.length ? cuts[i + 1] : text.length }));
}

/* ---------- step 1: local reading ---------- */

/* The dates of a text with where they are: [{ value: 'dd/mm/yyyy', start, end }]. «hoy» and «mañana» count. */
export function findDates(text, today = new Date()) {
  const f = fold(text);
  const out = [];
  const taken = [];
  const free = (a, b) => !taken.some(([x, y]) => a < y && b > x);
  const add = (d, m, y, start, end) => {
    if (!free(start, end)) return;
    let year = y;
    if (year === null) {
      year = today.getFullYear();
      if (new Date(year, m - 1, d) < new Date(today.getFullYear(), today.getMonth(), today.getDate())) year += 1;
    } else if (year < 100) year += 2000;
    if (!realDate(d, m, year)) return;
    out.push({ value: `${pad(d)}/${pad(m)}/${year}`, start, end });
    taken.push([start, end]);
  };
  for (const m of f.matchAll(new RegExp(`\\b(\\d{1,2})\\s*(?:de\\s+)?${MONTH_RE}(?:\\s*(?:de|del|,)?\\s*(\\d{4}))?\\b`, 'g'))) {
    add(Number(m[1]), monthOf(m[2]), m[3] ? Number(m[3]) : null, m.index, m.index + m[0].length);
  }
  for (const m of f.matchAll(/(?<![\d/.,-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?![\d/]|[.,-]\d)/g)) {
    add(Number(m[1]), Number(m[2]), Number(m[3]), m.index, m.index + m[0].length);
  }
  for (const m of f.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(Number(m[3]), Number(m[2]), Number(m[1]), m.index, m.index + m[0].length);
  for (const m of f.matchAll(/\b(hoy|manana|pasado manana)\b/g)) {
    if (!free(m.index, m.index + m[0].length)) continue;
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + (m[1] === 'hoy' ? 0 : m[1] === 'manana' ? 1 : 2));
    out.push({ value: dateText(d), start: m.index, end: m.index + m[0].length });
    taken.push([m.index, m.index + m[0].length]);
  }
  return out.sort((a, b) => a.start - b.start);
}

const STREET = '(?:c\\/|c\\.\\s|cl\\.?\\s|calle|carrer|rua|avda\\.?|av\\.|avenida|avinguda|plaza|pza\\.?|pl\\.|placa|paseo|pso\\.?|passeig|p[º°]\\.?|camino|cami|ctra\\.?|carretera|ronda|travesia|trav\\.|urbanizacion|urb\\.|glorieta|pasaje|callejon|rambla|poligono|pol\\.|partida|lugar|barrio|bulevar|costanilla|cuesta)';
const ADDRESS_LEAD = /\b(?:vive en|vivo en|reside en|resido en|domiciliad[oa] en|con domicilio en|domicilio en|direccion:?|domicilio:?)\s*/g;
const KEY_RE = /(^|[\n,;|]|\s{2,})\s*([\p{L}][\p{L} .\/º°]{0,34}?)\s*:\s*/gu;
const NOT_NAME = new Set(['calle', 'avda', 'avenida', 'plaza', 'paseo', 'dni', 'nie', 'nif', 'cif', 'tel', 'tlf', 'telefono', 'movil', 'email', 'mail',
  'correo', 'iban', 'cuenta', 'fecha', 'hola', 'buenas', 'buenos', 'datos', 'nombre', 'apellidos', 'domicilio', 'direccion', 'cp', 'gracias', 'saludos',
  'renta', 'fianza', 'precio', 'importe', 'euros', 'eur', 'hoy', 'manana', 'aqui', 'te', 'os', 'le', 'les', 'mis', 'su', 'sus', 'mi', 'tu', 'es', 'son', 'soy',
  'firma', 'firmado', 'contrato', 'yo', 'vive', 'vivo', 'reside', 'con', 'en', 'paso', 'pasa', 'mando', 'envio', 'abajo', 'arriba', 'ok', 'vale', 'si', 'no',
  'pasaporte', 'provincia', 'localidad', 'ciudad', 'municipio', 'postal', 'codigo', 'whatsapp', 'adjunto', 'que', 'por', 'para', 'favor', 'este', 'esta',
  'piso', 'puerta', 'escalera', 'bajo', 'mes', 'mensual', 'mensuales', 'al', 'a', 'desde', 'hasta', 'inicio', 'fin', 'entrada', 'salida', 'nacimiento',
  'sl', 'sa', 'llamo', 'llama', 'se', 'me', 'trabaja', 'trabajo', 'nacio', 'naci', 'empieza', 'entra', 'otro', 'otra', 'tambien', 'ademas', 'casado', 'casada', 'soltero', 'soltera', 'mayor', 'edad', 'nacionalidad', 'espanola', 'espanol']);
const TITLES = /^(d|dna|don|dona|sr|sra|srta|senor|senora|mr|mrs|ms)\.?$/;
const NAME_SUFFIX = /^(s\.?l\.?u?\.?|s\.?a\.?|c\.?b\.?|s\.?c\.?|s\.?coop\.?)$/i;

/* Everything the rules find in one chunk: { found: { kind: [{ value, start, end, context }] }, keyed: [{ key, value }] }. */
function readChunk(raw, today) {
  const text = raw.normalize('NFC');
  const f = fold(text);
  const used = Array(text.length).fill(false);
  const found = {};
  const take = (kind, value, start, end, extra = {}) => {
    if (value == null) return;
    for (let i = start; i < end; i++) used[i] = true;
    (found[kind] ??= []).push({ value, start, end, ...extra });
  };
  const isFree = (a, b) => { for (let i = a; i < b; i++) if (used[i]) return false; return true; };
  const warnings = [];

  // «Clave: valor» pairs: their keys never become a name, and their values go to the field the key names
  const keyed = [];
  for (const m of text.matchAll(KEY_RE)) {
    const keyStart = m.index + m[1].length + (m[0].slice(m[1].length).length - m[0].slice(m[1].length).trimStart().length);
    const valueStart = m.index + m[0].length;
    const rest = text.slice(valueStart);
    const stop = rest.search(/\n|;|\|/);
    const next = [...rest.matchAll(KEY_RE)].find(k => k.index > 0);
    const end = valueStart + Math.min(stop >= 0 ? stop : rest.length, next ? next.index : rest.length);
    keyed.push({ key: m[2].trim(), kind: kindOfLabel(m[2]), value: text.slice(valueStart, end).replace(/[\s,.]+$/, '').trim(), start: keyStart, valueStart, end });
    for (let i = keyStart; i < valueStart; i++) used[i] = true;
  }

  for (const m of text.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi)) take('email', m[0].toLowerCase(), m.index, m.index + m[0].length);
  for (const m of text.matchAll(/\b([A-Z]{2}\d{2}(?:[\s-]?[A-Z0-9]){10,30})\b/gi)) {
    const candidate = m[1].replace(/[\s-]+$/, '');
    // the IBAN may run into the next words: the longest valid prefix in groups
    const compact = candidate.replace(/[\s-]/g, '');
    let best = null;
    for (let n = Math.min(compact.length, 34); n >= 15; n--) if (validIban(compact.slice(0, n))) { best = compact.slice(0, n); break; }
    if (!best) {
      if (/^es/i.test(compact) && compact.length >= 22) warnings.push({ kind: 'iban', value: formatIban(compact.slice(0, 24)), reason: 'checksum' });
      continue;
    }
    let len = 0; let count = 0;
    while (count < best.length) { if (/[A-Z0-9]/i.test(candidate[len])) count++; len++; }
    take('iban', formatIban(best), m.index, m.index + len);
  }
  for (const m of text.matchAll(/(?<![\w])((?:[XYZxyz][-\s]?)?\d{7,8}[-\s]?[A-Za-z]|[ABCDEFGHJNPQRSUVWabcdefghjnpqrsuvw][-\s]?\d{7}[0-9A-Ja-j])(?![\w])/g)) {
    if (!isFree(m.index, m.index + m[0].length)) continue;
    if (validDni(m[1])) take('dni', formatDni(m[1]), m.index, m.index + m[0].length);
    else if (/^[XYZxyz]?[-\s]?\d{7,8}[-\s]?[A-Za-z]$/.test(m[1])) { warnings.push({ kind: 'dni', value: formatDni(m[1]), reason: 'letter' }); for (let i = m.index; i < m.index + m[0].length; i++) used[i] = true; }
  }
  for (const m of f.matchAll(/(?:pasaporte|passport)\s*(?:n[ºo°]?\.?|num\.?|numero)?\s*:?\s*([a-z0-9]{6,12})\b/g)) {
    const at = m.index + m[0].length - m[1].length;
    if (isFree(at, at + m[1].length) && /\d/.test(m[1])) take('dni', m[1].toUpperCase(), at, at + m[1].length, { passport: true });
  }
  for (const m of text.matchAll(/(?<![\w+\d])((?:\+|00)\s?\d{1,3}[\s.-]?)?(\(?\d{2,3}\)?(?:[\s.-]?\d){6,9})(?![\d])/g)) {
    const all = m[0];
    const digits = all.replace(/\D/g, '');
    const start = m.index;
    if (!isFree(start, start + all.length)) continue;
    const local = m[2].replace(/\D/g, '');
    const spanish = /^[6789]\d{8}$/.test(local) && (!m[1] || /^(\+|00)\s?34/.test(m[1]));
    if (spanish || (m[1] && digits.length >= 10 && digits.length <= 15)) take('phone', spanish ? formatPhone(local) : `+${digits.replace(/^00/, '')}`, start, start + all.length);
  }
  for (const d of findDates(text, today)) if (isFree(d.start, d.end)) take('date', d.value, d.start, d.end, { context: f.slice(Math.max(0, d.start - 40), d.start) });
  const AMOUNT = /(?:(€|eur(?:os)?)\s*)?(?<![\d.,])(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d])\s*(€|eur(?:os)?\b|e\b)?/g;
  for (const m of f.matchAll(AMOUNT)) {
    if (!m[1] && !m[3]) continue;
    const at = m.index;
    if (!isFree(at, at + m[0].length)) continue;
    const n = parseMoney(m[2]);
    if (n !== null) take('amount', money(n), at, at + m[0].length, { context: f.slice(Math.max(0, at - 40), at) });
  }
  // a bare number after a money word: «renta 750», «fianza: 1500»
  for (const m of f.matchAll(/\b(renta|alquiler|fianza|deposito|precio|importe|cuota|total|pago|mensualidad|salario|sueldo)\b[^\d\n]{0,15}?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d/])/g)) {
    const at = m.index + m[0].length - m[2].length;
    if (!isFree(at, at + m[2].length)) continue;
    const n = parseMoney(m[2]);
    if (n !== null) take('amount', money(n), at, at + m[2].length, { context: f.slice(Math.max(0, at - 40), at) });
  }
  for (const m of text.matchAll(/(?<![\d.,])((?:0[1-9]|[1-4]\d|5[0-2])\d{3})(?![\d.,]\d|\d)/g)) {
    if (!isFree(m.index, m.index + 5)) continue;
    take('cp', m[1], m.index, m.index + 5);
    // the city follows the CP: «28013 Madrid», «28013, Madrid (Madrid)»
    const after = text.slice(m.index + 5);
    const c = /^[\s,.-]*([\p{L}][\p{L}' .-]{1,40}?)(?=\s*(?:[,;\n(|/]|$|\d|\s(?:tel|tlf|telefono|movil|email|correo|dni|nie|iban|y|con|mi|su|whatsapp)\b))/iu.exec(after);
    if (c) {
      const cityStart = m.index + 5 + c[0].length - c[1].length;
      const city = c[1].replace(/[\s.-]+$/, '');
      const words = city.split(/\s+/);
      if (words.length <= 5 && !NOT_NAME.has(fold(words[0]))) take('city', titleCase(city), cityStart, cityStart + city.length);
      const prov = /^\s*\(([\p{L} ]{2,30})\)/u.exec(after.slice(c[0].length));
      if (prov) { const ps = m.index + 5 + c[0].length + prov[0].indexOf(prov[1]); take('province', titleCase(prov[1]), ps, ps + prov[1].length); }
    }
  }

  // the address: from a street word or «vive en» / «domicilio:» to the CP, or to the end of its part
  const leads = [];
  for (const m of f.matchAll(new RegExp(`(?:^|[^\\p{L}])(${STREET})(?=\\s|\\d|\\p{L})`, 'gu'))) leads.push(m.index + m[0].length - m[1].length);
  for (const m of f.matchAll(ADDRESS_LEAD)) leads.push(m.index + m[0].length);
  for (const k of keyed) if (k.kind === 'address') leads.push(k.valueStart);
  for (const start of [...new Set(leads)].sort((a, b) => a - b)) {
    if (!isFree(start, start + 1) || found.address?.some(a => start >= a.start && start < a.end)) continue;
    let end = start;
    while (end < text.length && !used[end] && !/[\n;|]/.test(text[end])) end++;
    let piece = text.slice(start, end);
    piece = piece.replace(/\s+(?:y\s+)?(?:tel[eé]fono|tel|tlf|m[oó]vil|email|correo|dni|nie|iban|cp|c\.p\.)\b.*$/is, '').replace(/[\s,.(/-]+$/, '').replace(/\s+(?:en|y|con)$/i, '');
    if (!/\p{L}{2}/u.test(piece) || piece.length < 4) continue;
    take('address', tidyAddress(piece), start, start + piece.length);
  }

  // labelled values the rules above did not take
  for (const k of keyed) {
    if (!k.value || !isFree(k.valueStart, Math.min(k.end, k.valueStart + 1))) continue;
    if (k.kind === 'name') {
      const name = nameIn(k.value);
      if (name) take('name', name, k.valueStart, k.valueStart + k.value.length, { keyed: true });
    } else if (k.kind === 'city' || k.kind === 'province') {
      take(k.kind, titleCase(k.value), k.valueStart, k.valueStart + k.value.length, { keyed: true });
    }
  }

  // the name: the first run of two to six capitalised words left (or, failing that, of plain words in a short part)
  if (!found.name) {
    const work = [...text].map((c, i) => (used[i] ? '|' : c)).join('');
    const name = nameIn(work);
    if (name) {
      const at = work.indexOf(name.split(' ')[0]);
      take('name', name, Math.max(0, at), Math.max(0, at) + name.length);
    }
  }
  return { found, keyed, warnings, text };
}

function tidyAddress(piece) {
  return piece.replace(/\s+/g, ' ').trim().split(' ').map((w, i) => {
    const fw = fold(w);
    if (/^c\/?$/.test(fw) || fw === 'c/') return 'C/';
    if (/^c\/\p{L}/u.test(fw)) return `C/${titleCase(w.slice(2))}`;
    if (i > 0 && LINKS.has(fw)) return fw;
    if (/^\p{L}$/u.test(w)) return w.toUpperCase();
    if (/^[\p{L}'.-]+$/u.test(w) && (w === w.toLowerCase() || w === w.toUpperCase())) return titleCase(w);
    return w;
  }).join(' ').replace(/\s+,/g, ',');
}

/* A person's or company's name in a piece of text, Title Case, or null. */
export function nameIn(work) {
  const parts = String(work).split(/[,;:|\n()\/"“”«»\d<>[\]{}=+*#@!?¿¡]+|\s[-–]\s|(?<!\b\p{Lu})\.\s/u);
  const runOf = (words, capital) => {
    let best = [];
    let run = [];
    const end = () => {
      while (run.length && LINKS.has(fold(run.at(-1)))) run.pop();
      if (run.filter(w => !LINKS.has(fold(w))).length >= 2 && run.length > best.length && !best.length) best = run;
      run = [];
    };
    for (const word of words) {
      const w = word.replace(/^[.'’-]+|[.'’-]+$/g, m => (NAME_SUFFIX.test(word) ? m : ''));
      const fw = fold(w).replace(/\.$/, '');
      if (!run.length && TITLES.test(fw)) continue;
      if (run.length >= 2 && NAME_SUFFIX.test(w)) { run.push(w); continue; }
      const ok = /^[\p{L}][\p{L}'’.-]*$/u.test(w) && !NOT_NAME.has(fw) && w.length >= 2;
      if (run.length && LINKS.has(fw)) { run.push(fw); continue; }
      if (ok && (!capital || /^\p{Lu}/u.test(w))) { run.push(w); if (run.length >= 6) end(); } else end();
    }
    end();
    return best;
  };
  for (const part of parts) {
    const run = runOf(part.trim().split(/\s+/).filter(Boolean), true);
    if (run.length) return normalizeValue('name', run.join(' '));
  }
  // all in lower case: only the words after «soy», «me llamo», «nombre»… or right before a DNI or another detail
  const f = fold(work);
  const lower = [
    ...f.matchAll(/\b(?:soy|me llamo|se llama|llamad[oa]|a nombre de|nombre(?: y apellidos| completo)?)\s+((?:[\p{L}'’-]+\s*){2,6})/gu),
    ...f.matchAll(/(?:^|[,;\n.!?:])\s*((?:[\p{L}'’-]+\s+){1,5}[\p{L}'’-]+)\s*,?\s*(?:(?:con\s+)?(?:dni|nie|nif)\s*)?\|/gu),
  ].sort((a, b) => a.index - b.index);
  for (const m of lower) {
    const at = m.index + m[0].indexOf(m[1]);
    const run = runOf(String(work).slice(at, at + m[1].length).trim().split(/\s+/), false);
    if (run.length && run.length <= 5) return normalizeValue('name', run.join(' '));
  }
  return null;
}

/* ---------- filling ---------- */

const CONTEXT_SYNONYMS = {
  inicio: ['desde', 'del', 'empieza', 'comienza', 'a partir', 'entrada', 'inicio', 'entra'],
  fin: ['hasta', 'al', 'termina', 'acaba', 'salida', 'fin', 'final', 'vence'],
  firma: ['firma', 'firmamos', 'firmar', 'hoy'],
  nacimiento: ['nacio', 'nacimiento', 'nacid'],
  renta: ['renta', 'alquiler', 'mensual', 'al mes', 'mes'],
  fianza: ['fianza', 'deposito', 'garantia'],
};
const LABEL_SKIP = new Set(['fecha', 'de', 'del', 'la', 'el', 'importe', 'euros', 'en', 'y', 'los', 'las', 'numero', 'n', 'total']);

/* How well the words before a value fit a field's label: 0 when nothing of the label is there. */
function contextScore(field, context) {
  const words = fold(field.label).split(/[^\p{L}]+/u).filter(w => w.length >= 3 && !LABEL_SKIP.has(w));
  let score = 0;
  const near = context.slice(-25);
  for (const w of words) {
    const s = stem(w);
    if (context.includes(s)) score += 2;
    for (const [key, syns] of Object.entries(CONTEXT_SYNONYMS)) {
      if ((s.startsWith(stem(key)) || stem(key).startsWith(s)) && syns.some(x => new RegExp(`\\b${x}\\b`).test(near))) score += 1;
    }
  }
  return score;
}

/* Values for the fields of one scope from what the rules read in its chunk(s). */
function fillScope(fields, reads, values, warnings) {
  const firstOf = kind => reads.map(r => r.found[kind]?.[0]).find(Boolean);
  const hasKind = kind => fields.some(f => f.kind === kind);
  for (const field of fields) {
    if (values[field.id]) continue;
    // a key that names the field's own label: «Matrícula: 1234 ABC»
    const own = reads.flatMap(r => r.keyed).find(k => fold(k.key) === fold(field.label) || (fold(field.label).length >= 4 && fold(k.key).includes(fold(field.label))));
    if (own && own.value) {
      const value = normalizeValue(field.kind, own.value);
      if (value) { values[field.id] = value; continue; }
    }
    if (['date', 'amount'].includes(field.kind)) continue; // by context below
    if (field.kind === 'province') {
      const p = firstOf('province')?.value ?? (firstOf('cp') ? PROVINCES[Number(firstOf('cp').value.slice(0, 2)) - 1] : null);
      if (p) values[field.id] = p;
      continue;
    }
    if (field.kind === 'address') {
      const a = firstOf('address');
      if (!a) continue;
      let value = a.value;
      const cp = firstOf('cp')?.value;
      const city = firstOf('city')?.value;
      if (!hasKind('cp') && cp && !value.includes(cp)) value += `, ${cp}${!hasKind('city') && city ? ` ${city}` : ''}`;
      else if (!hasKind('city') && city && !fold(value).includes(fold(city))) value += `, ${city}`;
      values[field.id] = value;
      continue;
    }
    if (field.kind === 'other') continue;
    const item = firstOf(field.kind);
    if (item) values[field.id] = item.value;
  }
  for (const kind of ['date', 'amount']) {
    const open = fields.filter(f => f.kind === kind && !values[f.id]);
    const items = reads.flatMap(r => r.found[kind] ?? []);
    if (!open.length || !items.length) continue;
    const left = new Set(items.map((_, i) => i));
    const unmatched = [];
    for (const field of open) {
      let best = -1; let bestScore = 0;
      for (const i of left) { const s = contextScore(field, items[i].context ?? ''); if (s > bestScore) { bestScore = s; best = i; } }
      if (best >= 0) { values[field.id] = items[best].value; left.delete(best); } else unmatched.push(field);
    }
    const rest = [...left].sort((a, b) => a - b);
    const plain = unmatched.filter(f => !fold(f.label).split(/[^\p{L}]+/u).some(w => w.length >= 3 && !LABEL_SKIP.has(w)));
    // in order only when it cannot go wrong: as many values as fields, or fields that only say «Fecha» / «Importe»
    const target = unmatched.length === rest.length ? unmatched : plain.slice(0, rest.length);
    target.forEach((field, i) => { values[field.id] = items[rest[i]].value; });
  }
  for (const r of reads) {
    for (const w of r.warnings) {
      const field = fields.find(f => f.kind === w.kind && !values[f.id]);
      warnings.push(field ? { ...w, id: field.id } : w);
    }
  }
}

const recordOf = reads => {
  const record = {};
  for (const kind of ['name', 'dni', 'address', 'cp', 'city', 'province', 'email', 'phone', 'iban']) {
    const item = reads.map(r => r.found[kind]?.[0]).find(Boolean);
    if (item) record[kind] = item.value;
  }
  return record;
};

/* Step 1 only: what the rules read. Same result shape as extractDatos. */
export function extractLocal(text, fields, { mine = null, today = new Date() } = {}) {
  const raw = String(text ?? '').normalize('NFC');
  const list = (fields ?? []).map(f => ({ ...f, kind: kindOf(f) }));
  const values = {};
  const warnings = [];
  const parties = {};
  const named = [...new Set(list.map(f => f.party).filter(Boolean))];
  const scopes = new Map(); // party → [chunk text]
  if (named.length) {
    let chunks = partyChunks(raw, named, mine && named.includes(mine) ? mine : null);
    const firstStart = chunks[0]?.start ?? raw.length;
    const lead = raw.slice(0, firstStart);
    if (!chunks.length) {
      const people = peopleChunks(raw);
      if (people && named.length >= 2) chunks = people.slice(0, named.length).map((c, i) => ({ ...c, party: named[i] }));
      else chunks = [{ party: mine && named.includes(mine) ? mine : named[0], start: 0, end: raw.length }];
    } else if (/[\d@]/.test(lead)) {
      // details before the first party word belong to a party that is not named in the text: «yo» when it is free, else the first free one
      const free = named.filter(p => !chunks.some(c => c.party === p));
      const party = mine && free.includes(mine) ? mine : free[0];
      if (party) chunks.unshift({ party, start: 0, end: firstStart });
    }
    for (const c of chunks) {
      const part = raw.slice(c.start, c.end);
      (scopes.get(c.party) ?? scopes.set(c.party, []).get(c.party)).push(part);
    }
  }
  const readCache = new Map();
  const readOf = part => readCache.get(part) ?? readCache.set(part, readChunk(part, today)).get(part);
  for (const party of named) {
    const parts = scopes.get(party) ?? [];
    const reads = parts.map(readOf);
    fillScope(list.filter(f => f.party === party), reads, values, warnings);
    if (reads.length) parties[party] = recordOf(reads);
  }
  const whole = readOf(raw);
  fillScope(list.filter(f => !f.party), [whole], values, warnings);
  // dates and amounts a party field did not find in its own chunk may sit anywhere («renta 750 €» after the tenant's details)
  fillScope(list.filter(f => f.party && ['date', 'amount'].includes(f.kind) && !values[f.id]), [whole], values, []);
  const seen = new Set();
  const uniqueWarnings = warnings.filter(w => { const k = `${w.kind}:${w.value}`; if (seen.has(k)) return false; seen.add(k); return true; });
  return { values, parties, unknown: list.filter(f => !values[f.id]).map(f => f.id), warnings: uniqueWarnings };
}

/* ---------- step 2: the model ---------- */

const API_FIELD = { name: 'name', dni: 'dni', address: 'address', email: 'email', phone: 'phone', iban: 'iban', date: 'date', amount: 'price' };
const CHECKED = new Set(['dni', 'email', 'phone', 'iban', 'cp', 'date', 'amount']);

function windowsOf(text, size = AI_WINDOW) {
  const out = [];
  let rest = text.trim();
  while (rest && out.length < AI_WINDOWS) {
    if (rest.length <= size) { out.push(rest); break; }
    let cut = rest.lastIndexOf('\n', size);
    if (cut < size / 2) cut = rest.lastIndexOf(' ', size);
    if (cut < size / 2) cut = size;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return out;
}

/* True when most words of a value are in the text: the model never brings a name or an address that she did not paste. */
const inText = (value, folded) => {
  const words = fold(value).split(/[^\p{L}\d]+/u).filter(w => w.length >= 2);
  return words.length > 0 && words.filter(w => folded.includes(w)).length / words.length >= 0.6;
};

async function askModel(text, fields, { askApi, signal, timeoutMs, today }) {
  const ids = new Map(fields.map((f, i) => [`f${i}`, f]));
  const list = [...ids].map(([id, f]) => ({
    id,
    field: API_FIELD[f.kind] ?? 'text',
    label: `${f.label ?? ''}${f.party ? ` (${f.party})` : ''}`.slice(0, 200),
    question: '',
  }));
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal?.addEventListener?.('abort', stop, { once: true });
  let timer;
  const timeout = new Promise(resolve => { timer = setTimeout(() => { stop(); resolve(null); }, timeoutMs); });
  try {
    if (signal?.aborted) return {};
    const calls = windowsOf(text).map(part => Promise.resolve()
      .then(() => askApi(part, list, { signal: controller.signal }))
      .catch(() => null));
    const results = await Promise.race([Promise.all(calls), timeout, new Promise(resolve => controller.signal.addEventListener('abort', () => resolve(null), { once: true }))]);
    if (!results) return {};
    const out = {};
    const folded = fold(text);
    for (const result of results) {
      if (!result?.ok || !result.values) continue;
      for (const [id, raw] of Object.entries(result.values)) {
        const field = ids.get(id);
        if (!field || out[field.id]) continue;
        const value = normalizeValue(field.kind, raw, { today });
        if (!value) continue;
        if (['name', 'address', 'city', 'province'].includes(field.kind) && !inText(value, folded)) continue;
        out[field.id] = value;
      }
    }
    return out;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener?.('abort', stop);
  }
}

/* The details of a pasted text for the fields of a document. askApi(text, [{ id, field, label, question }], { signal }) resolves
   { ok, values: { id: value } }: in the app, (text, list) => fields.answer({ answer: text, fields: list, today }). */
export async function extractDatos(text, fields, { askApi = null, signal = null, mine = null, today = new Date(), timeoutMs = AI_TIMEOUT_MS } = {}) {
  const local = extractLocal(text, fields, { mine, today });
  const list = (fields ?? []).map(f => ({ ...f, kind: kindOf(f) }));
  if (!askApi || !String(text ?? '').trim() || signal?.aborted) return local;
  // the model is asked for what the rules missed, and for the names, addresses and free fields they guessed
  const asked = list.filter(f => !local.values[f.id] || !CHECKED.has(f.kind));
  if (!asked.length) return local;
  let ai = {};
  try {
    ai = await askModel(String(text), asked, { askApi, signal, timeoutMs, today });
  } catch {
    ai = {};
  }
  const values = { ...local.values };
  const from = {};
  for (const f of list) {
    if (!ai[f.id]) continue;
    if (CHECKED.has(f.kind) && values[f.id]) continue;
    if (values[f.id] !== ai[f.id]) from[f.id] = 'ai';
    values[f.id] = ai[f.id];
  }
  const parties = structuredClone(local.parties);
  for (const f of list) {
    if (f.party && values[f.id] && ['name', 'dni', 'address', 'cp', 'city', 'province', 'email', 'phone', 'iban'].includes(f.kind)) {
      (parties[f.party] ??= {})[f.kind] = values[f.id];
    }
  }
  const warnings = local.warnings.filter(w => !w.id || !values[w.id]);
  return { values, parties, unknown: list.filter(f => !values[f.id]).map(f => f.id), warnings, ...(Object.keys(from).length ? { from } : {}) };
}
