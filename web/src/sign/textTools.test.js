import { beforeEach, describe, expect, test, vi } from 'vitest';
import { setupSigning, syncTextBar } from './index.js';

let item, page2, host, el;
const clip = text => ({ getData: () => text, setData: vi.fn(), }); // minimal clipboardData
const fire = (type, text) => { const e = new Event(type, { bubbles: true, cancelable: true }); e.clipboardData = clip(text); document.body.dispatchEvent(e); return e; };

beforeEach(() => {
  document.body.innerHTML = '<div id="doc" class="on"><div id="pages"><div class="sheet"><div class="content"><div class="pl pl-text" data-p="0" data-j="0"><span class="pltext">Hola</span></div></div></div></div></div>';
  el = document.querySelector('.pl');
  item = { t: 'text', text: 'Hola', x: 40, y: 50 };
  page2 = [];
  let selected = true;
  host = {
    state: () => ({ pages: [{ adds: [item] }, { adds: page2 }] }),
    currentPage: vi.fn(() => 0), push: vi.fn(), putItem: vi.fn((i, a) => { selected = true; (i ? page2 : []).push(a); }),
    selected: () => (selected ? { page: 0, index: 0, item, el } : null),
    removeSelected: vi.fn(() => { selected = false; }),
    refreshItem: vi.fn(), openSignature: vi.fn(), toast: vi.fn(),
  };
  setupSigning(host);
  syncTextBar();
});

describe('text bar', () => {
  test('shows icon buttons for a selected text, with labels', () => {
    const buttons = [...document.querySelectorAll('.textbar button')];
    expect(buttons).toHaveLength(8);
    expect(buttons.every(b => b.getAttribute('aria-label') && !b.textContent.trim())).toBe(true);
  });
  test('marks the current format', () => {
    expect(document.querySelector('[data-id="left"]').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-id="blue"]').getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-id="bold"]').getAttribute('aria-pressed')).toBe('false');
  });
  test('each button is one change and one undo step', () => {
    document.querySelector('[data-id="center"]').click();
    document.querySelector('[data-id="bold"]').click();
    document.querySelector('[data-id="black"]').click();
    document.querySelector('[data-id="bigger"]').click();
    expect(item).toMatchObject({ align: 'center', bold: true, color: 'black' });
    expect(item.s).toBeCloseTo(1.15, 3);
    expect(host.push).toHaveBeenCalledTimes(4);
    expect(document.querySelector('[data-id="center"]').getAttribute('aria-pressed')).toBe('true');
  });
  test('goes away when the selection is not a text', () => {
    host.selected = () => null;
    syncTextBar();
    expect(document.querySelector('.textbar')).toBeNull();
  });
});

describe('clipboard', () => {
  test('copy keeps the element, paste on another page puts a copy in the same place', () => {
    const copied = fire('copy');
    expect(copied.defaultPrevented).toBe(true);
    expect(copied.clipboardData.setData).toHaveBeenCalledWith('text/plain', 'Hola');
    host.currentPage.mockReturnValue(1);
    fire('paste', 'Hola');
    expect(host.putItem).toHaveBeenCalledWith(1, { t: 'text', text: 'Hola', x: 40, y: 50 });
  });
  test('paste on the same page moves the copy a little', () => {
    fire('copy');
    fire('paste', 'Hola');
    expect(host.putItem).toHaveBeenCalledWith(0, { t: 'text', text: 'Hola', x: 43, y: 53 });
  });
  test('cut removes the selected element', () => {
    fire('cut');
    expect(host.removeSelected).toHaveBeenCalled();
  });
  test('text from another app with nothing selected makes a new text, line breaks kept', () => {
    host.selected = () => null;
    const e = fire('paste', 'uno\ndos');
    expect(e.defaultPrevented).toBe(true);
    expect(host.putItem).toHaveBeenCalledWith(0, { t: 'text', text: 'uno\ndos', x: 50, y: 62 });
  });
  test('text from another app with an element selected makes a new text', () => {
    expect(host.selected()).not.toBeNull();
    const e = fire('paste', 'de otra app');
    expect(e.defaultPrevented).toBe(true);
    expect(host.putItem).toHaveBeenCalledWith(0, { t: 'text', text: 'de otra app', x: 50, y: 62 });
  });
  test('text copied outside after copying inside wins', () => {
    fire('copy');
    host.selected = () => null;
    fire('paste', 'de fuera');
    expect(host.putItem).toHaveBeenCalledWith(0, expect.objectContaining({ text: 'de fuera' }));
  });
  test('empty paste changes nothing', () => {
    host.selected = () => null;
    fire('paste', '');
    expect(host.putItem).not.toHaveBeenCalled();
  });
  test('nothing is intercepted while writing in a text or a field', () => {
    host.selected = () => null;
    const input = document.createElement('input');
    document.body.appendChild(input);
    const e = new Event('paste', { bubbles: true, cancelable: true });
    e.clipboardData = clip('x');
    input.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    const t = document.createElement('span');
    t.setAttribute('contenteditable', 'plaintext-only');
    document.body.appendChild(t);
    const c = new Event('copy', { bubbles: true, cancelable: true });
    c.clipboardData = clip('');
    t.dispatchEvent(c);
    expect(c.defaultPrevented).toBe(false);
    expect(host.putItem).not.toHaveBeenCalled();
  });
});
