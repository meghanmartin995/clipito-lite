// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { PLUS_KEYS, plusKey, plusLetter, isTyping, isSticky, pickTool, toolStatus } from './plus-keys.js';

const on = { doc: true, dialog: false, menu: true };
const key = (k, more = {}) => ({ key: k, target: document.body, ...more });

describe('plusKey', () => {
  it('maps each letter of the issue to its row', () => {
    expect(Object.fromEntries('fidethm'.split('').map(k => [k, plusKey(key(k), on)])))
      .toEqual({ f: 'sig', i: 'ini', d: 'cert', e: 'stamp', t: 'text', h: 'date', m: 'check' });
  });

  it('takes upper case too (Caps Lock)', () => {
    expect(plusKey(key('F'), on)).toBe('sig');
  });

  it('ignores the other keys', () => {
    for (const k of ['a', 'r', 'z', '/', '?', '1', 'Enter', 'Escape', 'Delete', 'ArrowUp', 'F1', ' ']) expect(plusKey(key(k), on)).toBeNull();
  });

  it('never fires with a modifier', () => {
    for (const m of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey']) expect(plusKey(key('f', { [m]: true }), on)).toBeNull();
  });

  it('never fires on a held key or while an input method composes', () => {
    expect(plusKey(key('f', { repeat: true }), on)).toBeNull();
    expect(plusKey(key('f', { isComposing: true }), on)).toBeNull();
  });

  it('never fires with no document open or with a dialog open', () => {
    expect(plusKey(key('f'), { doc: false })).toBeNull();
    expect(plusKey(key('f'), {})).toBeNull();
    expect(plusKey(key('f'), { doc: true, dialog: true, menu: true })).toBeNull();
    expect(plusKey(key('f'), { doc: true })).toBeNull(); // the + menu closed and + not focused (#240)
  });

  it('T starts a text with the + menu closed, but never while typing, in a dialog or with no document', () => {
    expect(plusKey(key('t'), { doc: true })).toBe('text');
    expect(plusKey(key('T', { shiftKey: true }), { doc: true })).toBeNull();
    expect(plusKey(key('t'), { doc: true, dialog: true })).toBeNull();
    expect(plusKey(key('t'), { doc: false })).toBeNull();
    document.body.innerHTML = '<input id="a"><textarea id="b"></textarea><span contenteditable="plaintext-only" id="c">19</span>';
    for (const id of ['a', 'b', 'c']) expect(plusKey(key('t', { target: document.getElementById(id) }), { doc: true }), id).toBeNull();
  });

  it('never fires while typing', () => {
    document.body.innerHTML = `<input id="a"><textarea id="b"></textarea><select id="c"></select>
      <div contenteditable="true"><span id="d">x</span></div><div contenteditable id="e"></div><div contenteditable="false" id="f"></div><button id="g"></button>`;
    for (const id of ['a', 'b', 'c', 'd', 'e']) expect(plusKey(key('f', { target: document.getElementById(id) }), on), id).toBeNull();
    expect(plusKey(key('f', { target: document.getElementById('f') }), on)).toBe('sig');
    expect(plusKey(key('f', { target: document.getElementById('g') }), on)).toBe('sig');
  });
});

describe('isTyping', () => {
  it('is false with no element', () => {
    expect(isTyping(null)).toBe(false);
    expect(isTyping(document)).toBe(false);
  });
});

describe('plusLetter', () => {
  it('gives the upper-case letter of each row, and nothing for a row without one', () => {
    expect(Object.values(PLUS_KEYS).map(plusLetter)).toEqual(['F', 'I', 'D', 'E', 'T', 'H', 'M', 'P', 'S', 'B', 'X']);
    expect(plusLetter('page')).toBe('');
  });

  it('uses one letter per row', () => {
    expect(new Set(Object.values(PLUS_KEYS)).size).toBe(Object.keys(PLUS_KEYS).length);
  });
});

describe('sticky tools (issue #213)', () => {
  it('keeps Firma, Iniciales, Sello, Fecha and Marca on; Firma digital and Texto end after one click', () => {
    expect(['sig', 'ini', 'stamp', 'date', 'check'].every(isSticky)).toBe(true);
    expect(isSticky('cert')).toBe(false);
    expect(isSticky('text')).toBe(false);
  });

  it('the same row again ends it; another row or none arms the chosen one', () => {
    expect(pickTool('sig', 'sig')).toBe('end');
    expect(pickTool('sig', 'date')).toBe('arm');
    expect(pickTool(null, 'sig')).toBe('arm');
    expect(pickTool('text', 'text')).toBe('arm');
  });

  it('says what is on and how to end it', () => {
    expect(toolStatus('Firma', 'tu firma')).toBe('Firma · Esc para terminar');
    expect(toolStatus('Firma', 'tu firma', true)).toBe('Toca donde va tu firma');
  });

  it('keeps Dibujar, Resaltar, Tapar and Tachar on, and on a phone asks to draw or drag instead of tapping', () => {
    expect(['ink', 'hl', 'white', 'redact'].every(isSticky)).toBe(true);
    expect(toolStatus('Dibujar', 'el dibujo', false, 'ink')).toBe('Dibujar · Esc para terminar');
    expect(toolStatus('Dibujar', 'el dibujo', true, 'ink')).toBe('Dibuja con el dedo');
    expect(toolStatus('Tachar', 'lo tachado', true, 'redact')).toBe('Arrastra sobre la página');
  });
});
