/* DOM of the ask box: waiting dots, the step bar and the help text. Texts from the API go in with textContent. */
const AI_TITLE = 'Responde una IA (Claude Haiku 5.5). Puede equivocarse.';
export const PLACEHOLDER = 'Di lo que necesitas';
export const MAX_REQUEST_LENGTH = 1000;
const LOW_REMAINING = 3;

export function createAskView(root = document, { onTip = () => {} } = {}) {
  const input = root.querySelector('#askIn');
  const out = root.querySelector('#askOut');
  const send = root.querySelector('#askForm .go');
  let bar = null;
  let removeTimer = null;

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

  function showSteps(k, n) {
    clearTimeout(removeTimer);
    if (!bar?.isConnected) {
      bar = root.createElement('div');
      bar.className = 'agent glass';
      bar.setAttribute('role', 'status');
      root.body.appendChild(bar);
    }
    const tag = root.createElement('abbr');
    tag.className = 'ai';
    tag.tabIndex = 0;
    tag.title = AI_TITLE;
    tag.textContent = 'IA';
    tag.onclick = () => onTip(tag.title);
    const label = root.createElement('b');
    label.textContent = `Paso ${k} de ${n}`;
    bar.replaceChildren(tag, label);
  }

  function finishSteps() {
    if (!bar) return;
    const done = root.createElement('b');
    done.textContent = 'Hecho';
    bar.replaceChildren(done);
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

  return { input, form: root.querySelector('#askForm'), startWaiting, stopWaiting, showSteps, finishSteps, hideSteps, showRemaining, clearInput };
}
