/* Copy, cut and paste of added elements, and text pasted from other apps. Uses the copy, cut and paste events, not navigator.clipboard (it asks for permission).
   Nothing is intercepted while a field, the request box or an added text is being written in. */
import { copyOf, textItem } from './items.js';

let getHost = () => null;
let installed = false;
let kept = null; // { item, page, mark }: the last element copied inside the app

const typing = t => !!(t?.closest?.('input,textarea,select,[contenteditable]') || document.activeElement?.closest?.('input,textarea,select,[contenteditable]'));
const docOpen = () => !!document.querySelector('#doc.on');
const pageSelection = () => { const s = getSelection?.(); return !!s && !s.isCollapsed && !!s.toString(); };
const NAME = { sig: 'Firma', ini: 'Iniciales', stamp: 'Sello', date: 'Fecha', check: 'Marca', cert: 'Certificado', img: 'Imagen' };

function copy(e, cut) {
  const host = getHost();
  const sel = host?.selected?.();
  if (!sel || typing(e.target) || pageSelection() || !docOpen()) return;
  const mark = sel.item.text || NAME[sel.item.t] || sel.item.t;
  kept = { item: JSON.parse(JSON.stringify(sel.item)), page: sel.page, mark };
  e.clipboardData?.setData('text/plain', mark);
  e.preventDefault();
  if (cut) host.removeSelected();
}

function paste(e) {
  const host = getHost();
  if (!host || typing(e.target) || !docOpen()) return;
  const text = e.clipboardData?.getData('text/plain') || '';
  if (kept && text === kept.mark) {
    e.preventDefault();
    const at = host.currentPage();
    host.putItem(at, copyOf(kept.item, { samePage: at === kept.page }));
    return;
  }
  // text from another app is always a new text, also with an element selected
  const item = textItem(text);
  if (!item) return; // no text, or only an image: nothing changes
  e.preventDefault();
  host.putItem(host.currentPage(), item);
}

export function setupClipboard(hostOf) {
  getHost = hostOf;
  if (installed) return;
  installed = true;
  document.addEventListener('copy', e => copy(e, false));
  document.addEventListener('cut', e => copy(e, true));
  document.addEventListener('paste', paste);
}
