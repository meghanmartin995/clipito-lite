/* One letter for each row of the document's + menu, in Spanish: F Firma, I Iniciales, D Firma digital,
   E Sello de empresa (empresa), T Texto, H Fecha (hoy), M Marca. */
export const PLUS_KEYS = { f: 'sig', i: 'ini', d: 'cert', e: 'stamp', t: 'text', h: 'date', m: 'check' };

/* the letter of a row of the menu, for its <kbd> and aria-keyshortcuts */
export const plusLetter = kind => (Object.keys(PLUS_KEYS).find(k => PLUS_KEYS[k] === kind) || '').toUpperCase();

/* the element that takes typed text: a field, the ask box, an item or a text in edit */
export function isTyping(target) {
  if (!target || target.nodeType !== 1) return false;
  return Boolean(target.isContentEditable || target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'));
}

/* The kind of the row a key stands for, or null. Only with the + menu open or the focus on + (menu: WCAG 2.1.4, #240).
   Never while typing, with a dialog open, with no document open,
   with a modifier (Shift included, so ⇧F is free), on a held key or while an input method composes. */
export function plusKey(e, { doc = false, dialog = false, menu = false } = {}) {
  if (!doc || dialog || !menu || !e || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.isComposing) return null;
  if (typeof e.key !== 'string' || e.key.length !== 1) return null;
  if (isTyping(e.target)) return null;
  return PLUS_KEYS[e.key.toLowerCase()] || null;
}
