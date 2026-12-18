/* What a typed reply means when the app has asked something in the chat: forgiving with accents, case, punctuation and the usual
   ways of saying yes, no, skip or stop, and with the names people give the parties of a contract («inquilino», «el que alquila»).
   Pure: no DOM, imports nothing. Used by the ask box (questions with chips) and by fill/ (the details asked one by one). */

export const plain = text => String(text ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[¿?¡!.,;:«»"']/g, ' ').replace(/\s+/g, ' ').trim();

const KINDS = [
  ['stop', /^(?:para|parar|paralo|stop|cancela(?:r)?|basta|dejalo(?: asi)?|dejarlo(?: asi)?|ya esta|nada mas|no sigas|sal|salir|stop it|cancel|quit|enough|that s it|thats it|that s all|thats all|leave it|i m done|im done)$/],
  ['skip', /^(?:salta(?:r|lo)?|salto|paso|siguiente|omitir|omitelo|no (?:lo )?se|ni idea|no tengo(?: \p{L}+)?|ninguno|ninguna|despues|luego|mas tarde|en blanco|dejalo en blanco|skip(?: it| this)?|next|pass|i don t know|i dont know|dunno|no idea|i don t have (?:one|it)|i dont have (?:one|it)|none|later|leave it blank|leave blank)$/u],
  ['change', /^(?:cambia(?:r|los|las|lo)?|otros?|otras?|no son (?:esos|esas|esos datos|mis datos)|corrige|corregir|editar|modificar|change(?: (?:it|them))?|edit|other|others|different|those aren t mine|correct it)$/],
  ['yes', /^(?:si|sii+|vale|ok|okay|okey|usar|usa(?:los|las)?|usalos|usa esos|usa esas|usa esos datos|esos|eso|correcto|perfecto|de acuerdo|adelante|claro|bien|genial|guardar|guarda(?:lo|los)?|si guardalo|si por favor|dale|venga|yes|yeah|yep|yup|sure|right|correct|go ahead|use(?: them| it| those)?|save(?: it| them)?|yes please|yes save it|of course|fine|great|perfect|that s right|thats right|it s right|its right)$/],
  ['no', /^(?:no|nop|no gracias|mejor no|no hace falta|no guardes|no lo guardes|nope|no thanks|no thank you|don t save|dont save|don t save it|not now)$/],
];

/* yes | no | change | skip | stop, or '' when the reply is none of them. */
export function replyKind(text) {
  const t = plain(text);
  if (!t) return '';
  for (const [kind, re] of KINDS) if (re.test(t)) return kind;
  return '';
}

/* A typed request to the app («rellénalo y fírmalo», «ahora descárgalo», «pon la fecha», «gira la página 2»), never a detail:
   its first word (after «ahora», «vale», «por favor»…) is a verb of the app, as an order or an infinitive, with or without «lo», «la», «me».
   'fill' for the verbs of filling in (the questions already are the filling), 'other' for the rest, '' for anything else. */
const FILL_VERB = /^(?:rellena|rellenar|completa|completar)(?:lo|la|los|las|me)?$|^(?:fill|complete)$/;
const VERB = /^(?:(?:firm|envi|mand|descarg|borr|quit|gir|añad|anad|traduc|resum|ayud|abr|cierr|imprim|compart|explic|elimin|sell|tach|resalt|tap|dibuj|baj|sub)(?:a|e|ar|er|ir)(?:lo|la|los|las|me|nos|selo|sela)?|pon(?:lo|la|los|las|me)?|poner(?:lo|la|me)?|haz(?:lo|me)?|hacer(?:lo)?|deshaz(?:lo)?|deshacer|rehaz(?:lo)?|dime|dame|traeme|puedes|quiero|necesito)$|^(?:sign|send|download|delete|remove|rotate|add|translate|summari[sz]e|help|open|close|print|share|explain|put|make|undo|redo|show|tell|give|can|could|highlight|stamp|draw|move|turn)$/;
const FILLER = /^(?:ahora|vale|ok|venga|bueno|pues|y|tambien|luego|despues|porfa|por favor|oye|hola|now|okay|and|also|then|please|hey|hi|so)\s+/;
export function commandKind(text) {
  let t = plain(text);
  for (let i = 0; i < 3 && FILLER.test(t); i++) t = t.replace(FILLER, '');
  const first = t.split(' ')[0] ?? '';
  if (FILL_VERB.test(first)) return 'fill';
  if (VERB.test(first)) return 'other';
  return '';
}

/* The names people use for a party, by the role's stem: each list goes to the role whose name contains the stem. */
const PARTY_WORDS = [
  ['arrendatari', ['arrendatario', 'arrendataria', 'inquilino', 'inquilina', 'el que alquila', 'la que alquila', 'alquilo yo', 'el que paga', 'la que paga', 'el que vive', 'la que vive', 'vivo yo', 'pago yo', 'tenant', 'the tenant', 'renter', 'i rent']],
  ['arrendador', ['arrendador', 'arrendadora', 'propietario', 'propietaria', 'dueno', 'duena', 'casero', 'casera', 'el que cobra', 'la que cobra', 'cobro yo', 'el del piso', 'la del piso', 'landlord', 'landlady', 'owner', 'the owner']],
  ['comprador', ['comprador', 'compradora', 'el que compra', 'la que compra', 'compro yo', 'buyer', 'purchaser']],
  ['vendedor', ['vendedor', 'vendedora', 'el que vende', 'la que vende', 'vendo yo', 'seller', 'vendor']],
  ['trabajador', ['trabajador', 'trabajadora', 'empleado', 'empleada', 'el que trabaja', 'la que trabaja', 'employee', 'worker']],
  ['empres', ['empresa', 'empleador', 'empleadora', 'el jefe', 'la jefa', 'company', 'employer']],
  ['cliente', ['cliente', 'el cliente', 'la cliente', 'client', 'customer']],
  ['proveedor', ['proveedor', 'proveedora', 'prestador', 'prestadora', 'supplier', 'provider']],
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
