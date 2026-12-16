/* Texts of the download window and its notice: Spanish text -> English text, merged into the prototype dictionary. */
export const DOWNLOAD_EN = {
  'Formato': 'Format',
  'Imágenes': 'Images',
  'Páginas': 'Pages',
  'Todas': 'All',
  'Esta página': 'This page',
  'Seleccionadas': 'Selected',
  'Descargar': 'Download',
  'Cancelar': 'Cancel',
  'Abrir': 'Open',
  'Tipo de PDF': 'PDF type',
  'Normal': 'Standard',
  'Más pequeño': 'Smaller',
  'Bloqueado': 'Locked',
  'Registro de firma': 'Signature record',
  'Rompe la firma digital': 'Breaks the digital signature',
  'No se reduce: se descarga el normal': 'It doesn\'t get smaller: the standard one downloads',
};

/* Notes of the window under the choices. */
export const BREAKS_SIGNATURE = 'Rompe la firma digital';
export const NOT_SMALLER = 'No se reduce: se descarga el normal';

const EXTRA = [
  [/^falta la firma de (.+)$/, '$1 hasn\'t signed yet'],
  [/^Algunos caracteres no se han podido escribir en el PDF$/, 'Some characters could not be written to the PDF'],
];
const NOTICE = /^Descargado · (.+?)((?: · falta la firma de .+?)?)((?: · Algunos caracteres no se han podido escribir en el PDF)?)$/;
const extra = text => EXTRA.reduce((t, [re, to]) => t.replace(re, to), text);

/* The notice carries the file name, which stays as it is. */
export const DOWNLOAD_PATTERNS = [
  [NOTICE, (m, name, waiting, skipped) => `Downloaded · ${name}${waiting ? ' · ' + extra(waiting.slice(3)) : ''}${skipped ? ' · ' + extra(skipped.slice(3)) : ''}`],
];
