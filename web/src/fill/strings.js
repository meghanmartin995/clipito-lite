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
  name: "The name doesn't fit whole", dni: "The DNI/NIE doesn't fit whole", address: "The address doesn't fit whole", email: "The email doesn't fit whole",
  phone: "The phone doesn't fit whole", iban: "The IBAN doesn't fit whole", date: "The date doesn't fit whole",
};
const TOO_LONG = 'Un dato no cabe entero';
export const tooLongText = key => TOO_LONG_OF[key] ?? TOO_LONG;
export const filledTooLong = key => `Rellenado. ${tooLongText(key)}.`;
export const GO_TO_CUT = 'Editar';
export const TOO_LONG_TITLE = 'No cabe entero';
/* Olvidar asks this before deleting. */
export const FORGET_QUESTION = '¿Borrar tus datos, archivos y envíos de este navegador y del servidor?';

/* New messages: Spanish text -> English text, merged into the prototype dictionary. */
export const FILL_EN = {
  [NOT_SAVED]: 'They were not saved in this browser',
  [NOT_DELETED]: 'They could not be deleted on the server',
  [DATE_PUT]: 'Date added',
  [TOO_LONG]: "One detail doesn't fit whole",
  [`Rellenado. ${TOO_LONG}.`]: "Filled. One detail doesn't fit whole.",
  ...Object.fromEntries(Object.keys(TOO_LONG_OF).flatMap(key => [
    [TOO_LONG_OF[key], TOO_LONG_OF_EN[key]], [`Rellenado. ${TOO_LONG_OF[key]}.`, `Filled. ${TOO_LONG_OF_EN[key]}.`],
  ])),
  [GO_TO_CUT]: 'Edit',
  [TOO_LONG_TITLE]: "Doesn't fit whole",
  [FORGET_QUESTION]: 'Delete your details, files and sends from this browser and the server?',
  Privacidad: 'Privacy',
};
