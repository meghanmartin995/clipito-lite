import './next-step.css';
import { pickOption, replyKind } from '../replies.js';
/* The next step, inside the ask box: one short line and one or two chips above the field. A chip sends its request through the box,
   the same way as typing it. A question of the app (the side to fill or sign as) shows here too, with one chip per answer;
   typing an answer that names one of them answers it as well. root is the .ask element; the row is its #nextStep. */

const capital = text => String(text).charAt(0).toUpperCase() + String(text).slice(1);

/* English of the texts below, merged into the prototype dictionary. */
export const NEXT_EN = {
  'Rellenar': 'Fill',
  'Firmar': 'Sign',
  'Enviar': 'Send',
  'Descargar': 'Download',
  'Abre un documento para empezar': 'Open a document to start',
  'Pregunta o pide algo sobre el documento': 'Ask or request anything about the document',
  'Escribe el dato que falta': 'Type the missing detail',
  '¿Lo firmas o lo envías?': 'Sign it or send it?',
  'Descárgalo o envíalo': 'Download it or send it',
  'Escribe aquí…': 'Type here…',
  '¿Relleno lo que falta?': 'Fill in what is missing?',
  'Pide algo o pulsa Rellenar': 'Ask something or press Fill',
  'Elige una opción o escríbela': 'Pick one or type it',
  'Pide algo o pulsa Firmar': 'Ask something or press Sign',
  'Pide algo o pulsa Descargar': 'Ask something or press Download',
  '¿Lo firmas tú o se lo envías a alguien?': 'Will you sign it or send it to someone?',
  '¿Lo firmas?': 'Will you sign it?',
  'Firmado. ¿Lo descargas o lo envías?': 'Signed. Download it or send it?',
  '¿Lo descargas o lo envías?': 'Download it or send it?',
};

/* What the box offers in each state of the main button: the placeholder, the line and the chips (label and the request it sends).
   The requests are the fixed orders the API plans without the model («rellénalo», «fírmalo», «envíalo a firmar», «descárgalo»). */
const FILL = { label: 'Rellenar', request: 'Rellénalo', action: 'fill' };
const SIGN = { label: 'Firmar', request: 'Fírmalo', action: 'sign' };
const SEND = { label: 'Enviar', request: 'Envíalo a firmar', action: 'send' };
const DOWNLOAD = { label: 'Descargar', request: 'Descárgalo', action: 'download' };
/* signed: her signature is on the document now; only then does the line say «Firmado». */
export function nextFor(mode, { canSend = true, photo = false, theirs = '', who = '', lacking = false, signed = false } = {}) {
  const withSend = list => list.filter(c => canSend || c !== SEND);
  // sent to sign: the chat says so, and says it again when it comes back signed
  const name = String(who || '').trim() || 'La otra persona';
  if (theirs === 'waiting') return { placeholder: 'Pide algo o pulsa Descargar', line: `Enlace para ${name} copiado. Cuando lo firme, lo verás aquí.`, chips: [DOWNLOAD] };
  if (theirs === 'signed') return { placeholder: 'Pide algo o pulsa Descargar', line: `${name} lo ha firmado. ¿Lo descargas?`, chips: [DOWNLOAD] };
  // signed with blanks of hers still empty: filling them is the next step, not «Firmado»
  if (lacking && (mode === 'download' || mode === 'send')) return { placeholder: 'Pide algo o pulsa Rellenar', line: '¿Relleno lo que falta?', chips: [FILL, mode === 'send' ? SEND : DOWNLOAD] };
  if (mode === 'fill') return { placeholder: 'Pregunta o pide algo sobre el documento', line: '', chips: [FILL, SIGN] };
  if (mode === 'missing') return { placeholder: 'Escribe el dato que falta', line: '', chips: [SIGN] };
  if (mode === 'sign') return { placeholder: 'Pide algo o pulsa Firmar', line: canSend ? '¿Lo firmas tú o se lo envías a alguien?' : '¿Lo firmas?', chips: withSend([SIGN, SEND]) };
  const either = signed ? 'Firmado. ¿Lo descargas o lo envías?' : '¿Lo descargas o lo envías?';
  if (mode === 'send') return { placeholder: 'Pide algo o pulsa Descargar', line: either, chips: [SEND, DOWNLOAD] };
  return { placeholder: 'Pide algo o pulsa Descargar', line: photo ? '' : canSend ? either : '¿Lo descargas?', chips: withSend([DOWNLOAD, SEND]) };
}

/* root: the document; convo: the conversation view (its ask and endAsk); send(request, action): the box sends a chip's request;
   pending(): the request the box is running, shown above a question it leads to; busy(): true while the fill is asking its own questions
   (a detail or a blank of the document): the next step waits for them, never in between. */
