/* Texts of the send module: Spanish text -> English text. The app merges SEND_EN and SEND_PATTERNS into its dictionary;
   the screen of the person who signs has no dictionary of its own and uses translate(lang). */
export const SEND_EN = {
  'Enviar a firmar': 'Send for signature',
  'Quién firma': 'Who signs',
  'Escribe quién firma': 'Enter who signs',
  'Copiar enlace': 'Copy link',
  'Enlace para firmar': 'Signing link',
  'Enviando…': 'Sending…',
  'Enlace copiado. Mándaselo a quien firma.': 'Link copied. Send it to the person who signs.',
  'No se ha podido copiar. Cópialo a mano.': "Couldn't copy it. Copy it by hand.",
  'Mándaselo por WhatsApp o correo. Firma desde el móvil, sin cuenta.': 'Send it on WhatsApp or by email. They sign on their phone, no account needed.',
  'El documento pesa más de 10 MB. Quita páginas o comprímelo.': 'The document is over 10 MB. Remove pages or compress it.',
  'Este documento no se puede enviar.': "This document can't be sent.",
  'Has llegado al límite de envíos de hoy. Vuelve mañana.': "You've reached today's limit of sends. Come back tomorrow.",
  'El servicio de envío no está disponible ahora. Inténtalo más tarde.': 'The sending service is not available right now. Try again later.',
  'No se ha podido enviar. Comprueba la conexión e inténtalo de nuevo.': "It couldn't be sent. Check your connection and try again.",
  'Registro de firma': 'Signature record',
  'Firmado por': 'Signed by',
  'Cuándo': 'When',
  'Huella del documento enviado': 'Hash of the document sent',
  'Huella del documento firmado': 'Hash of the signed document',
  'Firma electrónica simple. La última página del documento lleva este registro.': 'Simple electronic signature. The last page of the document carries this record.',
  'No firmado': 'Not signed',
  'Firmado': 'Signed',
  'Abre un PDF para enviarlo a firmar': 'Open a PDF to send it for signature',
  'Los cambios hechos después de enviar no están en la copia firmada': "Changes made after sending are not in the signed copy",
  // the screen of the person who signs
  'Te piden que firmes': "You're asked to sign",
  'Abriendo el documento…': 'Opening the document…',
  'Este enlace no existe o ha caducado.': 'This link does not exist or has expired.',
  'Pídele a quien te lo envió que lo mande otra vez.': 'Ask the person who sent it to send it again.',
  'Este documento ya está respondido.': 'This document has already been answered.',
  'No hace falta que hagas nada más.': "You don't need to do anything else.",
  'El servicio no está disponible ahora.': 'The service is not available right now.',
  'Inténtalo de nuevo en unos minutos.': 'Try again in a few minutes.',
  'No se ha podido cargar el documento.': "The document couldn't be loaded.",
  'Comprueba la conexión e inténtalo de nuevo.': 'Check your connection and try again.',
  'No se puede abrir este documento.': "This document can't be opened.",
  'Reintentar': 'Try again',
  'Firma aquí': 'Sign here',
  'Firma aquí con el dedo': 'Sign here with your finger',
  'Toca en el documento dónde quieres firmar': 'Tap on the document where you want to sign',
  'Dibuja tu firma': 'Draw your signature',
  'Rellena este hueco': 'Fill in this blank',
  'Firmar': 'Sign',
  'No firmar': "Don't sign",
  'Listo': 'Done',
  'Borrar': 'Clear',
  'Volver': 'Back',
  'Nombre': 'Name',
  'DNI / NIE': 'DNI / NIE',
  'Domicilio': 'Address',
  'Correo': 'Email',
  'Teléfono': 'Phone',
  'IBAN': 'IBAN',
  '¿Por qué no lo firmas?': "Why aren't you signing?",
  'Opcional. Quien te lo envió lo verá.': 'Optional. The sender will see it.',
  'Enviar respuesta': 'Send reply',
  'Respuesta enviada': 'Reply sent',
  '¡Firmado!': 'Signed!',
  'Descargar tu copia': 'Download your copy',
  'No se ha enviado. Comprueba la conexión e inténtalo de nuevo.': "It wasn't sent. Check your connection and try again.",
  'No se ha enviado. El servicio no está disponible ahora; inténtalo de nuevo.': "It wasn't sent. The service is not available right now; try again.",
  'Este enlace ya no existe o ha caducado.': 'This link no longer exists or has expired.',
  'El documento firmado pesa demasiado para enviarlo.': 'The signed document is too big to send.',
  'No se ha podido enviar el documento firmado.': "The signed document couldn't be sent.",
  'Demasiados intentos. Espera un poco e inténtalo de nuevo.': 'Too many attempts. Wait a little and try again.',
};

export const SEND_PATTERNS = [
  [/^(.+) te pide que firmes$/, '$1 asks you to sign'],
  [/^Caduca el (.+)$/, 'Expires on $1'],
  [/^Opcional\. (.+) lo verá\.$/, 'Optional. $1 will see it.'],
  [/^(.+) recibe el PDF firmado\.$/, (m, who) => `${who === 'Quien te lo envió' ? 'The sender' : who} gets the signed PDF.`],
  [/^(.+) sabrá que no lo has firmado\.$/, (m, who) => `${who === 'Quien te lo envió' ? 'The sender' : who} will know you didn't sign.`],
  [/^Esperando a (.+)$/, 'Waiting for $1'],
  [/^Firmado por (.+)$/, 'Signed by $1'],
  [/^Enviar a (.+)$/, 'Send to $1'],
  [/^(.+) no va a firmar: «(.*)»$/, "$1 won't sign: “$2”"],
  [/^(.+) no va a firmar$/, "$1 won't sign"],
  [/^(.+) ha firmado\. Ya están las dos firmas\.$/, '$1 has signed. Both signatures are in.'],
  [/^(.+) ha firmado\. Te toca a ti\.$/, '$1 has signed. Your turn.'],
];

/* The text in the language, or as it is when there is no translation. Spanish is the language of the texts. */
export function translate(lang) {
  if (lang !== 'en') return text => text;
  return text => {
    if (SEND_EN[text]) return SEND_EN[text];
    for (const [pattern, to] of SEND_PATTERNS) if (pattern.test(text)) return text.replace(pattern, to);
    return text;
  };
}
