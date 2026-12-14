/* DOM of the ask box: waiting dots, the step bar and the help text. Texts from the API go in with textContent. */
const AI_TITLE = 'Responde una IA (Claude Haiku 5.5). Puede equivocarse.';
export const PLACEHOLDER = 'Di lo que necesitas';
export const MAX_REQUEST_LENGTH = 1000;
const LOW_REMAINING = 3;
const RATINGS = [
  [1, 'Respuesta útil', '<path d="M7 11v9H4v-9z"/><path d="M7 11l4-7c1.5 0 2.5 1 2.2 2.6L12.7 9H19a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.9 20H7"/>'],
  [0, 'Respuesta no útil', '<path d="M7 13V4H4v9z"/><path d="M7 13l4 7c1.5 0 2.5-1 2.2-2.6L12.7 15H19a2 2 0 0 0 2-2.3l-1.2-7A2 2 0 0 0 17.9 4H7"/>'],
];

export function createAskView(root = document, { onTip = () => {} } = {}) {
  const input = root.querySelector('#askIn');
  const out = root.querySelector('#askOut');
  const send = root.querySelector('#askForm .go');
  let bar = null;
  let removeTimer = null;
  let onRate = null;
  let chosen = null;

  input.maxLength = MAX_REQUEST_LENGTH;

  function syncSend() {
    send.disabled = !input.value.trim();
  }

  function startWaiting() {
    send.disabled = true;
    out.innerHTML = '<div class="answer glass"><span class="dots"><i></i><i></i><i></i></span></div>';
  }

  function stopWaiting() {
    if (out.querySelector('.dots')) out.innerHTML = '';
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

  function finishSteps() {
    if (!bar) return;
    const done = root.createElement('b');
    done.textContent = 'Hecho';
    bar.replaceChildren(...(onRate ? [aiTag(), feedbackIcons()] : []), done);
    const finished = bar;
    bar = null;
    removeTimer = setTimeout(() => finished.remove(), 1400);
  }

  function hideSteps() {
    clearTimeout(removeTimer);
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

  return { input, form: root.querySelector('#askForm'), startWaiting, stopWaiting, showSteps, finishSteps, setFeedback, showAnswerFeedback, markFeedback, hideSteps, showRemaining, clearInput };
}
