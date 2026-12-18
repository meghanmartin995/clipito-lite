/* Every password field gets the usual eye button at its right end: press it to see what you typed, press again to hide it.
   One observer for the whole page, so windows opened later get it too. Imports nothing but its CSS. */
import './reveal.css';

const EYE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';

export function addReveal(input, { lang = 'es' } = {}) {
  if (input.dataset.reveal || !input.parentNode) return;
  input.dataset.reveal = '1';
  const show = lang === 'en' ? 'Show password' : 'Mostrar contraseña';
  const hide = lang === 'en' ? 'Hide password' : 'Ocultar contraseña';
  const doc = input.ownerDocument;
  const focused = doc.activeElement === input; // moving the field into the wrap blurs it: a field focused just before keeps the focus and the caret
  const { selectionStart: start, selectionEnd: end } = input;
  const wrap = doc.createElement('span');
  wrap.className = 'reveal-wrap';
  input.parentNode.insertBefore(wrap, input);
  wrap.append(input);
  if (focused) {
    input.focus({ preventScroll: true });
    if (start != null) input.setSelectionRange(start, end);
  }
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'reveal-btn';
  const paint = () => {
    const shown = input.type === 'text';
    button.innerHTML = shown ? EYE_OFF : EYE;
    button.setAttribute('aria-label', shown ? hide : show);
    button.title = shown ? hide : show;
    button.setAttribute('aria-pressed', String(shown));
  };
  button.addEventListener('mousedown', e => e.preventDefault()); // the field keeps the focus and the caret
  button.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); input.type = input.type === 'password' ? 'text' : 'password'; paint(); });
  paint();
  wrap.append(button);
}

export function setupReveal(root = document, opts = {}) {
  const scan = node => {
    if (node.nodeType !== 1) return;
    if (node.matches?.('input[type="password"]')) addReveal(node, opts);
    node.querySelectorAll?.('input[type="password"]').forEach(i => addReveal(i, opts));
  };
  scan(root.body ?? root);
  const obs = new (root.defaultView ?? window).MutationObserver(list => list.forEach(m => m.addedNodes.forEach(scan)));
  obs.observe(root.body ?? root, { childList: true, subtree: true });
  return () => obs.disconnect();
}
