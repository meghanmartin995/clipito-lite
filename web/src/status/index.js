/* The status line of every wait: what is happening in a few words, progress when it is known (a bar and N / M) and a soft
   shimmer when it is not, a second line after about 3 s that says why it takes long, and Cancelar where the wait can stop.
   Spanish here and English in STATUS_EN (Spanish text -> English text), merged into the app's dictionary; statusText() translates
   for the pages without it (/firmar/, the ask box). Imports nothing. */
export const HINT_AFTER_MS = 3000;

/* What each wait says. */
export const OPENING = 'Abriendo el documento…';
export const OPENING_PHOTO = 'Abriendo la foto…';
export const CONVERTING = 'Convirtiendo a PDF…';
export const READING_TEXT = 'Leyendo el texto de la página…';
export const READING_DOCUMENT = 'Leyendo el documento…';
export const READING_DETAILS = 'Leyendo tus datos…';
export const THINKING = 'Pensando la respuesta…';
export const WAKING = 'Despertando el servidor…';
export const CHECKING_CERTIFICATE = 'Comprobando el certificado…';
export const SIGNING = 'Firmando el documento…';
export const TIMESTAMPING = 'Sellando la fecha y la hora…';
export const SENDING = 'Creando el enlace para firmar…';
export const COMPRESSING_TO_SEND = 'Comprimiendo para enviarlo…';
export const SENDING_SIGNATURE = 'Enviando tu firma…';
export const PREPARING_PDF = 'Preparando el PDF…';
export const COMPRESSING = 'Haciendo el PDF más pequeño…';
export const LOCKING = 'Bloqueando el PDF…';
export const PREPARING_IMAGES = 'Preparando las imágenes…';
export const PREPARING_RECORD = 'Preparando el registro de firma…';

/* The second line, once it takes longer than usual. */
export const WAKING_HINT = 'El servidor se está despertando, unos segundos más';
export const CONVERT_HINT = 'Los documentos grandes tardan un poco';
export const PHOTO_HINT = 'Leer una foto o un escaneo tarda unos segundos';
export const LONG_HINT = 'Los documentos largos tardan un poco';
export const THINKING_HINT = 'Algunas peticiones tardan unos segundos';
export const CHECKING_HINT = 'Preguntando a quien lo emitió si sigue siendo válido';
export const TIMESTAMP_HINT = 'El sello de tiempo tarda unos segundos';
export const SLOW_HINT = 'Tarda un poco más de lo normal';
export const CANCEL = 'Cancelar';

export const STATUS_EN = {
  [OPENING]: 'Opening the document…',
  [OPENING_PHOTO]: 'Opening the photo…',
  [CONVERTING]: 'Converting to PDF…',
  [READING_TEXT]: 'Reading the text on the page…',
  [READING_DOCUMENT]: 'Reading the document…',
  [READING_DETAILS]: 'Reading your details…',
  [THINKING]: 'Working out the answer…',
  [WAKING]: 'Waking up the server…',
  [CHECKING_CERTIFICATE]: 'Checking the certificate…',
  [SIGNING]: 'Signing the document…',
  [TIMESTAMPING]: 'Stamping the date and time…',
  [SENDING]: 'Creating the signing link…',
  [COMPRESSING_TO_SEND]: 'Compressing it to send…',
  [SENDING_SIGNATURE]: 'Sending your signature…',
  [PREPARING_PDF]: 'Preparing the PDF…',
  [COMPRESSING]: 'Making the PDF smaller…',
  [LOCKING]: 'Locking the PDF…',
  [PREPARING_IMAGES]: 'Preparing the images…',
  [PREPARING_RECORD]: 'Preparing the signing record…',
  [WAKING_HINT]: 'The server is waking up, a few more seconds',
  [CONVERT_HINT]: 'Large documents take a little while',
  [PHOTO_HINT]: 'Reading a photo or a scan takes a few seconds',
  [LONG_HINT]: 'Long documents take a little while',
  [THINKING_HINT]: 'Some requests take a few seconds',
  [CHECKING_HINT]: 'Asking its issuer whether it is still valid',
  [TIMESTAMP_HINT]: 'The timestamp takes a few seconds',
  [SLOW_HINT]: 'It is taking a little longer than usual',
  [CANCEL]: 'Cancel',
};

