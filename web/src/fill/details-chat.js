/* The person's details asked in the ask box, one at a time, instead of a window: the question of each detail and the reading of what
   the person types, one detail or several in one message («Nombre Ana Ruiz, DNI 12345678Z, domicilio Calle Mayor 3»). Pure: no DOM. */
import { validId } from './service.js';

/* With nothing saved: one short question per detail, saying what it is for when it is not obvious. */
export const DETAIL_QUESTIONS = {
  name: '¿Cómo te llamas? (nombre y apellidos)', dni: '¿Tu DNI o NIE?', address: '¿Tu dirección? (calle, número y ciudad)',
  email: '¿Tu correo electrónico?', phone: '¿Tu teléfono?', iban: '¿Tu IBAN? (la cuenta para los pagos)',
};
/* With some saved: the one that is missing. */
export const DETAIL_MISSING = {
  name: 'Falta tu nombre completo. ¿Cuál es?', dni: 'Falta tu DNI o NIE. ¿Cuál es?', address: 'Falta tu dirección. ¿Cuál es?',
  email: 'Falta tu correo. ¿Cuál es?', phone: 'Falta tu teléfono. ¿Cuál es?', iban: 'Falta tu IBAN. ¿Cuál es?',
};
export const DETAIL_PROMPTS = {
  name: 'Nombre y apellidos', dni: 'DNI o NIE', address: 'Calle, número y ciudad', email: 'nombre@correo.es', phone: 'Tu teléfono', iban: 'ES00 0000 0000 …',
};
export const DETAIL_QUESTIONS_EN = {
  [DETAIL_QUESTIONS.name]: "What's your name? (first and last)", [DETAIL_QUESTIONS.dni]: 'Your DNI or NIE?', [DETAIL_QUESTIONS.address]: 'Your address? (street, number and city)',
  [DETAIL_QUESTIONS.email]: 'Your email?', [DETAIL_QUESTIONS.phone]: 'Your phone?', [DETAIL_QUESTIONS.iban]: 'Your IBAN? (the account for payments)',
  [DETAIL_MISSING.name]: 'Your full name is missing. What is it?', [DETAIL_MISSING.dni]: 'Your DNI or NIE is missing. What is it?',
  [DETAIL_MISSING.address]: 'Your address is missing. What is it?', [DETAIL_MISSING.email]: 'Your email is missing. What is it?',
  [DETAIL_MISSING.phone]: 'Your phone is missing. What is it?', [DETAIL_MISSING.iban]: 'Your IBAN is missing. What is it?',
  'Nombre y apellidos': 'First and last name', 'DNI o NIE': 'DNI or NIE', 'Calle, número y ciudad': 'Street, number and city', 'Tu teléfono': 'Your phone',
};

const LABELS = [
  ['name', /\b(?:me llamo|mi nombre(?: completo)?(?: es)?|nombre(?: completo)?(?: es)?)(?![\p{L}])\s*:?\s*/giu],
  ['dni', /\b(?:mi )?(?:dni|nie|nif)(?:\s*\/\s*nie)?(?: es)?(?![\p{L}])\s*:?\s*/giu],
  ['address', /\b(?:mi )?(?:domicilio|direcci[oó]n)(?: es)?(?![\p{L}])\s*:?\s*|\bvivo en\s+/giu],
  ['email', /\b(?:mi )?(?:correo(?: electr[oó]nico)?|e-?mail)(?: es)?(?![\p{L}])\s*:?\s*/giu],
  ['phone', /\b(?:mi )?(?:tel[eé]fono|m[oó]vil)(?: es)?(?![\p{L}])\s*:?\s*/giu],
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
