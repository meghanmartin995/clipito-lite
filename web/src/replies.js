/* What a typed reply means when the app has asked something in the chat: forgiving with accents, case, punctuation and the usual
   ways of saying yes, no, skip or stop, and with the names people give the parties of a contract («inquilino», «el que alquila»).
   Pure: no DOM, imports nothing. Used by the ask box (questions with chips) and by fill/ (the details asked one by one). */

export const plain = text => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[¿?¡!.,;:«»"']/g, ' ').replace(/\s+/g, ' ').trim();

const KINDS = [
  ['stop', /^(?:para|parar|paralo|stop|cancela(?:r)?|basta|dejalo(?: asi)?|dejarlo(?: asi)?|ya esta|nada mas|no sigas|sal|salir)$/],
  ['skip', /^(?:salta(?:r|lo)?|salto|paso|siguiente|omitir|omitelo|no (?:lo )?se|ni idea|no tengo(?: \p{L}+)?|ninguno|ninguna|despues|luego|mas tarde|en blanco|dejalo en blanco|skip)$/u],
  ['change', /^(?:cambia(?:r|los|las|lo)?|otros?|otras?|no son (?:esos|esas|esos datos|mis datos)|corrige|corregir|editar|modificar)$/],
  ['yes', /^(?:si|sii+|vale|ok|okay|okey|usar|usa(?:los|las)?|usalos|usa esos|usa esas|usa esos datos|esos|eso|correcto|perfecto|de acuerdo|adelante|claro|bien|genial|guardar|guarda(?:lo|los)?|si guardalo|si por favor|dale|venga)$/],
  ['no', /^(?:no|nop|no gracias|mejor no|no hace falta|no guardes|no lo guardes)$/],
];

/* yes | no | change | skip | stop, or '' when the reply is none of them. */
export function replyKind(text) {
  const t = plain(text);
  if (!t) return '';
  for (const [kind, re] of KINDS) if (re.test(t)) return kind;
  return '';
}

/* The names people use for a party, by the role's stem: each list goes to the role whose name contains the stem. */
const PARTY_WORDS = [
  ['arrendatari', ['arrendatario', 'arrendataria', 'inquilino', 'inquilina', 'el que alquila', 'la que alquila', 'alquilo yo', 'el que paga', 'la que paga', 'el que vive', 'la que vive', 'vivo yo', 'pago yo']],
  ['arrendador', ['arrendador', 'arrendadora', 'propietario', 'propietaria', 'dueno', 'duena', 'casero', 'casera', 'el que cobra', 'la que cobra', 'cobro yo', 'el del piso', 'la del piso']],
  ['comprador', ['comprador', 'compradora', 'el que compra', 'la que compra', 'compro yo']],
  ['vendedor', ['vendedor', 'vendedora', 'el que vende', 'la que vende', 'vendo yo']],
  ['trabajador', ['trabajador', 'trabajadora', 'empleado', 'empleada', 'el que trabaja', 'la que trabaja']],
  ['empres', ['empresa', 'empleador', 'empleadora', 'el jefe', 'la jefa']],
  ['cliente', ['cliente', 'el cliente', 'la cliente']],
  ['proveedor', ['proveedor', 'proveedora', 'prestador', 'prestadora']],
];

const words = t => ` ${t} `;

/* The option a reply names among labels (the chips of the question): its index, or -1. The label itself or a word of it
   («arrendatario», «soy el arrendatario»), or another name for the same party («inquilino», «el que alquila»). */
export function pickOption(text, labels) {
  const t = plain(text);
  if (!t) return -1;
  const names = labels.map(plain);
  let at = names.indexOf(t);
  if (at >= 0) return at;
  at = names.findIndex(name => name && words(t).includes(words(name)));
  if (at >= 0) return at;
  for (const [stem, said] of PARTY_WORDS) {
    if (!said.some(w => words(t).includes(words(w)))) continue;
    at = names.findIndex(name => name.includes(stem));
    if (at >= 0) return at;
  }
  // the first word of a label typed alone («firmar» for «Firmar», «descargar» for «Descargar»), with its verb forms
  at = names.findIndex(name => {
    const stem = name.split(' ')[0].replace(/(ar|er|ir)$/, '');
    return stem.length >= 4 && t.split(' ').some(w => w.startsWith(stem));
  });
  return at;
}
