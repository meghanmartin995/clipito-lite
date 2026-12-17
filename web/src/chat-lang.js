/* The language of the chat: what the person types decides it. A clear English message turns the chat to English (its questions, chips,
   next-step lines and the notices tied to it); a clear Spanish one turns it back. A name, an id, an email, an address or a number never
   changes it. Without anything typed, the chat follows the page (?lang=en). */

const EN = new Set(('the this that these those it its it\'s is are was be am i i\'m i\'d i\'ll you your my mine me for please pls what whats what\'s how '
  + 'can could would should do does don\'t doesn\'t did not to of and with in on at from by about into out up here there where when who which why '
  + 'yes yeah yep nope sure thanks thank skip stop today date name address email phone fill sign signed signature download send delete remove add '
  + 'put make show tell give help translate summarize summarise explain open print share undo redo rotate move page pages document contract form '
  + 'lease want need another other someone else all now then also just one next first last details detail number birth full surname instead '
  + 'leave blank save keep change use don\'t isn\'t right correct fine okay hi hello hey say says said mean means check read have has got any '
  + 'deposit rent price month months year years tenant landlord owner buyer seller').split(' '));

const ES = new Set(('el la los las lo le les de del que qué es son está están estoy soy y en un una unos unas por para con sin mi mis tu tus su sus '
  + 'al se sí si cómo como dónde donde cuál cual cuándo cuando quién quien cuánto cuanto porque pero también ahora ya hay muy más esto este esta '
  + 'eso ese esa aquí allí rellena rellénalo rellenalo rellenar rellename rellénamelo firma fírmalo firmalo firmar firmado descarga descárgalo '
  + 'descargalo descargar envía envíalo envialo enviar manda mándalo pon ponlo quita quítalo borra bórralo gira traduce traducir resume resumen '
  + 'ayuda ayúdame hoy fecha nombre apellidos dirección direccion domicilio correo teléfono telefono página pagina documento contrato formulario '
  + 'vale gracias hola saltar salta parar para otra otro persona quiero necesito puedes podrías dime dame haz hazlo deshaz guarda guárdalo '
  + 'cambia cambiar usar usa dejar deja nada todo todos bien claro fianza alquiler precio mes meses año años inquilino arrendatario arrendador '
  + 'propietario día dia hasta desde entre sobre').split(' '));

// Words of both languages, or of neither, which never count: «no», «me», «a», «ok», «dni», «email» typed as a label…
const WORD = /[\p{L}']+/gu;
const STRIP = [
  /[^\s@]+@[^\s@]+\.[^\s@]+/g, // emails
  /\b[XYZxyz]?\d{7,8}[\s-]?[A-Za-z]\b/g, // DNI / NIE
  /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,}\b/gi, // IBAN
  /https?:\/\/\S+/g,
];
const SPANISH_MARKS = /[¿¡ñáéíóú]/i;
// Words that are also in names and addresses («Lucía Gómez de la Fuente», «Calle de la Paz»): they count only beside another Spanish word.
const ES_WEAK = new Set(['de', 'del', 'la', 'las', 'los', 'el', 'y', 'san', 'santa', 'sin', 'al']);

/* 'en' for a clear English message, 'es' for a clear Spanish one, null when it is not clear (a name, a number, one shared word). */
export function detectLanguage(text) {
  let source = String(text ?? '');
  for (const re of STRIP) source = source.replace(re, ' ');
  const words = (source.toLowerCase().replace(/[’`]/g, '\'').match(WORD) ?? []).map(w => w.replace(/^'+|'+$/g, '')).filter(Boolean);
  if (!words.length) return null;
  let en = 0;
  let es = 0;
  let strong = 0;
  for (const word of words) {
    if (EN.has(word)) en += 1;
    if (ES.has(word)) { es += 1; if (!ES_WEAK.has(word)) strong += 1; }
  }
  if (!strong) es = 0;
  else if (SPANISH_MARKS.test(source)) es += 1;
  // a short reply made only of known words («yes», «skip», «sign it») is clear; a longer one needs two words and a clear lead
  const all = n => n === words.length;
  if (en > es && (en >= 2 || all(en)) && en >= es * 2 + 1) return 'en';
  if (es > en && (es >= 2 || all(es)) && es >= en * 2 + 1) return 'es';
  return null;
}

/* The chat's language for a visit: null until something clear is typed, then 'en' or 'es'. */
export function createChatLanguage({ page = () => 'es' } = {}) {
  let typed = null;
  const listeners = new Set();
  const current = () => typed ?? (page() === 'en' ? 'en' : 'es');
  return {
    current,
    /* What goes to the API: the typed language, or English when the page is in English; null otherwise (the API reads the request). */
    forApi: () => typed ?? (page() === 'en' ? 'en' : null),
    /* Reads a typed message; returns true when the chat changed language. */
    note(text) {
      const found = detectLanguage(text);
      if (!found || found === current()) {
        if (found) typed = found;
        return false;
      }
      typed = found;
      listeners.forEach(fn => fn(found));
      return true;
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    reset() { typed = null; },
  };
}

/* The one of this page: the ask box notes what is typed, the app translates the chat with it. */
export const chatLanguage = createChatLanguage({ page: () => (globalThis.document?.documentElement?.lang === 'en' ? 'en' : 'es') });
