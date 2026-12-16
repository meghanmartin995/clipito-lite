/* The conversation of this document inside the box (#211). One icon, «Ampliar», expands the box into a taller panel with every
   past turn (what the person asked, the steps done and the answer with its quotes), newest last, next to the field; «Reducir»
   folds it back. Folded, the icon sits next to the × of the last answer, or in the field when there is no answer on screen.
   A question of the app (the side to fill or sign as) shows in the same panel, expanded or not, with one chip per answer.
   Texts go in with textContent; the turns come with the saved details already shown as they are. */
import { quoteList } from './view.js';

const TEXTS = {
  es: { expand: 'Ampliar', reduce: 'Reducir', list: 'Conversación con el asistente sobre este documento', older: n => `${n} peticiones anteriores` },
  en: { expand: 'Expand', reduce: 'Reduce', list: 'Conversation with the assistant about this document', older: n => `${n} earlier requests` },
};

const ICONS = {
  expand: '<path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9"/>',
  reduce: '<path d="M13 7H9V3M3 9h4v4M9 7l4.5-4.5M7 9l-4.5 4.5"/>',
};

/* root: the document; stepNames(steps) names the steps as the step bar does; onPage(n) goes to a page. */
export function createConversationView(root = document, { lang = 'es', stepNames = () => [], cancelledName = () => '', onPage = () => {} } = {}) {
  const texts = TEXTS[lang === 'en' ? 'en' : 'es'];
  const box = root.querySelector('.ask');
  const out = root.querySelector('#askOut');
  const form = root.querySelector('#askForm');
  const wrap = root.createElement('div');
  wrap.className = 'convo';
  wrap.hidden = true;
  const list = root.createElement('div');
  list.className = 'convo-list';
  list.id = 'convoList';
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', texts.list);
  list.tabIndex = -1;
  const toggle = root.createElement('button');
  toggle.type = 'button';
  toggle.className = 'convo-expand';
  toggle.setAttribute('aria-controls', list.id);
  toggle.hidden = true;
  wrap.append(list);
  box?.insertBefore(wrap, out);

  let turns = [];
  let dropped = 0;
  let wide = false;
  let asking = null; // a question of the app waiting in the conversation: { text, options: [{ label, fn }], request }
  let askedFrom = null; // what had the focus when the question came

  const isOpen = () => wide;
  const hasTurns = () => turns.length + dropped > 0;

  function paintToggle() {
    const label = wide ? texts.reduce : texts.expand;
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    toggle.setAttribute('aria-expanded', String(wide));
    toggle.innerHTML = `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${wide ? ICONS.reduce : ICONS.expand}</svg>`;
  }

  // The last answer on screen that the list already holds: hidden while the panel is open, so it does not show twice.
  function markShown() {
    const lastAnswer = turns.at(-1)?.answer?.text ?? '';
    for (const card of out?.querySelectorAll(':scope > .answer') ?? []) {
      const text = card.querySelector('.anstext')?.textContent ?? '';
      card.classList.toggle('convo-dup', !!lastAnswer && text === lastAnswer && !card.classList.contains('guide'));
    }
  }

  // Where the icon goes: the panel while it shows, else next to the × of the last answer, else in the field.
  function place() {
    markShown();
    const card = [...(out?.querySelectorAll(':scope > .answer') ?? [])].reverse().find(a => a.querySelector(':scope > .ansx'));
    let host = null;
    if (!wrap.hidden) host = wrap;
    else if (!hasTurns() && !wide) host = null;
    else if (card) host = card;
    else host = form;
    toggle.hidden = !host;
    if (!host) return;
    if (host === card) host.insertBefore(toggle, card.querySelector(':scope > .ansx'));
    else if (host === form) form.insertBefore(toggle, form.querySelector('.model-chip') ?? form.querySelector('.ownkey-btn') ?? form.querySelector('.go'));
    else if (toggle.parentElement !== wrap) wrap.prepend(toggle);
  }
  if (out && typeof MutationObserver === 'function') new MutationObserver(() => place()).observe(out, { childList: true });

  function layout() {
    wrap.hidden = !wide && !asking;
    wrap.classList.toggle('only-ask', !wide);
    box?.classList.toggle('convo-wide', wide);
    paintToggle();
    place();
  }

  function close() {
    if (!wide) return;
    wide = false;
    layout();
  }

  /* Expands the box. force: also without turns yet, for a fill that runs as a conversation in it. */
  let byApp = false; // the app expanded it (a fill), and the person has not touched the icon since
  function open({ force = false } = {}) {
    if (!force && !hasTurns() && !asking) return;
    byApp = force;
    wide = true;
    render();
    layout();
    list.scrollTop = list.scrollHeight; // the latest turn, next to the field
  }

  /* Folds the panel only when the app expanded it: what the person expanded stays. */
  function foldIfApp() {
    if (byApp) close();
    byApp = false;
  }

  toggle.addEventListener('click', () => {
    byApp = false;
    const had = root.activeElement === toggle;
    if (wide) close();
    else open();
    if (had && !toggle.hidden) toggle.focus({ preventScroll: true });
  });
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (asking) {
      // after a question of the app, the focus goes back to where it was when it came (#237)
      if (askedFrom?.isConnected && askedFrom.offsetParent !== null) askedFrom.focus();
      return;
    }
    if (wide) {
      close();
      if (!toggle.hidden) toggle.focus({ preventScroll: true });
    }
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
    if (!hasTurns() && !asking) wide = false;
    render();
    layout();
    if (wide || asking) list.scrollTop = list.scrollHeight;
  }

  /* A question of the app inside the conversation (the side to fill or sign as): it shows last in the panel, under the request
     that led to it (request, while it runs), with one chip per answer, options [{ label, fn }]. Folded, the panel shows only the
     question. endAsk takes it away. */
  function ask(text, options, request = '') {
    const active = root.activeElement;
    askedFrom = active && active !== root.body && !wrap.contains(active) ? active : askedFrom;
    asking = { text, options, request };
    render();
    layout();
    list.scrollTop = list.scrollHeight;
    list.querySelector('.convo-ask .convo-chips button')?.focus({ preventScroll: true }); // a question takes the focus on its first answer (#237)
  }

  function endAsk() {
    if (!asking) return;
    asking = null;
    if (!hasTurns()) wide = false;
    render();
    layout();
  }

  paintToggle();
  return { show, open, close, foldIfApp, isOpen, toggle, list, ask, endAsk };
}
