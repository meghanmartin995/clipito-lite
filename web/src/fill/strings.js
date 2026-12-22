import { DETAIL_QUESTIONS_EN } from './details-chat.js';
/* Spanish texts of this module; the ones that exist in the prototype are not repeated here. */
export const NOTHING_TO_FILL = 'No hay nada que rellenar';
export const NOT_FOUND = 'No aparece en el documento';
export const NOT_REPLACED = 'No encuentro ese texto. No he cambiado nada.';
export const NOT_SAVED = 'No se han guardado en este navegador';
export const NOT_DELETED = 'No se ha podido borrar en el servidor';
export const FORGOTTEN = 'Datos olvidados en este navegador';
export const SAVED = 'Datos guardados en este navegador';
export const CHANGED_ALSO = 'Datos cambiados también en este documento';
export const DATE_PUT = 'Fecha puesta';
/* A value too long for its blank or field: the notice after filling or changing details names the detail, and its button
   takes the person to that blank; the title of the spot. */
const TOO_LONG_OF = {
  name: 'El nombre no cabe entero', dni: 'El DNI/NIE no cabe entero', address: 'La dirección no cabe entera', email: 'El correo no cabe entero',
  phone: 'El teléfono no cabe entero', iban: 'El IBAN no cabe entero', date: 'La fecha no cabe entera',
};
const TOO_LONG_OF_EN = {
  name: "The name doesn't fit", dni: "The DNI/NIE doesn't fit", address: "The address doesn't fit", email: "The email doesn't fit",
  phone: "The phone doesn't fit", iban: "The IBAN doesn't fit", date: "The date doesn't fit",
};
const TOO_LONG = 'Un dato no cabe entero';
export const tooLongText = key => TOO_LONG_OF[key] ?? TOO_LONG;
export const filledTooLong = key => `Rellenado. ${tooLongText(key)}.`;
export const GO_TO_CUT = 'Editar';
export const TOO_LONG_TITLE = 'No cabe entero';
/* Olvidar asks this before deleting. */
export const FORGET_QUESTION = '¿Borrar tus datos, archivos y envíos de este navegador y del servidor?';

