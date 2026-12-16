import './next-step.css';
/* The next step, inside the ask box: one short line and one or two chips above the field. A chip sends its request through the box,
   the same way as typing it. A question of the app (the side to fill or sign as) shows here too, with one chip per answer;
   typing an answer that names one of them answers it as well. root is the .ask element; the row is its #nextStep. */
const plain = text => String(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[¿?¡!.,]/g, '').trim();

/* English of the texts below, merged into the prototype dictionary. */
export const NEXT_EN = {
  'Rellenar': 'Fill',
  'Firmar': 'Sign',
  'Enviar': 'Send',
  'Descargar': 'Download',
  'Abre un documento para empezar': 'Open a document to start',
  'Escribe «rellénalo» o pregunta lo que quieras': 'Type “fill it” or ask anything',
  'Escribe el dato que falta': 'Type the missing detail',
  '¿Lo firmas o lo envías?': 'Sign it or send it?',
  'Descárgalo o envíalo': 'Download it or send it',
  'Elige o escríbelo aquí': 'Pick one or type it here',
  'Ahora, la firma.': 'Now the signature.',
  'Firmado.': 'Signed.',
};

/* What the box offers in each state of the main button: the placeholder, the line and the chips (label and the request it sends).
   The requests are the fixed orders the API plans without the model («rellénalo», «fírmalo», «envíalo a firmar», «descárgalo»). */
const FILL = { label: 'Rellenar', request: 'Rellénalo', action: 'fill' };
const SIGN = { label: 'Firmar', request: 'Fírmalo', action: 'sign' };
const SEND = { label: 'Enviar', request: 'Envíalo a firmar', action: 'send' };
const DOWNLOAD = { label: 'Descargar', request: 'Descárgalo', action: 'download' };
export function nextFor(mode, { canSend = true, photo = false } = {}) {
  const withSend = list => list.filter(c => canSend || c !== SEND);
  if (mode === 'fill') return { placeholder: 'Escribe «rellénalo» o pregunta lo que quieras', line: '', chips: [FILL, SIGN] };
  if (mode === 'missing') return { placeholder: 'Escribe el dato que falta', line: '', chips: [SIGN] };
  if (mode === 'sign') return { placeholder: '¿Lo firmas o lo envías?', line: 'Ahora, la firma.', chips: withSend([SIGN, SEND]) };
  if (mode === 'send') return { placeholder: 'Descárgalo o envíalo', line: 'Firmado.', chips: [SEND, DOWNLOAD] };
  return { placeholder: 'Descárgalo o envíalo', line: photo ? '' : 'Firmado.', chips: withSend([DOWNLOAD, SEND]) };
}

/* root: the document; convo: the conversation view (its ask and endAsk); send(request, action): the box sends a chip's request;
   pending(): the request the box is running, shown above a question it leads to. */
export function createNextStep(root, { form, input, convo, send, pending = () => '' }) {
  const box = root.querySelector('.ask');
  const row = root.querySelector('#nextStep');
  let asked = null; // { options, close } while a question waits for its answer
  let last = null;

  function paint({ line, chips }) {
    row.innerHTML = '';
    row.hidden = asked !== null || (!line && !chips.length);
    if (row.hidden) return;
    if (line) {
      const text = root.createElement('span');
      text.className = 'nsline';
      text.textContent = line;
      row.append(text);
    }
    const holder = root.createElement('div');
    holder.className = 'nschips';
    row.append(holder);
    chips.forEach((chip, i) => {
      const b = root.createElement('button');
      b.type = 'button';
      b.className = i === 0 ? 'nschip first' : 'nschip';
      b.textContent = chip.label;
      b.setAttribute('aria-label', chip.request); // what it sends; the top bar keeps «Descargar» and «Enviar» as its own names
      b.onclick = () => send(chip.request, chip.action);
      holder.append(b);
    });
  }

  /* The suggestions of a state, from nextFor. While a question is open the question goes first and they wait. */
  function show(next) {
    last = next;
    input.placeholder = asked ? 'Elige o escríbelo aquí' : next.placeholder;
    paint(next);
  }

  /* A question in the conversation with one chip per answer: options [{ label, fn }]; close runs when it ends without one
     (Esc, a request that names none of them, another question). Returns the function that ends it. */
  function ask(text, options, close) {
    end();
    asked = { options, close };
    box.classList.add('asking');
    row.hidden = true;
    convo.ask(text, options.map(option => ({ label: option.label, fn: () => answer(option) })), pending());
    input.placeholder = 'Elige o escríbelo aquí';
    return end;
  }

  function settle() {
    asked = null;
    box.classList.remove('asking');
    convo.endAsk();
    if (last) show(last);
  }

  function answer(option) {
    if (!asked) return;
    settle();
    option.fn();
  }

  /* Ends the question without an answer. */
  function end() {
    if (!asked) return;
    const { close } = asked;
    settle();
    close?.();
  }

  /* A typed answer: a request that names one option answers the question and goes nowhere else. Runs before the box and the
     document's capture listeners see the submit; any other request ends the question and goes to the box as usual. */
  window.addEventListener('submit', event => {
    if (event.target !== form || !asked) return;
    const typed = plain(input.value);
    if (!typed) return;
    const words = typed.split(/\s+/);
    const option = asked.options.find(o => plain(o.label) === typed) || asked.options.find(o => words.includes(plain(o.label)))
      || asked.options.find(o => typed.includes(plain(o.label)));
    if (!option) return end();
    event.preventDefault();
    event.stopImmediatePropagation();
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    answer(option);
  }, true);
  root.addEventListener('keydown', event => { if (event.key === 'Escape') end(); });

  return { show, ask, end, isAsking: () => asked !== null };
}
