/* The chat of the ask box (#211): one container, like a chatbot. The thread sits above the field, inside the same rounded box:
   what the person asked or answered on the right in small bubbles, what the app says on the left as plain text, the chips of a
   question under it, and the field at the foot. With no conversation yet the box is only the field. The thread scrolls, newest
   last; «Ampliar» makes it bigger and the chevron down hides it until the next message (the chevron up in the field shows it again).
   The thread is: the saved turns of this document (request, steps and answer), the notes of this visit (a question of the app
   and the answer the person gave, in the order they came), the question waiting for an answer, then #askOut (the last message)
   and #nextStep (the next step with its chips). Texts go in with textContent. */
import { quoteList } from './view.js';

const TEXTS = {
  es: { expand: 'Ampliar', reduce: 'Reducir', fold: 'Ocultar conversación', reopen: 'Ver conversación', clear: 'Borrar conversación', list: 'Conversación con el asistente sobre este documento', older: n => `${n} peticiones anteriores` },
  en: { expand: 'Expand', reduce: 'Reduce', fold: 'Hide conversation', reopen: 'Show conversation', clear: 'Clear conversation', list: 'Conversation with the assistant about this document', older: n => `${n} earlier requests` },
};

const ICONS = {
  expand: '<path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9"/>',
  reduce: '<path d="M13 7H9V3M3 9h4v4M9 7l4.5-4.5M7 9l-4.5 4.5"/>',
  fold: '<path d="M4 6.5l4 4 4-4"/>',
  reopen: '<path d="M4 9.5l4-4 4 4"/>',
  clear: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>',
};
const icon = path => `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

// A message of the app that is not worth keeping in the thread once another comes: the line while the document is read.
const PASSING = /^(Leyendo el documento…|Reading the document…)$/;

/* root: the document; stepNames(steps) names the steps as the step bar does; onPage(n) goes to a page. */
/* An app message with its lines: lines that start with «· » become a list, the others paragraphs (scannable, never one run-on line). */
function richText(root, el, text) {
  const lines = String(text ?? '').split('\n').map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) { el.textContent = text ?? ''; return el; }
  el.textContent = '';
  let list = null;
  for (const line of lines) {
    if (line.startsWith('· ')) {
      if (!list) { list = root.createElement('ul'); list.className = 'convo-list-items'; el.append(list); }
      const li = root.createElement('li'); li.textContent = line.slice(2); list.append(li);
    } else {
      list = null;
      const span = root.createElement('span'); span.className = 'convo-line'; span.textContent = line; el.append(span);
    }
  }
  return el;
}

export function createConversationView(root = document, { lang = 'es', stepNames = () => [], cancelledName = () => '', onPage = () => {}, onClear = () => {} } = {}) {
  const langOf = typeof lang === 'function' ? lang : () => lang;
  const texts = new Proxy({}, { get: (_, key) => TEXTS[langOf() === 'en' ? 'en' : 'es'][key] });
  const box = root.querySelector('.ask');
  const out = root.querySelector('#askOut');
  const nextRow = root.querySelector('#nextStep');
  const form = root.querySelector('#askForm');
  const thread = out?.parentElement ?? box;
  const wrap = root.createElement('div');
  wrap.className = 'convo';
  const list = root.createElement('div');
  list.className = 'convo-list';
  list.id = 'convoList';
  list.setAttribute('role', 'log');
  list.setAttribute('aria-label', texts.list);
  list.tabIndex = -1;
  const top = root.createElement('div');
  top.className = 'convo-top';
  const toggle = root.createElement('button');
  toggle.type = 'button';
  toggle.className = 'convo-expand';
  toggle.setAttribute('aria-controls', list.id);
  const fold = root.createElement('button');
  fold.type = 'button';
  fold.className = 'convo-fold';
  fold.setAttribute('aria-label', texts.fold);
  fold.title = texts.fold;
  fold.innerHTML = icon(ICONS.fold);
  const clear = root.createElement('button');
  clear.type = 'button';
  clear.className = 'convo-clear';
  clear.setAttribute('aria-label', texts.clear);
  clear.title = texts.clear;
  clear.innerHTML = icon(ICONS.clear);
  top.append(clear, toggle, fold);
  // × folds the thread to the field; this brings it back with every message (#211)
  const reopen = root.createElement('button');
  reopen.type = 'button';
  reopen.className = 'convo-reopen';
  reopen.setAttribute('aria-label', texts.reopen);
  reopen.title = texts.reopen;
  reopen.innerHTML = icon(ICONS.reopen);
  reopen.hidden = true;
  form?.insertBefore(reopen, form.firstChild);
  wrap.append(list);
  if (out && thread) {
    (thread.parentElement ?? thread).insertBefore(top, thread.parentElement ? thread : thread.firstChild);
    thread.insertBefore(wrap, out);
  }

  let turns = [];
  let dropped = 0;
  let wide = false; // taller, by the icon
  let folded = false; // × folded the thread until the next message
  let asking = null; // a question of the app waiting for an answer: { text, options: [{ label, fn }], request }
  let askedFrom = null; // what had the focus when the question came
  let seq = 0;
  let notes = []; // { at, who: 'app' | 'me', text } of this visit, in order
  const placed = new Map(); // the turns of this visit (by their number since the first) → where they go among the notes
  let pending = null; // { at, text } the request running, shown as a bubble until its turn is kept

  const isOpen = () => wide;
  const hasTurns = () => turns.length + dropped > 0;
  const shownOut = () => [...(out?.children ?? [])].some(el => !el.classList.contains('convo-dup') && !el.hidden);
  const shownNext = () => Boolean(nextRow && !nextRow.hidden && nextRow.childElementCount);
  const hasThread = () => hasTurns() || notes.length > 0 || Boolean(pending) || Boolean(asking) || shownOut() || shownNext();

  function paintToggle() {
    const label = wide ? texts.reduce : texts.expand;
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
    toggle.setAttribute('aria-expanded', String(wide));
    toggle.innerHTML = icon(wide ? ICONS.reduce : ICONS.expand);
  }

  // The last answer on screen that the thread already holds as a turn: hidden, so it does not show twice. When that turn is
  // the last message of the thread, the card keeps only its meta row (the IA label and the thumbs, AI Act art. 50.1) right
  // under it, so every answer still says that an AI wrote it.
  function markShown() {
    const lastAnswer = turns.at(-1)?.answer?.text ?? '';
    const lastShown = list.lastElementChild?.querySelector(':scope > .convo-ans:not(.convo-done)')?.textContent ?? '';
    for (const card of out?.querySelectorAll(':scope > .answer') ?? []) {
      const text = card.querySelector('.anstext')?.textContent ?? '';
      const dup = !!lastAnswer && text === lastAnswer && !card.classList.contains('guide');
      card.classList.toggle('convo-dup', dup);
      card.classList.toggle('convo-meta', dup && lastShown === lastAnswer && Boolean(card.querySelector(':scope > .ansmeta')));
    }
  }

  const toBottom = () => { thread.scrollTop = thread.scrollHeight; };

  function layout() {
    markShown();
    const on = hasThread();
    if (!on) folded = false;
    box?.classList.toggle('has-thread', on && !folded);
    box?.classList.toggle('convo-wide', on && !folded && wide);
    top.hidden = !on || folded;
    reopen.hidden = !(on && folded);
    paintToggle();
  }
  if (typeof MutationObserver === 'function') {
    // a new message of the app (#askOut) or a new next step opens the thread again and shows it at its end
    // only a message that is new opens a hidden thread again; a line that changes in place (a status, a count) leaves it hidden
    const seen = records => {
      const added = (records ?? []).some(r => [...r.addedNodes].some(n => n.nodeType === 1) || (r.type === 'attributes' && !r.target.hidden));
      if (added && (shownOut() || shownNext())) folded = false;
      layout();
      toBottom();
    };
    if (out) new MutationObserver(seen).observe(out, { childList: true, subtree: true, characterData: true });
    // the row of the next step is never shown (its question comes as a message, ask): a change there leaves a folded thread folded
    if (nextRow) new MutationObserver(() => layout()).observe(nextRow, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  }

  function close() {
    if (!wide) return;
    wide = false;
    layout();
  }

  /* Shows the thread (a fill runs as a conversation in it); force is kept for the callers that open it with nothing in it yet. */
  let byApp = false;
  function open({ force = false } = {}) {
    folded = false;
    byApp = force;
    render();
    layout();
    toBottom();
  }

  /* The fill ended: the thread stays as it is (it is the conversation); only a taller panel the app opened goes back. */
  function foldIfApp() {
    if (byApp && wide) close();
    byApp = false;
  }

  /* Folds the thread as × does, until the next message: the page under it is what the person looks at now (Elige dónde firmar). */
  function foldThread() {
    if (folded) return;
    folded = true;
    wide = false;
    layout();
  }

  toggle.addEventListener('click', () => {
    byApp = false;
    wide = !wide;
    // a height dragged with the grabber gives way: Ampliar and Reducir are always the same two sizes
    thread.style.removeProperty('max-height');
    thread.style.removeProperty('height');
    thread.style.removeProperty('padding-bottom');
    try { sessionStorage.removeItem('clipito-thread-h'); } catch { /* storage refused */ }
    layout();
    toBottom();
    toggle.focus({ preventScroll: true });
  });
  fold.addEventListener('click', () => {
    folded = true;
    wide = false;
    layout();
    reopen.focus({ preventScroll: true });
  });
  const unfold = () => {
    if (!folded) return;
    folded = false;
    layout();
    toBottom();
  };
  reopen.addEventListener('click', () => { unfold(); form?.querySelector('input')?.focus({ preventScroll: true }); });
  // a click or typing in the field opens the thread again
  form?.querySelector('input')?.addEventListener('pointerdown', unfold);
  form?.querySelector('input')?.addEventListener('input', unfold);
  clear.addEventListener('click', () => {
    // what was shown, for Deshacer: the notes of this visit and the places of the turns
    const before = { key: docKey, notes, placed: new Map(placed) };
    const restore = () => {
      if (docKey !== before.key) return;
      notes = before.notes;
      for (const [k, v] of before.placed) placed.set(k, v);
      render();
      layout();
      toBottom();
    };
    notes = [];
    pending = null;
    placed.clear();
    byDoc.delete(docKey);
    for (const el of [...(out?.children ?? [])]) el.remove();
    onClear(restore);
    render();
    layout();
    form?.querySelector('input')?.focus({ preventScroll: true });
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
      toggle.focus({ preventScroll: true });
    }
  });

  function bubble(text) {
    const p = root.createElement('p');
    p.className = 'convo-req';
    p.textContent = text;
    return p;
  }

  function turnItem(turn, { request = true } = {}) {
    const item = root.createElement('article');
    item.className = 'convo-turn';
    if (request) item.append(bubble(turn.request));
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
    // a request that only changed the document (no answer, not a chip of the next step): one plain line says it was done
    const QUICK = ['fill', 'sign', 'send', 'download', 'share', 'answer'];
    const changed = (turn.steps ?? []).some(step => !QUICK.includes(typeof step === 'string' ? step : step?.name));
    if (!turn.answer?.text && names.length && changed) {
      const done = root.createElement('p');
      done.className = 'convo-ans convo-done';
      done.textContent = `${langOf() === 'en' ? 'Done' : 'Hecho'}: ${names.map(n => n.charAt(0).toLowerCase() + n.slice(1)).join(', ')}.`;
      item.append(done);
    }
    if (turn.answer?.text) {
      const answer = root.createElement('p');
      answer.className = 'convo-ans';
      answer.textContent = turn.answer.text;
      item.append(answer);
      const quotes = quoteList(root, turn.answer.evidence, { onPage: n => { close(); onPage(n); } });
      if (quotes) item.append(quotes);
    }
    return item;
  }

  function noteItem(note) {
    const item = root.createElement('article');
    item.className = `convo-turn convo-note ${note.who === 'me' ? 'me' : 'app'}`;
    if (note.who === 'me') item.append(bubble(note.text));
    else {
      const p = root.createElement('p');
      p.className = /^Rellenado\.\n/.test(note.text) ? 'convo-ans convo-done' : 'convo-ans';
      richText(root, p, note.text);
      item.append(p);
    }
    return item;
  }

  // The question waiting for an answer, last in the list: its text and one chip per answer.
  function askItem() {
    const item = root.createElement('article');
    item.className = 'convo-turn convo-ask';
    const text = root.createElement('p');
    text.className = 'convo-ans convo-q';
    richText(root, text, asking.text);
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
    // the saved turns first, in their order; the turns, notes and request of this visit after them, in the order they came
    const entries = [];
    turns.forEach((turn, i) => {
      const at = placed.get(dropped + i);
      entries.push({ at: at ?? -Infinity, order: entries.length, el: () => turnItem(turn, { request: true }) });
    });
    notes.forEach(note => entries.push({ at: note.at, order: entries.length, el: () => noteItem(note) }));
    if (pending) entries.push({ at: pending.at, order: entries.length, el: () => noteItem({ who: 'me', text: pending.text }) });
    entries.sort((a, b) => (a.at - b.at) || (a.order - b.order));
    const items = entries.map(e => e.el());
    if (asking) items.push(askItem());
    if (dropped) {
      const older = root.createElement('p');
      older.className = 'convo-older';
      older.textContent = texts.older(dropped);
      items.unshift(older);
    }
    list.replaceChildren(...items);
    wrap.hidden = !items.length;
  }

  /* Shows the turns of the open document ([{ request, steps, cancelled?, answer? }], oldest first) and how many storage dropped. */
  function show(next = [], droppedCount = 0) {
    const before = turns.length + dropped;
    turns = Array.isArray(next) ? next : [];
    dropped = droppedCount > 0 ? droppedCount : 0;
    const total = turns.length + dropped;
    if (pending && total > before) {
      placed.set(total - 1, pending.at); // the turn of the request running takes the place of its bubble
      pending = null;
    }
    if (!total) placed.clear();
    if (total > before) folded = false;
    render();
    layout();
    toBottom();
  }

  /* A message of this visit in the thread: who 'me' (what the person typed or chose) or 'app' (a question or a message the app
     gave, kept once the next one replaces it). */
  function note(who, text) {
    const t = String(text ?? '').trim();
    if (!t || (who === 'app' && PASSING.test(t))) return;
    const last = notes.at(-1);
    if (last && last.who === who && last.text === t && last.at === seq) return;
    seq += 1;
    notes.push({ at: seq, who, text: t });
    folded = false;
    render();
    layout();
    toBottom();
  }

  /* The last message of the app (#askOut) and the line of the next step go into the thread as notes before a new request:
     the thread keeps its order and the box below shows only what comes next. */
  function keepOut() {
    // the line of the next step counts only when she saw it: the css hides it while a question of the guide or the app is open
    const nextSeen = Boolean(nextRow && !nextRow.hidden && !out?.querySelector(':scope > .guide') && !nextRow.closest('.ask')?.classList.contains('asking'));
    markShown();
    for (const card of [...(out?.querySelectorAll(':scope > .answer') ?? [])]) {
      if (card.classList.contains('convo-dup') || card.classList.contains('waiting') || card.classList.contains('waking')) continue;
      const el = card.querySelector('.anstext');
      // a question of the app stays as its first line; its hint is for the moment it is asked
      note('app', card.classList.contains('guide') ? String(el?.dataset.text ?? el?.textContent ?? '').split('\n')[0] : el?.textContent ?? '');
    }
    const line = nextSeen ? nextRow.querySelector('.nsline')?.textContent ?? '' : '';
    // the next step was already posted as a question of the chat: it is not kept a second time («Rellenado. ¿Lo firmas…?»)
    const bare = line.replace(/^Rellenado\. /, '');
    const said = t => t === line || t === bare;
    if (line && !notes.slice(-6).some(n => n.who === 'app' && said(n.text)) && !said(asking?.text ?? '')) note('app', line);
  }

  /* A request starts: its bubble shows at once, before what it leads to (the details asked by a fill, its end). */
  function begin(text) {
    keepOut();
    if (out) out.replaceChildren();
    seq += 1;
    pending = { at: seq, text };
    folded = false;
    render();
    layout();
    toBottom();
  }

  /* The request ended without a turn kept: its bubble stays as a note. */
  function settle() {
    if (!pending) return;
    notes.push({ at: pending.at, who: 'me', text: pending.text });
    pending = null;
    render();
    layout();
  }

  /* Another document: the notes of this visit stay with the one they were about, and come back with it. */
  const byDoc = new Map();
  let docKey = null;
  function reset(key = null, { first = false } = {}) {
    if (first) { docKey = key; return; }
    if (docKey !== null) byDoc.set(docKey, { notes, placed: new Map(placed), folded });
    const kept = key !== null ? byDoc.get(key) : null;
    docKey = key;
    notes = kept?.notes ?? [];
    pending = null;
    asking = null; // a question of the other document does not follow her to this one
    placed.clear();
    for (const [k, v] of kept?.placed ?? []) placed.set(k, v);
    folded = false;
    wide = false;
    render();
    layout();
  }

  /* A question of the app inside the conversation (the side to fill or sign as): it shows last in the thread with one chip per
     answer, options [{ label, fn }]. endAsk takes it away; answered: the question stays in the thread as a note. */
  function ask(text, options, request = '', { quiet = false } = {}) {
    const active = root.activeElement;
    askedFrom = active && active !== root.body && !wrap.contains(active) ? active : askedFrom;
    // the same next step she just answered (a chip, then the same state again) is not asked a second time
    const lastApp = [...notes].reverse().find(n => n.who === 'app');
    if (!asking && !request && lastApp?.text === text && !pending) return;
    // a question left unanswered when another comes stays in the thread as a line, without its chips
    if (asking && asking.text !== text) { seq += 1; notes.push({ at: seq, who: 'app', text: asking.text }); }
    asking = { text, options, request };
    if (quiet && folded) { render(); return; } // the next step, while she keeps the chat folded: it waits there, folded
    folded = false;
    render();
    layout();
    toBottom();
    list.querySelector('.convo-ask .convo-chips button')?.focus({ preventScroll: true }); // a question takes the focus on its first answer (#237)
  }

  function endAsk({ answered = false } = {}) {
    if (!asking) return;
    const text = asking.text;
    asking = null;
    if (answered) note('app', text);
    render();
    layout();
  }

  /* Shows the same question again under what came since (a request that answered none of its chips). */
  function reask() {
    if (!asking) return;
    render();
    layout();
    toBottom();
  }

  render();
  layout();
  return { show, open, close, foldIfApp, foldThread, isOpen, toggle, list, ask, endAsk, reask, note, begin, settle, reset, keepOut };
}
