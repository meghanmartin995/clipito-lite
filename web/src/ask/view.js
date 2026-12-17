/* DOM of the ask box: the status line while it waits, the step bar and the help text. Texts from the API go in with textContent. */
import { showStatus, READING_DOCUMENT, THINKING, THINKING_HINT, WAKING_HINT, LONG_HINT } from '../status/index.js';

export const PLACEHOLDER = 'Di lo que necesitas';
export const MAX_REQUEST_LENGTH = 1000;
const UNDO_ALL_MS = 8000;
const UNDO_ALL_AFTER_LEAVE_MS = 2500;
const RATINGS = [
  [1, 'Respuesta útil', '<path d="M7 11v9H4v-9z"/><path d="M7 11l4-7c1.5 0 2.5 1 2.2 2.6L12.7 9H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.9 20H7"/>'],
  [0, 'Respuesta no útil', '<path d="M7 13V4H4v9z"/><path d="M7 13l4 7c1.5 0 2.5-1 2.2-2.6L12.7 15H19a2 2 0 0 0 2-2.3l-1.2-7A2 2 0 0 0 17.9 4H7"/>'],
];

const DEVICE_MODEL = 'chrome-on-device';

const TEXTS = {
  es: {
    aiAnswers: name => (name ? `Responde una IA (${name}). Puede equivocarse.` : 'Responde una IA. Puede equivocarse.'),
    chromeAnswers: 'Responde la IA de Chrome. Puede equivocarse.',
    localModel: 'modelo local',
    rulesLabel: 'Reglas',
    rulesTitle: 'Planeado con reglas, sin IA.',
    onlyQuestions: 'Hoy ya solo preguntas',
    translationHeading: name => `Traducción al ${name}`,
    pageLabel: 'Página',
    translationNote: 'Copia para leer. El documento no cambia.',
    translationPartial: 'Solo está traducido el principio del documento.',
    sameLanguage: 'El documento ya está en ese idioma.',
    noText: 'El documento no tiene texto que traducir.',
    translationFailed: 'No he podido traducir el documento ahora. Prueba de nuevo en un rato.',
    waking: 'Despertando…',
    asleep: 'El asistente no está disponible ahora. Prueba de nuevo en un rato.',
    paused: 'La IA de la demo está en pausa. Puedes usar tu propia clave de Anthropic.',
    useOwnKey: 'Usar mi clave',
    undoAll: 'Deshacer todo',
    nothingToUndo: 'Nada que deshacer',
    did: 'He hecho:',
    done: 'Hecho',
    cancelled: 'cancelado',
    change: 'Cambiar',
    cancel: 'Cancelar',
    changeDetail: (field, value) => `¿Cambiar ${field} a ${value}?`,
    details: { name: 'tu nombre', dni: 'tu DNI', address: 'tu domicilio', email: 'tu correo', phone: 'tu teléfono', iban: 'tu IBAN' },
    actions: {
      open_file: 'abrir un documento', delete_pages: 'borrar páginas', rotate_pages: 'girar páginas', move_page: 'mover una página', duplicate_pages: 'duplicar páginas',
      fill: 'rellenar los huecos', set_detail: 'cambiar un dato', sign: 'firmar',
      add_item: { date: 'poner la fecha', signature: 'añadir una firma', initials: 'poner las iniciales', stamp: 'poner el sello', text: 'añadir un texto', check: 'poner una marca', other: 'añadir un elemento' },
      replace_text: 'cambiar un texto', find_text: 'buscar un texto', download: 'descargar el documento', undo: 'deshacer', redo: 'rehacer',
      ask_user: { details: 'pedirte tus datos', signature: 'pedirte la firma', signer: 'preguntar quién firma', certificate: 'pedirte el certificado', other: 'pedirte un dato' },
      send: 'preparar el envío', remind: 'copiar el recordatorio', translate: 'traducir', remove_items: 'quitar lo añadido',
    },
    doing: {
      open_file: 'Abriendo un documento', delete_pages: 'Borrando páginas', rotate_pages: 'Girando páginas', move_page: 'Moviendo una página', duplicate_pages: 'Duplicando páginas',
      fill: 'Rellenando los huecos', set_detail: 'Cambiando un dato', sign: 'Firmando',
      add_item: { date: 'Poniendo la fecha', signature: 'Añadiendo una firma', initials: 'Poniendo las iniciales', stamp: 'Poniendo el sello', text: 'Añadiendo un texto', check: 'Poniendo una marca', other: 'Añadiendo un elemento' },
      replace_text: 'Cambiando un texto', find_text: 'Buscando un texto', download: 'Descargando el documento', undo: 'Deshaciendo', redo: 'Rehaciendo',
      ask_user: { details: 'Pidiéndote tus datos', signature: 'Pidiéndote la firma', signer: 'Preguntando quién firma', certificate: 'Pidiéndote el certificado', other: 'Pidiéndote un dato' },
      send: 'Preparando el envío', remind: 'Copiando el recordatorio', translate: 'Traduciendo', remove_items: 'Quitando lo añadido',
    },
  },
  en: {
    aiAnswers: name => (name ? `An AI (${name}) answers. It can be wrong.` : 'An AI answers. It can be wrong.'),
    chromeAnswers: "Chrome's AI answers. It can be wrong.",
    localModel: 'local model',
    rulesLabel: 'Rules',
    rulesTitle: 'Planned by rules, no AI.',
    onlyQuestions: 'Only questions for today',
    translationHeading: name => `${name} translation`,
    pageLabel: 'Page',
    translationNote: "A copy to read. The document doesn't change.",
    translationPartial: 'Only the start of the document is translated.',
    sameLanguage: 'The document is already in that language.',
    noText: 'The document has no text to translate.',
    translationFailed: "I couldn't translate the document right now. Try again in a while.",
    waking: 'Waking up…',
    asleep: 'The assistant is not available right now. Try again in a while.',
    paused: 'The demo AI is paused. You can use your own Anthropic key.',
    useOwnKey: 'Use my key',
    undoAll: 'Undo all',
    nothingToUndo: 'Nothing to undo',
    did: 'Done:',
    done: 'Done',
    cancelled: 'cancelled',
    change: 'Change',
    cancel: 'Cancel',
    changeDetail: (field, value) => `Change ${field} to ${value}?`,
    details: { name: 'your name', dni: 'your ID number', address: 'your address', email: 'your email', phone: 'your phone', iban: 'your IBAN' },
    actions: {
      open_file: 'opened a document', delete_pages: 'deleted pages', rotate_pages: 'rotated pages', move_page: 'moved a page', duplicate_pages: 'duplicated pages',
      fill: 'filled the blanks', set_detail: 'changed a detail', sign: 'signed',
      add_item: { date: 'added the date', signature: 'added a signature', initials: 'added initials', stamp: 'added the stamp', text: 'added a text', check: 'added a mark', other: 'added an item' },
      replace_text: 'replaced a text', find_text: 'found a text', download: 'downloaded the document', undo: 'undid', redo: 'redid',
      ask_user: { details: 'asked for your details', signature: 'asked for your signature', signer: 'asked who signs', certificate: 'asked for your certificate', other: 'asked you for a detail' },
      send: 'prepared the sending', remind: 'copied the reminder', translate: 'translated', remove_items: 'removed what you added',
    },
    doing: {
      open_file: 'Opening a document', delete_pages: 'Deleting pages', rotate_pages: 'Rotating pages', move_page: 'Moving a page', duplicate_pages: 'Duplicating pages',
      fill: 'Filling the blanks', set_detail: 'Changing a detail', sign: 'Signing',
      add_item: { date: 'Adding the date', signature: 'Adding a signature', initials: 'Adding initials', stamp: 'Adding the stamp', text: 'Adding a text', check: 'Adding a mark', other: 'Adding an item' },
      replace_text: 'Replacing a text', find_text: 'Finding a text', download: 'Downloading the document', undo: 'Undoing', redo: 'Redoing',
      ask_user: { details: 'Asking for your details', signature: 'Asking for your signature', signer: 'Asking who signs', certificate: 'Asking for your certificate', other: 'Asking you for a detail' },
      send: 'Preparing the sending', remind: 'Copying the reminder', translate: 'Translating', remove_items: 'Removing what you added',
    },
  },
};