export function createNextStep(root, { form, input, convo, send, pending = () => '', busy = () => false }) {
  const box = root.querySelector('.ask');
  const row = root.querySelector('#nextStep');
  let asked = null; // { options, close } while a question waits for its answer
  let last = null;

  function paint({ line, chips }) {
    row.innerHTML = '';
    row.hidden = asked !== null || !line || !chips.length; // the next step is a message of the chat: a line and its chips
    if (row.hidden) return;
    if (line) {
      const text = root.createElement('span');
      text.className = 'nsline';
      text.textContent = line;
      row.append(text);
    }
    chips.forEach(chip => {
      const b = root.createElement('button');
      b.type = 'button';
      b.className = 'nschip';
      b.textContent = chip.label;
      b.setAttribute('aria-label', chip.request); // what it sends; the top bar keeps «Descargar» and «Enviar» as its own names
      b.onclick = () => send(chip.request, chip.action);
      row.append(b);
    });
  }

  /* The suggestions of a state, from nextFor. While a question is open the question goes first and they wait. */
  let posted = '';
  const QUESTION = { 'Firmado.': 'Firmado. ¿Lo descargas o lo envías?', 'Ahora, la firma.': 'Ahora, la firma. ¿Lo firmas tú o se lo envías a alguien?' };
  function show(next) {
    last = next;
    input.placeholder = asked ? 'Elige una opción o escríbela' : next.placeholder;
    paint(next);
    // the next step is a message of the chat, with its chips, once per state (never a row above the box)
    const key = next.line ? next.line + next.chips.map(c => c.label).join() : '';
    if (!key) { // a state with no question (another document, a fill): the next question is asked again; the last one keeps its text, without its chips
      if (posted && !asked) convo.endAsk?.({ answered: true });
      posted = '';
    }
    if (!key || asked || key === posted) return;
    // another question is still open in the chat (¿Lo guardo…?, a detail) or a request is running: the next step waits until they end.
    // An earlier next step still open is not a question to wait for: the new one takes its place and the old one stays as a line, without its chips
    if (!show.settled || pending() || busy() || document.querySelector('#askOut .guide .guidebtns button')) { show.settled = true; clearTimeout(show.wait); show.wait = setTimeout(() => { if (last === next) show(next); }, 700); return; }
    posted = key; show.settled = false;
    // a suggestion: it does not open a chat she folded
    convo.ask?.(QUESTION[next.line] || next.line, next.chips.map(chip => ({ label: chip.label, fn: () => { convo.endAsk?.({ answered: true }); send(chip.request, chip.action); } })), '', { quiet: true });
  }

  /* A question in the conversation with one chip per answer: options [{ label, fn }]; close runs when it ends without one
     (Esc, a request that names none of them, another question). Returns the function that ends it. */
  function ask(text, options, close) {
    end();
    asked = { options, close };
    box.classList.add('asking');
    row.hidden = true;
    convo.ask(text, options.map(option => ({ label: option.label, fn: () => answer(option, capital(option.label)) })), pending());
    asked.text = text;
    input.placeholder = 'Elige una opción o escríbela';
    return end;
  }

  function settle(answered) {
    asked = null;
    box.classList.remove('asking');
    convo.endAsk({ answered });
    if (last) show(last);
  }

  function answer(option, said = option.label) {
    if (!asked) return;
    settle(true);
    convo.note?.('me', said);
    option.fn();
  }

  /* Ends the question without an answer. */
  function end() {
    if (!asked) return;
    const { close } = asked;
    settle();
    close?.();
  }

  /* A typed answer: a reply that names one option («arrendatario», «soy el inquilino», «el que alquila») answers the question and
     goes nowhere else. Runs before the box and the document's capture listeners see the submit. «para», «cancelar» end the question;
     any other request goes to the box as usual and the question comes back under its answer (resume). */
  window.addEventListener('submit', event => {
    if (event.target !== form || !asked) return;
    const typed = input.value.trim();
    if (!typed) return;
    const at = pickOption(typed, asked.options.map(o => o.label));
    if (at < 0) {
      if (replyKind(typed) === 'stop') {
        event.preventDefault();
        event.stopImmediatePropagation();
        input.value = '';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        convo.note?.('me', typed);
        end();
      }
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    answer(asked.options[at], typed);
  }, true);
  root.addEventListener('keydown', event => { if (event.key === 'Escape') end(); });

  /* After a request the question did not take: the same question again, under its answer. */
  function reask() {
    if (asked) convo.reask?.();
  }

  return { show, ask, end, reask, isAsking: () => asked !== null };
}