/* The guided fill (#224): buttons and lines of the ask box. */
export const GUIDE_FILLED = 'Rellenado';
export const DETAILS_WILL_USE = 'Voy a usar';
export const DETAILS_OK = '¿Vale?';
export const DETAILS_LEAVE = 'Terminar';
export const DETAILS_ONE = 'Uno a uno';
export const DETAILS_PASTE = 'Pega o escribe tus datos';
export const DETAILS_PASTE_HINT = 'También puedes pegar todos los datos juntos.';
export const SAVE_ASK = '¿Lo guardo para la próxima vez?';
export const SAVE_YES = 'Guardar';
export const SAVE_NO = 'No';
export const EMAIL_WRONG = 'A ese correo le falta algo (nombre@dominio.es). Si está bien, escríbelo otra vez.';
export const DETAILS_USE = 'Usar';
export const DETAILS_CHANGE = 'Cambiar';
export const DETAILS_KEEP = 'Dejar';
export const ID_WRONG = 'La letra no coincide. Si está bien, pulsa «Está bien»; si no, escríbelo otra vez.';
export const GUIDE_SKIP = 'Saltar';
export const GUIDE_STOP = 'Parar';
export const GUIDE_YES = 'Sí';
export const GUIDE_OTHER = 'Otra persona';
export const GUIDE_DONE = 'Rellenado.';
/* the date blanks: asked, never filled silently */
export const DATE_ASK = '¿Pongo la fecha de hoy?';
export const DATE_WHICH = '¿Qué fecha pongo?';
export const DATE_YES = 'Sí';
export const DATE_OTHER = 'Otra fecha';
export const DATE_BAD = 'Escríbela como 20/01/2027.';
export const DATE_PROMPT = 'Escribe la fecha';
/* the details she skipped, said under «Rellenado.»: «He dejado el IBAN en blanco.» */
const BLANK_NAMES = { name: 'el nombre', dni: 'el DNI', address: 'la dirección', email: 'el correo', phone: 'el teléfono', iban: 'el IBAN', date: 'la fecha' };
export const leftBlank = keys => {
  const names = keys.map(key => BLANK_NAMES[key]).filter(Boolean);
  if (!names.length) return '';
  return `He dejado ${names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names.at(-1)}` : names[0]} en blanco.`;
};
export const GUIDE_STOPPED = 'Vale, lo dejo aquí.';
export const GUIDE_NOT_UNDERSTOOD = 'No lo he entendido.';
export const guideFor = name => `¿Es para ${name}?`;
export const GUIDE_CONTACT_SAVED = name => `${name} queda en Contactos.`;
export const CONTACTS_TITLE = 'Contactos';
export const CONTACTS_EMPTY = 'Sin contactos';
export const CONTACT_FORGET = 'Quitar';

/* New messages: Spanish text -> English text, merged into the prototype dictionary. */
export const FILL_EN = {
  [NOT_REPLACED]: "I can't find that text. Nothing changed.",
  [NOT_SAVED]: 'They were not saved in this browser',
  [NOT_DELETED]: 'They could not be deleted on the server',
  [DATE_PUT]: 'Date added',
  [TOO_LONG]: "One detail doesn't fit",
  [`Rellenado. ${TOO_LONG}.`]: "Filled. One detail doesn't fit.",
  ...Object.fromEntries(Object.keys(TOO_LONG_OF).flatMap(key => [
    [TOO_LONG_OF[key], TOO_LONG_OF_EN[key]], [`Rellenado. ${TOO_LONG_OF[key]}.`, `Filled. ${TOO_LONG_OF_EN[key]}.`],
  ])),
  [GO_TO_CUT]: 'Edit',
  [TOO_LONG_TITLE]: "Doesn't fit",
  [FORGET_QUESTION]: 'Delete your details, files and sends from this browser and the server?',
  Privacidad: 'Privacy',
  'Leyendo el documento…': 'Reading the document…',
  [GUIDE_SKIP]: 'Skip',
  [DETAILS_WILL_USE]: "I'll use",
  [DETAILS_OK]: 'OK?',
  [DETAILS_LEAVE]: 'Leave it there',
  [DETAILS_ONE]: 'One by one',
  [DETAILS_PASTE]: 'Paste or type your details',
  [DETAILS_PASTE_HINT]: 'You can also paste all the details at once.',
  [SAVE_ASK]: 'Save it for next time?',
  [SAVE_YES]: 'Save',
  [EMAIL_WRONG]: "That email looks incomplete (name@domain.com). If it's right, type it again.",
  [DETAILS_USE]: 'Use',
  [DETAILS_KEEP]: 'Keep',
  [ID_WRONG]: "The letter doesn't match. If it's right, press «It's right»; if not, type it again.",
  'Está bien': "It's right",
  [GUIDE_YES]: 'Yes',
  [DATE_ASK]: "Add today's date?",
  [DATE_WHICH]: 'Which date?',
  [DATE_OTHER]: 'Another date',
  [DATE_BAD]: 'Type it like 20/01/2027.',
  [DATE_PROMPT]: 'Type the date',
  Hoy: 'Today',
  'Responde sí o no': 'Answer yes or no',
  'Para rellenarlo necesito:': 'To fill it in I need:',
  'Pégalo todo junto, como lo tengas.': 'Paste it all together, however you have it.',
  'Escríbelos juntos, como quieras.': 'Type them together, however you like.',
  '· Nombre y apellidos': '· Full name', '· DNI o NIE': '· DNI or NIE', '· Dirección': '· Address', '· Correo electrónico': '· Email',
  '· Teléfono': '· Phone', '· IBAN': '· IBAN',
  'Nombre y apellidos': 'Full name', 'DNI o NIE': 'DNI or NIE', 'Correo electrónico': 'Email',
  ...DETAIL_QUESTIONS_EN,
  [GUIDE_STOP]: 'Stop',
  [GUIDE_OTHER]: 'Someone else',
  [GUIDE_DONE]: 'Filled in.',
  [GUIDE_STOPPED]: "OK, I'll stop here.",
  [GUIDE_NOT_UNDERSTOOD]: "I didn't get that.",
  [CONTACTS_TITLE]: 'Contacts',
  [CONTACTS_EMPTY]: 'No contacts',
  [CONTACT_FORGET]: 'Remove',
};

/* The chat in English (chat-lang.js): the lines of the fill that carry a name, a value or a role, as [pattern, replacement]
   for the prototype's translator. Roles and fields the document names are said in English when known. */
const ROLE_EN = {
  arrendatario: 'tenant', arrendataria: 'tenant', inquilino: 'tenant', inquilina: 'tenant', arrendador: 'landlord', arrendadora: 'landlord',
  propietario: 'owner', propietaria: 'owner', huésped: 'guest', huesped: 'guest', comprador: 'buyer', compradora: 'buyer', vendedor: 'seller',
  vendedora: 'seller', cliente: 'client', trabajador: 'employee', trabajadora: 'employee', empresa: 'company', titular: 'holder',
  proveedor: 'supplier', proveedora: 'supplier', 'otra parte': 'other party', profesional: 'professional', ocupante: 'occupant', paciente: 'patient',
};
const roleEn = role => ROLE_EN[role.toLowerCase()] ?? role;
const theRole = text => text.replace(/^(?:el |la |l )/i, '');
const FIELD_EN = { nombre: 'name', dni: 'DNI', nif: 'NIF', domicilio: 'address', correo: 'email', teléfono: 'phone', iban: 'IBAN' };
const listEn = text => text.split(/, | y /).map(w => FIELD_EN[w.toLowerCase()] ?? w).join(', ').replace(/, ([^,]+)$/, ' and $1');
const SAID_EN = { 'el nombre': 'the name', 'el DNI': 'the DNI', 'la dirección': 'the address', 'el correo': 'the email', 'el teléfono': 'the phone', 'el IBAN': 'the IBAN', 'la fecha': 'the date' };
const YOUR_EN = { 'tu nombre completo': 'your full name', 'tu DNI o NIE': 'your DNI or NIE', 'tu dirección': 'your address', 'tu correo': 'your email', 'tu teléfono': 'your phone', 'tu IBAN': 'your IBAN' };
const andEn = (text, words) => text.split(/, | y /).map(w => words[w] ?? w).join(', ').replace(/, ([^,]+)$/, ' and $1');
const MONTHS_EN = { enero: 'January', febrero: 'February', marzo: 'March', abril: 'April', mayo: 'May', junio: 'June', julio: 'July', agosto: 'August', septiembre: 'September', octubre: 'October', noviembre: 'November', diciembre: 'December' };
const QUESTION_EN = {
  '¿Nombre y apellidos?': 'Full name?', '¿DNI, NIE o pasaporte?': 'DNI, NIE or passport?', '¿Domicilio?': 'Address?', '¿Correo electrónico?': 'Email?',
  '¿Teléfono?': 'Phone?', '¿IBAN?': 'IBAN?', '¿Qué fecha?': 'Which date?', '¿Qué fecha y hora?': 'Which date and time?', '¿Fecha de entrada?': 'Check-in date?',
  '¿Fecha de salida?': 'Check-out date?', '¿Fechas de entrada y salida?': 'Check-in and check-out dates?', '¿Cuántas noches?': 'How many nights?',
  '¿Precio por noche?': 'Price per night?', '¿Precio?': 'Price?', '¿Suplementos?': 'Extras?', '¿Importe total?': 'Total amount?', '¿Depósito?': 'Deposit?',
  '¿Cuántas personas? (adultos y menores)': 'How many people? (adults and children)', '¿Qué pongo aquí?': 'What goes here?',
};
/* A question of the guided fill in English, or null when it is not one of the known shapes. */
export function questionEn(text) {
  const t = String(text ?? '').trim();
  if (QUESTION_EN[t]) return QUESTION_EN[t];
  let m = /^¿Quién es (?:el|la) (.+?)\?(?: \((.+)\))?$/.exec(t);
  if (m) return `Who is the ${roleEn(m[1])}?${m[2] ? ` (${listEn(m[2])})` : ''}`;
  m = /^¿Quién es la otra parte\?$/.exec(t);
  if (m) return 'Who is the other party?';
  m = /^¿(.+?) de(?:l| la) (.+)\?$/.exec(t);
  if (m && (FIELD_EN[m[1].split(/, | y /)[0].toLowerCase()] || m[1] === 'DNI' || m[1] === 'NIF')) return `The ${roleEn(theRole(m[2]))}'s ${listEn(m[1])}?`;
  m = /^¿Qué va en «(.+)»\?$/.exec(t);
  if (m) return `What goes in “${m[1]}”?`;
  m = /^¿Eres (.+)\?$/.exec(t);
  if (m) return `Are you the ${m[1].split(/, | o /).map(r => roleEn(theRole(r))).join(', ').replace(/, ([^,]+)$/, ' or the $1')}?`;
  return null;
}
export const FILL_PATTERNS = [
  [/^He dejado (.+) en blanco\.$/, (m, a) => `I left ${andEn(a, SAID_EN)} blank.`],
  [/^Me falta (.+)\.$/, (m, a) => `I still need ${andEn(a, YOUR_EN)}.`],
  [/^Ya tengo (.+)\.$/, (m, a) => `Got ${a.replace(/ y ([^,]+)$/, ' and $1')}.`],
  [/^¿Es para (.+)\?$/, 'Is it for $1?'],
  [/^Rellenado\. (.+) queda en Contactos\.$/, 'Filled in. $1 is saved in Contacts.'],
  [/^Voy a usar (.+)\. ¿Vale\?$/, "I'll use $1. OK?"],
  [/^(\d{1,2}) de ([a-z]+) de (\d{4})$/, (m, d, month, y) => (MONTHS_EN[month] ? `${d} ${MONTHS_EN[month]} ${y}` : m)],
  [/^(Nombre|DNI \/ NIE|Domicilio|Correo|Teléfono|IBAN): (.+)$/, (m, label, value) => `${{ Nombre: 'Name', Domicilio: 'Address', Correo: 'Email', Teléfono: 'Phone' }[label] ?? label}: ${value}`],
  [/^No lo he entendido\. (¿.+)$/, (m, q) => `I didn't get that. ${questionEn(q) ?? q}`],
  [/^¿.+\?(?: \(.+\))?$/, m => questionEn(m) ?? m],
];