const DETAIL_SHOWN = 60;

/* The question before set_detail saves a detail: «¿Cambiar tu DNI a 4471?». key is the schema's (id is the DNI); a long
   value is cut with «…». Returns '' for a key that is not one of the six details. */
export function detailQuestion(key, value, lang = 'es') {
  const t = TEXTS[lang === 'en' ? 'en' : 'es'];
  const field = t.details[key === 'id' ? 'dni' : key];
  if (!field) return '';
  const text = String(value ?? '').trim();
  return t.changeDetail(field, text.length > DETAIL_SHOWN ? `${text.slice(0, DETAIL_SHOWN - 1).trimEnd()}…` : text);
}

/* The name shown for a model id: «Claude Haiku 5.5» for claude-haiku-5-5, `local` («modelo local») for any other id,
   none for no id (the device model has its own sentence). The id itself stays in the AI mark of the PDF. */
export function modelName(model, local = TEXTS.es.localModel) {
  if (typeof model !== 'string' || !model) return '';
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)(?:-\d{8})?$/.exec(model);
  return claude ? `Claude ${claude[1][0].toUpperCase()}${claude[1].slice(1)} ${claude[2]}.${claude[3]}` : local;
}

/* Where a quote comes from when it is not a page: the note of the send that the app puts after the pages (api/guards/output.py). */
export const SEND_STATUS = 'send_status';
export const SEND_STATUS_LABEL = 'Estado del envío';

