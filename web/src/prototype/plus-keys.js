/* One letter for each row of the document's + menu, in Spanish: F Firma, I Iniciales, D Firma digital,
   E Sello de empresa (empresa), T Texto, H Fecha (hoy), M Marca, P Dibujar (pluma, as P in Clipito for Mac), S Resaltar
   (R is left to Girar), B Tapar (blanco) and X Tachar. */
export const PLUS_KEYS = { f: 'sig', i: 'ini', d: 'cert', e: 'stamp', t: 'text', h: 'date', m: 'check', p: 'ink', s: 'hl', b: 'white', x: 'redact' };

/* the letter of a row of the menu, for its <kbd> and aria-keyshortcuts */
export const plusLetter = kind => (Object.keys(PLUS_KEYS).find(k => PLUS_KEYS[k] === kind) || '').toUpperCase();

/* the element that takes typed text: a field, the ask box, an item or a text in edit */
export function isTyping(target) {
  if (!target || target.nodeType !== 1) return false;
  return Boolean(target.isContentEditable || target.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'));
}

/* The letters that work anywhere on an open document, with the + menu closed: T starts a text, as Texto does. */
export const ANYWHERE = new Set(['t']);

/* The kind of the row a key stands for, or null. Only with the + menu open or the focus on + (menu: WCAG 2.1.4, #240),
   but for the letters of ANYWHERE. Never while typing, with a dialog open, with no document open,
   with a modifier (Shift included, so ⇧F is free), on a held key or while an input method composes. */
export function plusKey(e, { doc = false, dialog = false, menu = false } = {}) {
  if (!doc || dialog || !e || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.isComposing) return null;
  if (typeof e.key !== 'string' || e.key.length !== 1) return null;
  if (isTyping(e.target)) return null;
  const letter = e.key.toLowerCase();
  if (!menu && !ANYWHERE.has(letter)) return null;
  return PLUS_KEYS[letter] || null;
}

/* The rows that stay on after a click, like a stamp: each further click places another (issue #213).
   Firma digital places one certificate signature and Texto starts typing, so both end after one click. */
export const STICKY = new Set(['sig', 'ini', 'stamp', 'date', 'check', 'ink', 'hl', 'white', 'redact']);
export const isSticky = kind => STICKY.has(kind);

/* What choosing a row (or its letter) does while a row may be on: 'end' turns off the row that is on, 'arm' starts the chosen one. */
export const pickTool = (on, kind) => (on && isSticky(on) && on === kind ? 'end' : 'arm');

/* The status while a row is on: «Firma · Esc para terminar»; on a phone, the hint to tap (the chip has Listo to end).
   The marks are drawn, not tapped: on a phone, «Dibuja con el dedo» or «Arrastra sobre la página». */
export const MARK_TOUCH = { ink: 'Dibuja con el dedo', hl: 'Arrastra sobre la página', white: 'Arrastra sobre la página', redact: 'Arrastra sobre la página' };
export const toolStatus = (label, name, touch = false, kind = '') => (touch ? MARK_TOUCH[kind] || `Toca donde ${/^(tus|las|los) /.test(name) ? "van" : "va"} ${name}` : `${label} · Esc para terminar`);
