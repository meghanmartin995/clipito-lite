/* The conversation of this document above the box (#211): a small «Conversación (N)» handle that opens upward into the list of past
   turns. Each turn shows what the person asked, the steps done and the answer with its quotes. Closed by default; Esc or a click
   outside closes it. Texts go in with textContent; the turns come with the saved details already shown as they are. */
import { quoteList } from './view.js';

const TEXTS = {
  es: { label: n => `Conversación (${n})`, list: 'Conversación con el asistente sobre este documento', older: n => `${n} peticiones anteriores` },
  en: { label: n => `Conversation (${n})`, list: 'Conversation with the assistant about this document', older: n => `${n} earlier requests` },
};

/* root: the document; stepNames(steps) names the steps as the step bar does; onPage(n) goes to a page. */
export function createConversationView(root = document, { lang = 'es', stepNames = () => [], cancelledName = () => '', onPage = () => {} } = {}) {
  const texts = TEXTS[lang === 'en' ? 'en' : 'es'];
  const box = root.querySelector('.ask');
  const out = root.querySelector('#askOut');
  const wrap = root.createElement('div');
  wrap.className = 'convo';
  wrap.hidden = true;
  const list = root.createElement('div');
  list.className = 'convo-list';
  list.id = 'convoList';
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', texts.list);
  list.tabIndex = -1;
  list.hidden = true;
  const handle = root.createElement('button');
  handle.type = 'button';
  handle.className = 'convo-handle';
  handle.setAttribute('aria-expanded', 'false');
  handle.setAttribute('aria-controls', list.id);
  wrap.append(list, handle);
  box?.insertBefore(wrap, out);

  let turns = [];
  let dropped = 0;
  let asking = null; // a question of the app waiting in the conversation: { text, options: [{ label, fn }] }

  const isOpen = () => !list.hidden;

  function close() {
    if (!isOpen()) return;
    list.hidden = true;
    handle.setAttribute('aria-expanded', 'false');
  }

  function open() {
    if (!turns.length && !asking) return;
    render();
    list.hidden = false;
    handle.setAttribute('aria-expanded', 'true');
    list.scrollTop = list.scrollHeight; // the latest turn, next to the box
  }

  // One tap opens or closes it; a drag up on the handle pulls the list up, a drag down on the handle or the list puts it back.
  const DRAG = 24;
  let drag = null;
  let dragged = false;
  const startDrag = event => {
    if (event.button !== undefined && event.button !== 0) return;
    drag = { y: event.clientY, top: event.currentTarget === list ? list.scrollTop : 0 };
    // The handle keeps the pointer while it drags; the list does not, so a tap on a quote still lands on the quote.
    if (event.currentTarget === handle) {
      try { handle.setPointerCapture(event.pointerId); } catch { /* an old browser drags only while over the handle */ }
    }
  };
  const moveDrag = event => {
    if (!drag) return;
    const dy = event.clientY - drag.y;
    if (dy < -DRAG && !isOpen()) { open(); dragged = true; drag = null; }
    else if (dy > DRAG && isOpen() && drag.top <= 0) { close(); dragged = true; drag = null; }
  };
  const endDrag = () => { drag = null; };
  for (const target of [handle, list]) {
    target.addEventListener('pointerdown', startDrag);
    target.addEventListener('pointermove', moveDrag);
    target.addEventListener('pointerup', endDrag);
    target.addEventListener('pointercancel', endDrag);
  }
  handle.style.touchAction = 'none';
  handle.addEventListener('click', () => {
    if (dragged) { dragged = false; return; }
    if (isOpen()) close();
    else open();
  });
  root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && isOpen()) {
      close();
      // after a question of the app, the focus goes back to where it was when it came (#237)
      (asking && askedFrom?.isConnected && askedFrom.offsetParent !== null ? askedFrom : handle).focus();
    }
  });
  root.addEventListener('pointerdown', event => {
    if (isOpen() && !asking && !wrap.contains(event.target)) close();
  });

  function turnItem(turn) {
    const item = root.createElement('article');
    item.className = 'convo-turn';
    const asked = root.createElement('p');
    asked.className = 'convo-req';
    asked.textContent = turn.request;
    item.append(asked);
    const names = stepNames(turn.steps ?? []);
    const cancelled = turn.cancelled ? cancelledName(turn.cancelled) : '';
    if (names.length || cancelled) {
      const steps = root.createElement('p');
      steps.className = 'convo-steps';
      for (const name of names) {
        const step = root.createElement('span');
        step.className = 'did';
        const tick = root.createElement('i');
        tick.setAttribute('aria-hidden', 'true');
        tick.textContent = '✓';
        step.append(tick, `${name[0].toUpperCase()}${name.slice(1)}`);
        steps.append(step);
      }
      if (cancelled) {
        const step = root.createElement('span');
        step.className = 'did off';
        step.textContent = cancelled;
        steps.append(step);
      }
      item.append(steps);
    }
    if (turn.answer?.text) {
      const answer = root.createElement('p');
      answer.className = 'convo-ans';
      answer.textContent = turn.answer.text;
      item.append(answer);
      const quotes = quoteList(root, turn.answer.evidence, {
        onPage: n => {
          close();
          onPage(n);
        },
      });
      if (quotes) item.append(quotes);
    }
    return item;
  }

  // The question waiting for an answer, last in the list: its text and one chip per answer.
  function askItem() {
    const item = root.createElement('article');
    item.className = 'convo-turn convo-ask';
    if (asking.request) {
      const asked = root.createElement('p');
      asked.className = 'convo-req';
      asked.textContent = asking.request;
      item.append(asked);
    }
    const text = root.createElement('p');
    text.className = 'convo-ans';
    text.textContent = asking.text;
    const chips = root.createElement('div');
    chips.className = 'convo-chips';
    for (const option of asking.options) {
      const chip = root.createElement('button');
      chip.type = 'button';
      chip.textContent = option.label;
      chip.onclick = () => option.fn();
      chips.append(chip);
    }
    item.append(text, chips);
    return item;
  }

  function render() {
    const items = turns.map(turnItem);
    if (asking) items.push(askItem());
    if (dropped) {
      const older = root.createElement('p');
      older.className = 'convo-older';
      older.textContent = texts.older(dropped);
      items.unshift(older);
    }
    list.replaceChildren(...items);
  }

  /* Shows the turns of the open document ([{ request, steps, cancelled?, answer? }], oldest first) and how many storage dropped. */
  function show(next = [], droppedCount = 0) {
    turns = Array.isArray(next) ? next : [];
    dropped = droppedCount > 0 ? droppedCount : 0;
    const count = turns.length + dropped;
    wrap.hidden = count === 0 && !asking;
    handle.textContent = texts.label(count);
    if (!turns.length && !asking) close();
    else if (isOpen()) {
      render();
      list.scrollTop = list.scrollHeight;
    }
  }

  /* A question of the app inside the conversation (the side to fill or sign as): the list opens with it last, under the request
     that led to it (request, while it runs), and one chip per answer, options [{ label, fn }]. endAsk takes it away. */
  let askedFrom = null; // what had the focus when the question came
  function ask(text, options, request = '') {
    const active = root.activeElement;
    askedFrom = active && active !== root.body && !list.contains(active) ? active : askedFrom;
    asking = { text, options, request };
    wrap.hidden = false;
    handle.textContent = texts.label(turns.length + dropped);
    handle.hidden = turns.length + dropped === 0;
    open();
    list.scrollTop = list.scrollHeight;
    list.querySelector('.convo-ask .convo-chips button')?.focus({ preventScroll: true }); // a question takes the focus on its first answer (#237)
  }

  function endAsk() {
    if (!asking) return;
    asking = null;
    handle.hidden = false;
    render();
    if (!turns.length) {
      close();
      wrap.hidden = dropped === 0;
    }
  }

  return { show, open, close, isOpen, handle, list, ask, endAsk };
}