/* The quotes of an answer, each a button with «quote» and «pág. N» that calls onPage(N). A quote of the send note is no page:
   it shows «Estado del envío» and is plain text, with nothing to go to. The quote goes in as text and keeps its language; the
   label is translated with the rest of the app. Returns null without quotes. */
export function quoteList(root, evidence, { onPage = () => {} } = {}) {
  const isPage = item => Number.isInteger(item.page) && item.page >= 1;
  const quotes = (Array.isArray(evidence) ? evidence : [])
    .filter(item => typeof item?.quote === 'string' && item.quote.trim() && (item.source === SEND_STATUS || isPage(item)));
  if (!quotes.length) return null;
  const list = root.createElement('div');
  list.className = 'quotes';
  for (const item of quotes) {
    const status = item.source === SEND_STATUS;
    const quote = root.createElement(status ? 'p' : 'button');
    quote.className = status ? 'quote status' : 'quote';
    const text = root.createElement('span');
    text.className = 'a-noi18n';
    text.textContent = `«${item.quote.trim()}»`;
    const label = root.createElement('small');
    label.textContent = status ? SEND_STATUS_LABEL : `pág. ${item.page}`;
    quote.append(text, ' ', label);
    if (!status) {
      quote.type = 'button';
      quote.addEventListener('click', () => onPage(item.page));
    }
    list.append(quote);
  }
  return list;
}