/* A text of this module in lang ('es' or 'en'); any other text stays as it is. */
export const statusText = (text, lang = 'es') => (lang === 'en' ? STATUS_EN[text] ?? text : text);

/* Where a floating status goes: the toast slot of the open document, or the page. */
function defaultMount(doc) {
  return doc.querySelector('#doc.on #toastSlot') ?? doc.body;
}

/* Shows a status. opts:
   text: what is happening («Convirtiendo a PDF…»).
   done, total: progress when it is known (a bar and «done / total»); without total the bar shimmers.
   hint: the second line, shown after hintAfterMs (3 s); update({ hint }) changes it, and it shows at once when the time has passed.
   onCancel: shows Cancelar; pressing it runs onCancel and removes the status.
   mount: the element it goes in, inline (a window, the ask box); without it, it floats where the toasts go.
   delayMs: waits this long before showing, so a wait that ends sooner shows nothing.
   lang: 'en' translates the texts of this module (pages without the app's dictionary).
   Returns { el, update({ text, hint, done, total }), close() }; a new text in update waits hintAfterMs again for its hint. close() is safe to call twice. */
export function showStatus({ text = '', hint = '', hintAfterMs = HINT_AFTER_MS, done, total, onCancel, mount, delayMs = 0, lang = 'es', doc = globalThis.document } = {}) {
  const say = value => statusText(value, lang);
  const el = doc.createElement('div');
  el.className = mount ? 'status inline' : 'status';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.innerHTML = '<div class="status-row"><span class="status-text"></span><span class="status-count a-noi18n" hidden></span></div>'
    + '<div class="status-bar" aria-hidden="true"><i></i></div><span class="status-hint" hidden></span>';
  const textEl = el.querySelector('.status-text');
  const countEl = el.querySelector('.status-count');
  const bar = el.querySelector('.status-bar');
  const fill = bar.firstChild;
  const hintEl = el.querySelector('.status-hint');
  let closed = false;
  let late = hintAfterMs <= 0;
  let state = { text, hint, done, total };

  if (onCancel) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'status-cancel';
    button.textContent = say(CANCEL);
    button.addEventListener('click', () => { close(); onCancel(); });
    el.querySelector('.status-row').append(button);
  }

  function paint() {
    textEl.textContent = say(state.text);
    const known = Number.isFinite(state.total) && state.total > 0;
    bar.classList.toggle('unknown', !known);
    if (known) {
      const part = Math.max(0, Math.min(state.done ?? 0, state.total));
      fill.style.width = `${(part / state.total) * 100}%`;
      countEl.textContent = `${part} / ${state.total}`;
    } else fill.style.width = '';
    countEl.hidden = !known;
    hintEl.textContent = say(state.hint);
    hintEl.hidden = !(late && state.hint);
    el.classList.toggle('has-hint', !hintEl.hidden);
  }
  paint();

  const showTimer = delayMs > 0 ? setTimeout(attach, delayMs) : null;
  let hintTimer = late ? null : setTimeout(() => { late = true; if (!closed) paint(); }, hintAfterMs);
  if (!showTimer) attach();

  function attach() {
    if (closed) return;
    (mount ?? defaultMount(doc)).append(el);
  }

  /* A new text is a new step: its second line waits its own 3 s again. */
  function update(next = {}) {
    if (closed) return;
    if (next.text !== undefined && next.text !== state.text && hintAfterMs > 0) {
      late = false;
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => { late = true; if (!closed) paint(); }, hintAfterMs);
    }
    state = { ...state, ...next };
    paint();
  }

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(showTimer);
    clearTimeout(hintTimer);
    el.remove();
  }

  return { el, update, close };
}

/* Runs work while a status shows, and removes it when work ends (or fails). opts as showStatus. */
export async function withStatus(opts, work) {
  const status = showStatus(opts);
  try {
    return await work(status);
  } finally {
    status.close();
  }
}
