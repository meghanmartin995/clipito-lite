/* The person's details asked in the ask box, one at a time, instead of a window: the question of each detail and the reading of what
   the person types, one detail or several in one message («Nombre Ana Ruiz, DNI 12345678Z, domicilio Calle Mayor 3»). Pure: no DOM. */
import { validId } from './service.js';

/* With nothing saved: one short question per detail, saying what it is for when it is not obvious. */
export const DETAIL_QUESTIONS = {
  name: '¿Tu nombre y apellidos?', dni: '¿Tu DNI o NIE?', address: '¿Tu dirección?',
  email: '¿Tu correo electrónico?', phone: '¿Tu teléfono?', iban: '¿Tu IBAN?',
};
/* With some saved: the one that is missing. */
export const DETAIL_MISSING = {
  name: '¿Cuál es tu nombre completo?', dni: '¿Cuál es tu DNI o NIE?', address: '¿Cuál es tu dirección?',
  email: '¿Cuál es tu correo?', phone: '¿Cuál es tu teléfono?', iban: '¿Cuál es tu IBAN?',
};
export const DETAIL_PROMPTS = {
  name: 'Escribe tu nombre y apellidos', dni: 'Escribe tu DNI o NIE', address: 'Escribe tu dirección', email: 'Escribe tu correo', phone: 'Escribe tu teléfono', iban: 'Escribe tu IBAN',
};
export const DETAIL_QUESTIONS_EN = {
  [DETAIL_QUESTIONS.name]: 'Your full name?', [DETAIL_QUESTIONS.dni]: 'Your DNI or NIE?', [DETAIL_QUESTIONS.address]: 'Your address?',
  [DETAIL_QUESTIONS.email]: 'Your email?', [DETAIL_QUESTIONS.phone]: 'Your phone?', [DETAIL_QUESTIONS.iban]: 'Your IBAN?',
  [DETAIL_MISSING.name]: "What's your full name?", [DETAIL_MISSING.dni]: "What's your DNI or NIE?",
  [DETAIL_MISSING.address]: 'Your address is missing. What is it?', [DETAIL_MISSING.email]: 'Your email is missing. What is it?',
  [DETAIL_MISSING.phone]: 'Your phone is missing. What is it?', [DETAIL_MISSING.iban]: 'Your IBAN is missing. What is it?',
  'Escribe tu nombre y apellidos': 'Type your full name', 'Escribe tu DNI o NIE': 'Type your DNI or NIE', 'Escribe tu dirección': 'Type your address', 'Escribe tu correo': 'Type your email', 'Escribe tu teléfono': 'Type your phone', 'Escribe tu IBAN': 'Type your IBAN',
};

const LABELS = [
  ['name', /\b(?:me llamo|mi nombre(?: completo)?(?: es)?|nombre(?: completo)?(?: es)?|my (?:full )?name is|(?:full )?name)(?![\p{L}])\s*:?\s*/giu],
  ['dni', /\b(?:mi |my )?(?:dni|nie|nif)(?:\s*\/\s*nie)?(?: es| is)?(?![\p{L}])\s*:?\s*/giu],
  ['address', /\b(?:mi )?(?:domicilio|direcci[oó]n)(?: es)?(?![\p{L}])\s*:?\s*|\bvivo en\s+|\b(?:my )?address(?: is)?(?![\p{L}])\s*:?\s*|\bi live (?:at|in)\s+/giu],
  ['email', /\b(?:mi |my )?(?:correo(?: electr[oó]nico)?|e-?mail)(?: es| is)?(?![\p{L}])\s*:?\s*/giu],
  ['phone', /\b(?:mi )?(?:tel[eé]fono|m[oó]vil)(?: es)?(?![\p{L}])\s*:?\s*|\b(?:my )?(?:phone|mobile)(?: number)?(?: is)?(?![\p{L}])\s*:?\s*/giu],
  ['iban', /\b(?:mi )?iban(?: es)?(?![\p{L}])\s*:?\s*/giu],
];
const ID = /\b([XYZxyz]?\d{7,8}[\s-]?[A-Za-z])\b/;
const EMAIL = /[^\s,;:<>()]+@[^\s,;:<>()]+\.[a-z]{2,}/i;
const IBAN = /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){4,7}(?:\s?[A-Z0-9]{1,4})?\b/i;
const PHONE = /(?:\+\d{2}\s?)?\d(?:[\s.-]?\d){8,11}/;
const STREET = /^(?:c\/|calle|avda?\.?|avenida|plaza|pza\.?|paseo|ronda|camino|carretera|ctra\.?|travesia|travesía|urb\.?|urbanizaci[oó]n|glorieta|pasaje)\b/i;
const ROLE = /\b(?:soy|como)\s+(?:el|la|los|las)?\s*([\p{L}]{4,})/iu;

