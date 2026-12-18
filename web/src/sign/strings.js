/* New messages: Spanish text -> English text, merged into the prototype dictionary. */
export const SIGN_EN = {
  'Elige dónde firmar': 'Choose where to sign',
  'Firma aquí': 'Sign here',
  'Alinear a la izquierda': 'Align left',
  'Alinear al centro': 'Align center',
  'Alinear a la derecha': 'Align right',
  'Texto más pequeño': 'Smaller text',
  'Texto más grande': 'Larger text',
  'Negrita': 'Bold',
  'Tinta negra': 'Black ink',
  'Tinta azul': 'Blue ink',
  'Dibujar': 'Draw',
  'Resaltar': 'Highlight',
  'Tapar': 'White out',
  'Tachar': 'Redact',
  'El texto debajo se elimina al descargar': 'The text underneath is removed on download',
  'Dibuja con el dedo': 'Draw with your finger',
  'Arrastra sobre la página': 'Drag over the page',
};

/* The question of Firmar por mí when the person's details do not decide the side: the roles as the document writes them.
   «¿Firmas como arrendador o como arrendatario?», «¿Firmas como colegio, como alumno o como empresa?». */
export const askSide = names => `¿Firmas como ${names.slice(0, -1).join(', como ')} o como ${names.at(-1)}?`;

/* The same questions in English; the roles stay as the document writes them. */
const asEnglish = verb => (m, list) => {
  const i = list.lastIndexOf(' o como ');
  return i < 0 ? m : `${verb} ${list.slice(0, i).split(', como ').join(', as ')} or as ${list.slice(i + 8)}?`;
};
export const SIGN_PATTERNS = [[/^¿Firmas como (.+)\?$/, asEnglish('Are you signing as')], [/^¿Rellenas como (.+)\?$/, asEnglish('Are you filling in as')],
  [/^Firma aquí: (.+)$/, 'Sign here: $1']];

/* The same question before Rellenar por mí, when the blanks of a party are in the document: «¿Rellenas como arrendador o como arrendatario?». */
export const askFillSide = names => `¿Rellenas como ${names.slice(0, -1).join(', como ')} o como ${names.at(-1)}?`;
