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
};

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