const cleanId = value => value.toUpperCase().replace(/[\s-]/g, '');
// A value ends at a full stop that ends a sentence (not «C.» or «Avda.»), and loses its last comma or «y».
const tidy = value => {
  const stop = /(\p{L}{5,}|\d)\.\s+(?=[\p{Lu}¿¡])/u.exec(value);
  const cut = stop ? value.slice(0, stop.index + stop[1].length) : value;
  return cut.replace(/[\s,;:]+$/u, '').replace(/\s+y$/i, '').replace(/\.$/, '').trim();
};

/* A detail of one key read from a piece of text: { value } or { bad: true } (an id whose letter is wrong) or null. */
function readOne(key, text) {
  const t = text.trim();
  if (!t) return null;
  if (key === 'dni') {
    const m = ID.exec(t);
    if (!m) return null;
    const id = cleanId(m[1]);
    return validId(id) ? { value: id } : { bad: true };
  }
  if (key === 'email') {
    const m = EMAIL.exec(t);
    return m ? { value: m[0].replace(/[.]$/, '') } : null;
  }
  if (key === 'phone') {
    const m = PHONE.exec(t);
    return m ? { value: m[0].trim() } : null;
  }
  if (key === 'iban') {
    const m = IBAN.exec(t);
    return m ? { value: m[0].toUpperCase() } : null;
  }
  const value = tidy(t);
  return value ? { value } : null;
}

/* The role the person names for themselves: «soy el arrendatario» → 'arrendatario', or ''. */
export function roleIn(text) {
  return ROLE.exec(String(text ?? ''))?.[1]?.toLowerCase() ?? '';
}

/* The details named with their label in a text: { values: { key: value }, bad: [keys] }. «Nombre Ana, DNI 12345678Z, domicilio …» */
export function labeledDetails(text) {
  const source = String(text ?? '');
  const marks = [];
  for (const [key, re] of LABELS) {
    re.lastIndex = 0;
    for (let m = re.exec(source); m; m = re.exec(source)) marks.push({ key, start: m.index, end: m.index + m[0].length });
  }
  marks.sort((a, b) => a.start - b.start);
  const values = {};
  const bad = [];
  marks.forEach((mark, i) => {
    if (values[mark.key] || (i > 0 && mark.start < marks[i - 1].end)) return;
    const read = readOne(mark.key, source.slice(mark.end, marks[i + 1]?.start ?? source.length));
    if (read?.value) values[mark.key] = read.value;
    else if (read?.bad) bad.push(mark.key);
  });
  // a DNI or an email without its label still counts
  for (const key of ['dni', 'email']) {
    if (values[key] || bad.includes(key)) continue;
    const read = readOne(key, source);
    if (read?.value) values[key] = read.value;
  }
  return { values, bad };
}

const hasLabel = text => LABELS.some(([, re]) => { re.lastIndex = 0; return re.test(text); });

/* The answer to the question of one detail (current). With labels it reads every detail named; without, the pieces between commas
   go each where they fit (an id, an email, a phone, an IBAN, a street with its postcode and town) and the first piece left is the
   asked detail. Returns { values, bad: [keys] }. A question («¿…?») is no answer: nothing read. */
export function readDetails(text, current) {
  const source = String(text ?? '').trim();
  if (!source || /[?¿]/.test(source)) return { values: {}, bad: [] };
  if (hasLabel(source)) return labeledDetails(source);
  if (current === 'address') return { values: { address: tidy(source) }, bad: [] };
  const values = {};
  const bad = [];
  const rest = [];
  let street = null;
  for (const piece of source.split(/\s*[,;\n]\s*/).filter(Boolean)) {
    if (/^[XYZxyz]?\d{7,8}[\s-]?[A-Za-z]$/.test(piece)) {
      const id = readOne('dni', piece);
      if (id?.value) values.dni = id.value;
      else bad.push('dni');
    } else if (EMAIL.test(piece)) values.email = readOne('email', piece).value;
    else if (/^[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){4,}/i.test(piece)) values.iban = readOne('iban', piece).value;
    else if (/^(?:\+\d{2}\s?)?\d(?:[\s.-]?\d){8,11}$/.test(piece)) values.phone = piece;
    else if (street !== null) street.push(piece);
    else if (STREET.test(piece)) street = [piece];
    else rest.push(piece);
  }
  if (street) values.address = tidy(street.join(', '));
  if (!(current in values) && !bad.includes(current)) {
    const read = rest.length ? readOne(current, rest[0]) : null;
    if (read?.value) values[current] = read.value;
    else if (read?.bad || (rest.length && ['dni', 'email', 'phone', 'iban'].includes(current))) bad.push(current);
  }
  return { values, bad };
}

