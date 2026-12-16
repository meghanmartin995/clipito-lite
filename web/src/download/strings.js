/* Texts of the download window and its notice: Spanish text -> English text, merged into the prototype dictionary. */
export const DOWNLOAD_EN = {
  'Descargar': 'Download',
  'Formato': 'Format',
  'Texto': 'Text',
  'Registro de firma': 'Signature record',
  'Páginas': 'Pages',
  'Todas las páginas': 'All pages',
  'Seleccionadas': 'Selected',
  'Intervalo': 'Range',
  'p. ej. 1-3, 5': 'e.g. 1-3, 5',
  'Resolución': 'Resolution',
  'Comprimir': 'Compress',
  'Ligera': 'Light',
  'Recomendada': 'Recommended',
  'Máxima': 'Strongest',
  'Original': 'Original',
  'Comprimido': 'Compressed',
  'Comprimido (no es más pequeño)': 'Compressed (no smaller)',
  'Números de página': 'Page numbers',
  'Ninguno': 'None',
  'Ninguna': 'None',
  'Marca de agua': 'Watermark',
  'Contraseña': 'Password',
  'Bloqueado': 'Locked',
  'Para la administración': 'Government upload',
  'Hasta 2 MB': 'Up to 2 MB',
  'Hasta 5 MB': 'Up to 5 MB',
  'Hasta 10 MB': 'Up to 10 MB',
  'Hasta 20 MB': 'Up to 20 MB',
  'Con texto buscable, sin contraseña, un nombre de archivo sencillo y por debajo del tamaño que admite la sede.': 'Searchable, no password, a plain file name, and under the size the site allows.',
  'Hacer buscables las páginas escaneadas': 'Make scanned pages searchable',
  'Firma digital': 'Digital signature',
  'No con firma digital': 'Not with a digital signature',
  'Dividir': 'Split',
  'No dividir': "Don't split",
  'Un PDF por página': 'One PDF per page',
  'Cada pocas páginas': 'Every few pages',
  'Intervalos': 'Custom ranges',
  'p. ej. 2': 'e.g. 2',
  'p. ej. 1-3, 4-6': 'e.g. 1-3, 4-6',
  'Páginas por archivo': 'Pages per file',
  'Cancelar': 'Cancel',
  'Cerrar': 'Close',
  'No disponible en el navegador': 'Not available in the browser',
  'Abrir': 'Open',
  'Rompe la firma digital': 'Breaks the digital signature',
  'Escribe un intervalo de páginas válido, como 1-3, 5': 'Enter a valid page range, like 1-3, 5',
  'Escribe intervalos como 1-3, 4-6': 'Enter ranges like 1-3, 4-6',
};

/* Notes of the window under the choices. */
export const BREAKS_SIGNATURE = 'Rompe la firma digital';
export const BAD_RANGE = 'Escribe un intervalo de páginas válido, como 1-3, 5';
export const BAD_SPLIT = 'Escribe intervalos como 1-3, 4-6';

const EXTRA = [
  [/^falta la firma de (.+)$/, '$1 hasn\'t signed yet'],
  [/^Algunos caracteres no se han podido escribir en el PDF$/, 'Some characters could not be written to the PDF'],
  [/^No se ha encontrado texto$/, 'No text found'],
  [/^No baja de (\d+) MB$/, 'Still over $1 MB'],
];
const NOTICE = /^Descargado · (.+?)((?: · (?:falta la firma de .+?|Algunos caracteres no se han podido escribir en el PDF|No se ha encontrado texto|No baja de \d+ MB))*)$/;
const extra = text => EXTRA.reduce((t, [re, to]) => t.replace(re, to), text);

/* The notice carries the file name, which stays as it is. */
export const DOWNLOAD_PATTERNS = [
  [NOTICE, (m, name, rest) => `Downloaded · ${name}${rest ? rest.split(' · ').slice(1).map(p => ' · ' + extra(p)).join('') : ''}`],
];
