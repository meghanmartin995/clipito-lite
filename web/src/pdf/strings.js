/* Shown while a document is converted to PDF, and by error code when it fails. */
export const CONVERTING = 'Convirtiendo…';
export const CONVERTER_WAKING = 'El conversor está despertando y puede tardar hasta un minuto…';
export const CONVERT_MESSAGES = {
  file_too_large: 'Este archivo pasa de 20 MB',
  unsupported_type: 'Este tipo de archivo no se puede convertir',
  limit_reached: 'Has llegado al límite de conversiones de hoy',
  conversion_failed: 'Este archivo no se puede convertir',
  converter_unavailable: 'El conversor no responde. Prueba en un minuto.',
};

/* Shown once after opening a file, and when a file cannot be opened or added. */
export const XFA_DYNAMIC = 'Este formulario XFA no se rellena aquí. Ábrelo en Adobe Reader e imprímelo como PDF.';
export const REPAIRED = 'Este PDF estaba dañado. Se ha recuperado lo que se podía leer.';
export const DAMAGED_OPEN = 'Este PDF está dañado y no se puede abrir. Pide otra copia.';
export const DAMAGED_ADD = 'Este PDF está dañado y no se puede añadir. Pide otra copia.';

/* New messages: Spanish text -> English text, merged into the prototype dictionary. */
export const PDF_EN = {
  'Este PDF tiene contraseña': 'This PDF is password protected',
  'Contraseña': 'Password',
  'Abrir': 'Open',
  'Contraseña incorrecta. Prueba otra vez': 'Wrong password. Try again',
  'No se puede abrir este PDF': 'This PDF cannot be opened',
  'Este PDF tiene firma digital: cambiarlo rompe la firma': 'This PDF has a digital signature: changing it breaks the signature',
  'No se ha podido guardar en este navegador': 'It could not be saved in this browser',
  'No se puede añadir este archivo': 'This file cannot be added',
  'Algunos caracteres no se han podido escribir en el PDF': 'Some characters could not be written to the PDF',
  'Esta foto no se puede abrir': 'This photo cannot be opened',
  'Este navegador no abre fotos .heic. Ábrela como JPG o PNG.': 'This browser cannot open .heic photos. Open it as JPG or PNG.',
  'Este navegador no abre fotos .heic. Añádela como JPG o PNG.': 'This browser cannot open .heic photos. Add it as JPG or PNG.',
  'Esta foto no se puede añadir': 'This photo cannot be added',
  'La foto está demasiado borrosa para leerla. Escribe a mano en los huecos.': 'The photo is too blurry to read. Type in the blanks by hand.',
  'No se ha podido leer el texto. Escribe a mano en los huecos.': 'The text could not be read. Type in the blanks by hand.',
  [CONVERTING]: 'Converting…',
  [CONVERTER_WAKING]: 'The converter is waking up and may take up to a minute…',
  [CONVERT_MESSAGES.file_too_large]: 'This file is over 20 MB',
  [CONVERT_MESSAGES.unsupported_type]: 'This file type cannot be converted',
  [CONVERT_MESSAGES.limit_reached]: "You've reached today's conversion limit",
  [CONVERT_MESSAGES.conversion_failed]: 'This file cannot be converted',
  [CONVERT_MESSAGES.converter_unavailable]: 'The converter is not responding. Try again in a minute.',
  'No se ha podido mostrar esta página': 'This page could not be displayed',
  [XFA_DYNAMIC]: 'This XFA form cannot be filled here. Open it in Adobe Reader and print it to PDF.',
  [REPAIRED]: 'This PDF was damaged. What could be read has been recovered.',
  [DAMAGED_OPEN]: 'This PDF is damaged and cannot be opened. Ask for another copy.',
  [DAMAGED_ADD]: 'This PDF is damaged and cannot be added. Ask for another copy.',
};
