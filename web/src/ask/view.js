/* DOM of the ask box: waiting dots, the step bar and the help text. Texts from the API go in with textContent. */
const AI_TITLE = 'Responde una IA (Claude Haiku 5.5). Puede equivocarse.';
export const PLACEHOLDER = 'Di lo que necesitas';
export const MAX_REQUEST_LENGTH = 1000;
const LOW_REMAINING = 3;
const UNDO_ALL_MS = 8000;
const UNDO_ALL_AFTER_LEAVE_MS = 2500;
const RATINGS = [
  [1, 'Respuesta útil', '<path d="M7 11v9H4v-9z"/><path d="M7 11l4-7c1.5 0 2.5 1 2.2 2.6L12.7 9H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.9 20H7"/>'],
  [0, 'Respuesta no útil', '<path d="M7 13V4H4v9z"/><path d="M7 13l4 7c1.5 0 2.5-1 2.2-2.6L12.7 15H19a2 2 0 0 0 2-2.3l-1.2-7A2 2 0 0 0 17.9 4H7"/>'],
];

const TEXTS = {
  es: {
    waking: 'Despertando…',
    asleep: 'El asistente no está disponible ahora. Prueba de nuevo en un rato.',
    paused: 'La IA de la demo está en pausa. Puedes usar tu propia clave de Anthropic.',
    useOwnKey: 'Usar mi clave',
    undoAll: 'Deshacer todo',
    nothingToUndo: 'Nada que deshacer',
    did: 'He hecho:',
    actions: {
      open_file: 'abrir un documento', delete_pages: 'borrar páginas', rotate_pages: 'girar páginas', move_page: 'mover una página',
      fill: 'rellenar los huecos', set_detail: 'cambiar un dato', sign: 'firmar', add_item: 'añadir un elemento',
      replace_text: 'cambiar un texto', find_text: 'buscar un texto', download: 'descargar el documento', undo: 'deshacer',
      redo: 'rehacer', ask_user: 'pedirte un dato', send: 'preparar el envío', remind: 'copiar el recordatorio', translate: 'traducir',
    },
  },
  en: {
    waking: 'Waking up…',
    asleep: 'The assistant is not available right now. Try again in a while.',
    paused: 'The demo AI is paused. You can use your own Anthropic key.',
    useOwnKey: 'Use my key',
    undoAll: 'Undo all',
    nothingToUndo: 'Nothing to undo',
    did: 'Done:',
    actions: {
      open_file: 'opened a document', delete_pages: 'deleted pages', rotate_pages: 'rotated pages', move_page: 'moved a page',
      fill: 'filled the blanks', set_detail: 'changed a detail', sign: 'signed', add_item: 'added an item',
      replace_text: 'replaced a text', find_text: 'found a text', download: 'downloaded the document', undo: 'undid',
      redo: 'redid', ask_user: 'asked you for a detail', send: 'prepared the sending', remind: 'copied the reminder', translate: 'translated',
    },
  },
};

export function createAskView(root = document, { onTip = () => {}, lang = 'es' } = {}) {
  const texts = TEXTS[lang === 'en' ? 'en' : 'es'];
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

  function startWaiting() {
    hideFinished();
    send.disabled = true;
    out.innerHTML = '<div class="answer glass"><span class="dots"><i></i><i></i><i></i></span></div>';
  }

  /* Swaps the dots for the calm «Waking up…» line while the API wakes. */
  function showWaking() {
    if (out.querySelector('.waking')) return;
    const line = root.createElement('div');
    line.className = 'answer glass waking';
    line.setAttribute('role', 'status');
    line.textContent = texts.waking;
    out.replaceChildren(line);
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
    if (out.querySelector('.dots, .waking')) out.innerHTML = '';
    syncSend();
  }

  function aiTag() {
    const tag = root.createElement('abbr');
    tag.className = 'ai';
    tag.tabIndex = 0;
    tag.title = AI_TITLE;
    tag.textContent = 'IA';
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
  }

  function showAnswerFeedback() {
    const tag = out.querySelector('.answer .ai');
    if (!onRate || !tag || out.querySelector('.answer .fb')) return;
    tag.after(feedbackIcons());
  }

  /* Marks the chosen thumb and disables both, in the bar and in the answer. */
  function markFeedback(value) {
    chosen = value;
    root.querySelectorAll('.fbb').forEach(button => {
      button.setAttribute('aria-pressed', String(Number(button.dataset.value) === value));
      button.disabled = true;
    });
  }

  function showSteps(k, n) {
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
    bar.replaceChildren(tag, ...(onRate ? [feedbackIcons()] : []), label);
  }

  /* Ends the bar. With onUndoAll it adds the «Undo all» button and stays like a notice with a button:
     8 s, paused while the mouse is over it, 2.5 s more after it leaves. */
  function finishSteps({ onUndoAll } = {}) {
    if (!bar) return;
    const done = root.createElement('b');
    done.textContent = 'Hecho';
    const finished = bar;
    bar = null;
    if (!onUndoAll) {
      finished.replaceChildren(...(onRate ? [aiTag(), feedbackIcons()] : []), done);
      removeTimer = setTimeout(() => finished.remove(), 1400);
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
    finished.replaceChildren(aiTag(), ...(onRate ? [feedbackIcons()] : []), done, button);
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

  function showRemaining(left) {
    input.placeholder = left <= 0
      ? 'Límite de hoy alcanzado'
      : left <= LOW_REMAINING ? `${PLACEHOLDER} · te quedan ${left}` : PLACEHOLDER;
  }

  function clearInput() {
    input.value = '';
    syncSend();
  }

  /* One line that says what the steps did, from the names of the actions. */
  function summary(names) {
    const parts = names.map(name => texts.actions[name]).filter(Boolean);
    return `${texts.did} ${[...new Set(parts)].join(', ')}.`;
  }

  return { input, texts, summary, form: root.querySelector('#askForm'), startWaiting, showWaking, showNotice, stopWaiting, showSteps, finishSteps, setFeedback, showAnswerFeedback, markFeedback, hideSteps, showRemaining, clearInput };
}