/* What each detail is called in the list of what a document needs, and in a sentence. */
export const DETAIL_ITEMS = { name: 'Nombre y apellidos', dni: 'DNI o NIE', address: 'Dirección', email: 'Correo electrónico', phone: 'Teléfono', iban: 'IBAN' };
export const DETAIL_YOUR = { name: 'tu nombre completo', dni: 'tu DNI o NIE', address: 'tu dirección', email: 'tu correo', phone: 'tu teléfono', iban: 'tu IBAN' };
const AND = list => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} y ${list.at(-1)}`);

/* One message for several details: a list from three, a sentence for two. */
export function askMany(keys) {
  if (keys.length >= 3) return `Para rellenarlo necesito:\n${keys.map(key => `· ${DETAIL_ITEMS[key]}`).join('\n')}\nPégalo todo junto, como lo tengas.`;
  return `Me falta ${AND(keys.map(key => DETAIL_YOUR[key]))}.\nEscríbelos juntos, como quieras.`;
}

/* «He puesto …»: what an answer gave, in the order of the document. */
export const putLine = (keys, values) => `Ya tengo ${AND(keys.map(key => values[key]))}.`;

const ANY_ID = /\b[XYZxyz]?\d{7,8}[\s-]?[A-Za-z]\b/;
const ANY_PHONE = /(?:\+34[\s.-]?)?\b[6789]\d{2}[\s.-]?\d{2,3}[\s.-]?\d{2,3}[\s.-]?\d{0,3}\b/;
const STREET_ANY = /\b(?:c\/|calle|avda?\.?|avenida|plaza|pza\.?|paseo|ronda|camino|carretera|ctra\.?|traves[ií]a|urb\.?|urbanizaci[oó]n|glorieta|pasaje|pol[ií]gono|barrio)\s/i;

/* Every detail in a text pasted as it comes: labelled or not, with commas, lines or nothing between them, in any order
   («meghan martin y6859680j calle del pez 14 3ºB 28012 madrid meghan@x.com 600123456»). Returns { values, bad }. */
export function readAll(text) {
  const source = String(text ?? '').trim();
  if (!source || /[?¿]\s*$/.test(source)) return { values: {}, bad: [] };
  if (hasLabel(source)) {
    const labelled = labeledDetails(source);
    if (Object.keys(labelled.values).length >= 2) return labelled;
  }
  const values = {};
  const bad = [];
  let rest = ` ${source.replace(/\s+/g, ' ')} `;
  const take = (key, re, read) => {
    const m = re.exec(rest);
    if (!m) return;
    const got = read(m[0]);
    if (got?.value) values[key] = got.value;
    else if (got?.bad) bad.push(key);
    rest = rest.replace(m[0], ' , ');
  };
  take('email', EMAIL, v => readOne('email', v));
  take('iban', IBAN, v => readOne('iban', v));
  take('dni', ANY_ID, v => readOne('dni', v));
  take('phone', ANY_PHONE, v => ({ value: v.trim() }));
  const pieces = rest.split(/\s*[,;\n]\s*/).map(p => p.trim()).filter(Boolean);
  const words = pieces.join(', ');
  const street = STREET_ANY.exec(words);
  if (street) {
    const before = words.slice(0, street.index).replace(/[\s,]+$/, '');
    values.address = tidy(words.slice(street.index).replace(/\s*,\s*,\s*/g, ', ').replace(/^[\s,]+|[\s,]+$/g, ''));
    if (/^[\p{L}][\p{L}' .-]+$/u.test(before.replace(/,/g, ' ').trim()) && before.trim().split(/\s+/).length >= 2) values.name = titleName(before.replace(/,/g, ' ').trim());
  } else {
    for (const piece of pieces) {
      if (!values.name && /^[\p{L}][\p{L}' .-]+$/u.test(piece) && piece.split(/\s+/).length >= 2) values.name = titleName(piece);
      else if (!values.address && /\d/.test(piece) && /\p{L}{3,}/u.test(piece)) values.address = tidy(piece);
    }
  }
  return { values, bad };
}

// «meghan martin» → «Meghan Martin»; a name typed with capitals stays as typed
const titleName = name => (name === name.toLowerCase() ? name.replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : name);