export function createAskView(root = document, { onTip = () => {}, lang = 'es' } = {}) {
  // lang may be a function: the chat's language changes with what the person types (chat-lang.js)
  const langOf = typeof lang === 'function' ? lang : () => lang;
  const texts = new Proxy({}, { get: (_, key) => TEXTS[langOf() === 'en' ? 'en' : 'es'][key] });
  let currentModel = null;
  let currentRoute = null;
  const input = root.querySelector('#askIn');
  const out = root.querySelector('#askOut');
  const send = root.querySelector('#askForm .go');
  let bar = null;
  let finishedBar = null;
  let removeTimer = null;
  let onRate = null;
  let chosen = null;

  input.maxLength = MAX_REQUEST_LENGTH;

  function syncSend() {
    send.disabled = !input.value.trim();
  }

  let waiting = null; // the status line of the box while it waits

  /* One status line in the box: kind is the class of its answer (waiting or waking). */
  function waitLine(kind, opts) {
    waiting?.close();
    const line = root.createElement('div');
    line.className = `answer glass ${kind}`;
    out.replaceChildren(line);
    waiting = showStatus({ ...opts, mount: line, lang: langOf(), doc: root });
  }

  /* While the box reads the document; showThinking() once the request goes to the model. */
  function startWaiting() {
    hideFinished();
    send.disabled = true;
    waitLine('waiting', { text: READING_DOCUMENT, hint: LONG_HINT });
    // what she sees is three soft dots, as in a chat; the words stay for screen readers
    const dots = root.createElement('span');
    dots.className = 'typing';
    dots.setAttribute('aria-hidden', 'true');
    dots.append(root.createElement('i'), root.createElement('i'), root.createElement('i'));
    out.querySelector('.waiting')?.prepend(dots);
  }

  function showThinking() {
    if (out.querySelector('.waiting')) waiting?.update({ text: THINKING, hint: THINKING_HINT });
  }

  /* Swaps the line for the calm «Waking up…» while the API wakes, and says why at once. */
  function showWaking() {
    if (out.querySelector('.waking')) return;
    waitLine('waking', { text: texts.waking, hint: WAKING_HINT, hintAfterMs: 0 });
  }

  /* One calm line in the box, with an optional button: action is { label, onClick }. */
  function showNotice(text, action = null) {
    const line = root.createElement('div');
    line.className = 'answer glass notice';
    const message = root.createElement('span');
    message.textContent = text;
    line.append(message);
    if (action) {
      const button = root.createElement('button');
      button.type = 'button';
      button.className = 'btn g notice-btn';
      button.textContent = action.label;
      button.addEventListener('click', action.onClick);
      line.append(button);
    }
    out.replaceChildren(line);
    syncSend();
  }

  function stopWaiting() {
    if (out.querySelector('.waiting, .waking, .pending')) out.innerHTML = '';
    waiting?.close();
    waiting = null;
    syncSend();
  }

  /* What the model is doing while it answers (a streamed event): a step it starts, as «Rellenando los huecos» next to the
     dots, or the draft of its answer. Nothing runs from here: the steps run only after the API validates them, and the
     validated answer replaces the draft. event: { type: 'step', name } or { type: 'text', text }. */
  function showProgress(event) {
    const bubble = out.querySelector('.answer.pending') ?? out.querySelector('.answer.waiting, .answer.waking') ?? out.querySelector('.dots')?.closest('.answer');
    if (!bubble) return;
    bubble.classList.add('pending');
    if (event?.type === 'step') {
      const doing = nameIn(texts.doing, { name: event.name });
      if (!doing || bubble.querySelector('.anstext')) return;
      let line = bubble.querySelector('.doing');
      if (!line) {
        line = root.createElement('span');
        line.className = 'doing';
        bubble.append(line);
      }
      line.textContent = doing;
    } else if (event?.type === 'text' && typeof event.text === 'string' && event.text.trim()) {
      let draft = bubble.querySelector('.anstext');
      if (!draft) {
        draft = root.createElement('span');
        draft.className = 'anstext draft';
        waiting?.close(); // the draft takes the place of the status line
        waiting = null;
        bubble.replaceChildren(draft);
      }
      draft.textContent = event.text;
    }
  }

  /* The tooltip of the IA label: which AI answers, by the model that did. */
  function aiTitle(model, language = langOf(), route = null) {
    const t = TEXTS[language === 'en' ? 'en' : 'es'];
    if (route === 'rules') return t.rulesTitle;
    return model === DEVICE_MODEL ? t.chromeAnswers : t.aiAnswers(modelName(model, t.localModel));
  }

  /* Heading and note of a translated copy, and the text of each reason it could not be made. */
  function translationLabels(language, { partial = false } = {}) {
    let name = language;
    try {
      name = new Intl.DisplayNames([langOf() === 'en' ? 'en' : 'es'], { type: 'language' }).of(language) || language;
    } catch { /* an unknown code is shown as it is */ }
    return {
      pageLabel: texts.pageLabel,
      heading: texts.translationHeading(langOf() === 'en' ? name : name.toLowerCase()),
      note: partial ? `${texts.translationNote} ${texts.translationPartial}` : texts.translationNote,
    };
  }

  function translationFailure(reason) {
    return reason === 'same_language' ? texts.sameLanguage : reason === 'no_text' ? texts.noText : texts.translationFailed;
  }

  /* Names the model that answered in the IA label of the answer and of the step bar. With route «rules» the label
     says that rules planned it, without AI. The answer carries the label only when a model answered or the rules planned:
     a blocked answer or a message of the app (model null) has none, so it is added or removed here. */
  function showModel(model, route = null) {
    currentModel = typeof model === 'string' && model ? model : null;
    currentRoute = route === 'rules' ? 'rules' : null;
    const title = aiTitle(currentModel, langOf(), currentRoute);
    const mark = tag => {
      tag.title = title;
      if (currentRoute) tag.textContent = texts.rulesLabel;
    };
    const labelled = Boolean(currentModel || currentRoute);
    for (const answer of out.querySelectorAll('.answer:not(.notice):not(.waking)')) {
      if (answer.classList.contains('waiting') || answer.querySelector('.dots') || answer.classList.contains('pending')) continue;
      const tag = answer.querySelector(':scope > .ansmeta > .ai');
      if (!labelled) {
        tag?.remove();
        dropEmptyMeta(answer);
      } else if (tag) mark(tag);
      else metaRow(answer).prepend(aiTag());
    }
    bar?.querySelectorAll('.ai').forEach(mark);
  }

  /* The quiet row at the foot of an answer that holds its IA label and thumbs; made on first use. */
  function metaRow(answer) {
    let meta = answer.querySelector(':scope > .ansmeta');
    if (!meta) {
      meta = root.createElement('div');
      meta.className = 'ansmeta';
      answer.append(meta);
    }
    return meta;
  }

  function dropEmptyMeta(answer) {
    const meta = answer.querySelector(':scope > .ansmeta');
    if (meta && !meta.children.length) meta.remove();
  }

  function aiTag() {
    const tag = root.createElement('abbr');
    tag.className = 'ai';
    tag.tabIndex = 0;
    tag.title = aiTitle(currentModel, langOf(), currentRoute);
    tag.textContent = currentRoute ? texts.rulesLabel : 'IA';
    tag.onclick = () => onTip(tag.title);
    return tag;
  }

  function feedbackIcons() {
    const group = root.createElement('span');
    group.className = 'fb';
    for (const [value, label, path] of RATINGS) {
      const button = root.createElement('button');
      button.type = 'button';
      button.className = 'fbb';
      button.dataset.value = String(value);
      button.setAttribute('aria-label', label);
      button.title = label;
      button.setAttribute('aria-pressed', String(chosen === value));
      button.disabled = chosen !== null;
      button.innerHTML = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
      button.onclick = () => onRate?.(value);
      group.appendChild(button);
    }
    return group;
  }

  /* Arms the thumbs of the request in progress, or removes them with null. */
  function setFeedback(handler) {
    onRate = handler;
    chosen = null;
    root.querySelectorAll('.fb').forEach(group => group.remove());
    out.querySelectorAll('.answer').forEach(dropEmptyMeta);
  }

  /* The thumbs of the answer, in its meta row: after its IA label, or alone in an answer without one (a blocked answer). */
  function showAnswerFeedback() {
    const answer = out.querySelector('.answer:not(.notice):not(.waking)');
    if (!onRate || !answer || answer.matches('.waiting') || answer.querySelector('.fb')) return;
    const tag = answer.querySelector(':scope > .ansmeta > .ai');
    if (tag) tag.after(feedbackIcons());
    else metaRow(answer).prepend(feedbackIcons());
  }

  /* Marks the chosen thumb and disables both, in the bar and in the answer. */
  function markFeedback(value) {
    chosen = value;
    root.querySelectorAll('.fbb').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.value) === value));
      button.disabled = true;
    });
  }

  /* The words of a step in a list of names (texts.actions or texts.doing): by tool, and by type or window for add_item and ask_user. */
  function nameIn(list, step) {
    const { name, input } = typeof step === 'string' ? { name: step } : step ?? {};
    const words = list[name];
    return words && typeof words === 'object' ? words[input?.type ?? input?.window] ?? words.other : words;
  }

  /* The bar while a step runs: «Paso k de n» and what that step is doing («Rellenando los huecos»). step: { name, input }. */
  function showSteps(k, n, step) {
    clearTimeout(removeTimer);
    if (!bar?.isConnected) {
      bar = root.createElement('div');
      bar.className = 'agent glass';
      bar.setAttribute('role', 'status');
      root.body.appendChild(bar);
    }
    const tag = aiTag();
    const label = root.createElement('b');
    label.textContent = `Paso ${k} de ${n}`;
    const doing = step ? nameIn(texts.doing, step) : '';
    const now = doing ? [root.createElement('span')] : [];
    if (doing) now[0].textContent = doing;
    bar.replaceChildren(tag, ...(onRate ? [feedbackIcons()] : []), label, ...now);
  }

  /* The name of each step done, once each and in order: «Rellenar los huecos», «Firmar», «Poner la fecha». steps: [{ name, input }] or names. */
  function stepNames(steps = []) {
    return [...new Set(steps.map(step => nameIn(texts.actions, step)).filter(Boolean))];
  }

  /* The list of what was done, each with its ✓. */
  function doneList(steps) {
    return stepNames(steps).map(name => {
      const item = root.createElement('span');
      item.className = 'did';
      const tick = root.createElement('i');
      tick.setAttribute('aria-hidden', 'true');
      tick.textContent = '✓';
      item.append(tick, `${name[0].toUpperCase()}${name.slice(1)}`);
      return item;
    });
  }

  /* A step the person cancelled, without ✓: «Rellenar los huecos · cancelado». */
  function cancelledItem(step) {
    const name = nameIn(texts.actions, step);
    if (!name) return [];
    const item = root.createElement('span');
    item.className = 'did off';
    item.textContent = `${name[0].toUpperCase()}${name.slice(1)} · ${texts.cancelled}`;
    return [item];
  }

  /* Ends the bar with «Hecho» and the list of the steps done (done: [{ name, input }]), and after them the step the person
     cancelled, if any (cancelled: { name, input }), without ✓; «Hecho» only shows when a step was done. With onUndoAll it adds
     the «Undo all» button and stays like a notice with a button: 8 s, paused while the mouse is over it, 2.5 s more after it leaves. */
  function finishSteps({ onUndoAll, done: steps = [], cancelled = null } = {}) {
    if (!bar) return;
    const list = [...doneList(steps), ...(cancelled ? cancelledItem(cancelled) : [])];
    const label = root.createElement('b');
    label.textContent = texts.done;
    const done = steps.length ? [label] : [];
    const finished = bar;
    bar = null;
    finished.classList.toggle('list', list.length > 0);
    if (!onUndoAll) {
      finished.replaceChildren(...(onRate ? [aiTag(), feedbackIcons()] : []), ...done, ...list);
      removeTimer = setTimeout(() => finished.remove(), 1400 + 600 * list.length);
      return;
    }
    const button = root.createElement('button');
    button.type = 'button';
    button.className = 'btn g undoall';
    button.textContent = texts.undoAll;
    button.addEventListener('click', () => {
      hideFinished();
      onUndoAll();
    });
    finished.replaceChildren(aiTag(), ...(onRate ? [feedbackIcons()] : []), ...done, ...list, button);
    const leave = delay => { clearTimeout(removeTimer); removeTimer = setTimeout(hideFinished, delay); };
    finished.addEventListener('mouseenter', () => clearTimeout(removeTimer));
    finished.addEventListener('mouseleave', () => leave(UNDO_ALL_AFTER_LEAVE_MS));
    finishedBar = finished;
    leave(UNDO_ALL_MS);
  }

  function hideFinished() {
    clearTimeout(removeTimer);
    finishedBar?.remove();
    finishedBar = null;
  }

  function hideSteps() {
    hideFinished();
    bar?.remove();
    bar = null;
  }

  function showLimited(limited) {
    input.placeholder = limited ? texts.onlyQuestions : PLACEHOLDER;
  }

  function clearInput() {
    input.value = '';
    syncSend();
  }

  /* One line that says what the steps did, with the same names as the list of the bar. steps: [{ name, input }] or names. */
  function summary(steps) {
    return `${texts.did} ${stepNames(steps).join(', ')}.`;
  }

  return { input, texts, summary, stepNames, aiTitle, showModel, translationLabels, translationFailure, form: root.querySelector('#askForm'), startWaiting, showThinking, showWaking, showNotice, stopWaiting, showProgress, showSteps, finishSteps, setFeedback, showAnswerFeedback, markFeedback, hideSteps, showLimited, clearInput };
}
