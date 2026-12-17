import { DETAIL_QUESTIONS_EN } from './details-chat.js';
/* Spanish texts of this module; the ones that exist in the prototype are not repeated here. */
export const NOTHING_TO_FILL = 'No hay nada que rellenar';
export const NOT_FOUND = 'No aparece en el documento';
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
  [ID_WRONG]: "The letter doesn't match. If it's right, press «Está bien»; if not, type it again.",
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
