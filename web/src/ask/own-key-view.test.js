import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createOwnKeyView, isValidKey } from './own-key-view.js';

const indexHtml = readFileSync(resolve(__dirname, '../../app/index.html'), 'utf8');
const $ = selector => document.querySelector(selector);

function resetDom() {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
}

beforeEach(resetDom);

afterEach(() => {
  vi.restoreAllMocks();
});

function mount(options = {}) {
  let key = options.key ?? '';
  const handlers = { onSave: vi.fn(k => { key = k; }), onRemove: vi.fn(() => { key = ''; }), onTip: vi.fn() };
  const view = createOwnKeyView(document, { ...handlers, hasKey: () => key !== '', lang: options.lang });
  return { view, ...handlers, setKey: value => { key = value; } };
}

const type = (view, value) => {
  view.field.value = value;
  view.field.dispatchEvent(new Event('input'));
};
const buttons = view => [...view.panel.querySelectorAll('button')];
const saveButton = view => buttons(view)[0];
const removeButton = view => buttons(view)[1];

describe('own key view structure', () => {
  test('puts a key button in the ask form before the send button', () => {
    const { view } = mount();
    const form = $('#askForm');
    expect(view.button.parentElement).toBe(form);
    expect(view.button.nextElementSibling).toBe(form.querySelector('.go'));
    expect(view.button.title).not.toBe('');
    expect(view.button.getAttribute('aria-label')).toBe(view.button.title);
  });

  test('keeps the key field apart from the request field', () => {
    const { view } = mount();
    expect(view.field).not.toBe($('#askIn'));
    expect(view.field.type).toBe('password');
    expect(view.field.autocomplete).toBe('off');
    expect(view.field.spellcheck).toBe(false);
    expect($('#askForm').contains(view.field)).toBe(false);
    expect($('.ask').contains(view.panel)).toBe(true);
  });

  test('the panel starts closed and the button toggles it', () => {
    const { view } = mount();
    expect(view.panel.hidden).toBe(true);
    expect(view.button.getAttribute('aria-expanded')).toBe('false');
    view.button.click();
    expect(view.panel.hidden).toBe(false);
    expect(view.button.getAttribute('aria-expanded')).toBe('true');
    view.button.click();
    expect(view.panel.hidden).toBe(true);
    expect(view.button.getAttribute('aria-expanded')).toBe('false');
  });

  test('Escape closes the panel and clears the field', () => {
    const { view } = mount();
    view.button.click();
    type(view, 'sk-ant-123');
    view.field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(view.panel.hidden).toBe(true);
    expect(view.field.value).toBe('');
  });

  test('the button shows whether there is a key', () => {
    const { view, setKey } = mount();
    expect(view.button.classList.contains('on')).toBe(false);
    setKey('sk-ant-123');
    view.refresh();
    expect(view.button.classList.contains('on')).toBe(true);
    setKey('');
    view.refresh();
    expect(view.button.classList.contains('on')).toBe(false);
  });

  test('offers to remove only when there is a key', () => {
    const without = mount();
    expect(removeButton(without.view).hidden).toBe(true);
    resetDom();
    const withKey = mount({ key: 'sk-ant-123' });
    expect(removeButton(withKey.view).hidden).toBe(false);
  });
});

describe('own key view actions', () => {
  test('saves a valid key, empties the field and closes', () => {
    const { view, onSave } = mount();
    view.button.click();
    type(view, 'sk-ant-123');
    saveButton(view).click();
    expect(onSave).toHaveBeenCalledWith('sk-ant-123');
    expect(view.field.value).toBe('');
    expect(view.panel.hidden).toBe(true);
    expect(view.button.classList.contains('on')).toBe(true);
  });

  test('Enter saves and does not submit the ask form', () => {
    const { view, onSave } = mount();
    const submit = vi.fn();
    $('#askForm').addEventListener('submit', submit);
    view.button.click();
    type(view, 'sk-ant-123');
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    view.field.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(onSave).toHaveBeenCalledWith('sk-ant-123');
    expect(submit).not.toHaveBeenCalled();
  });

  test('trims the spaces around the key', () => {
    const { view, onSave } = mount();
    view.button.click();
    type(view, '  sk-ant-123  ');
    saveButton(view).click();
    expect(onSave).toHaveBeenCalledWith('sk-ant-123');
  });

  test.each([
    ['empty', ''],
    ['only spaces', '   '],
    ['inner space', 'sk ant'],
    ['non-ASCII', 'sk-ant-ñ'],
    ['control character', 'sk-ant-\x07'],
    ['too long', 'k'.repeat(257)],
  ])('does not save a key that is %s and shows a short tip', (_, value) => {
    const { view, onSave, onTip } = mount();
    view.button.click();
    view.field.maxLength = 1000; // jsdom does not cut typed values; the check must not rely on maxlength
    type(view, value);
    saveButton(view).click();
    expect(onSave).not.toHaveBeenCalled();
    expect(onTip).toHaveBeenCalledTimes(1);
    expect(onTip.mock.calls[0][0]).toBe(view.texts.invalid);
    expect(onTip.mock.calls[0][0]).not.toContain(value.trim() || '\u0000');
  });

  test('accepts the longest key', () => {
    expect(isValidKey('k'.repeat(256))).toBe(true);
    expect(isValidKey('k'.repeat(257))).toBe(false);
    expect(isValidKey('')).toBe(false);
  });

  test('removes the key and closes', () => {
    const { view, onRemove } = mount({ key: 'sk-ant-123' });
    view.button.click();
    removeButton(view).click();
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(view.panel.hidden).toBe(true);
    expect(view.button.classList.contains('on')).toBe(false);
  });

  test('never touches the request field and never logs the key', () => {
    const spies = ['log', 'info', 'warn', 'error', 'debug'].map(name => vi.spyOn(console, name).mockImplementation(() => {}));
    const input = $('#askIn');
    input.value = 'rellénalo';
    const { view } = mount();
    view.button.click();
    type(view, 'sk-ant-secret-999');
    saveButton(view).click();
    expect(input.value).toBe('rellénalo');
    expect($('#askForm').innerHTML).not.toContain('sk-ant-secret-999');
    spies.forEach(spy => expect(JSON.stringify(spy.mock.calls)).not.toContain('sk-ant-secret-999'));
  });
});

describe('own key view languages', () => {
  const es = () => mount({ lang: 'es' }).view;

  test('texts change with the language and are never empty', () => {
    const spanish = es();
    resetDom();
    const english = mount({ lang: 'en' }).view;
    expect(Object.keys(english.texts).sort()).toEqual(Object.keys(spanish.texts).sort());
    for (const name of Object.keys(spanish.texts)) {
      expect(spanish.texts[name]).not.toBe('');
      expect(english.texts[name]).not.toBe('');
      expect(english.texts[name]).not.toBe(spanish.texts[name]);
    }
    expect(english.keyRejectedMessage).not.toBe(spanish.keyRejectedMessage);
  });

  test('paints the texts of the language in the DOM', () => {
    const view = mount({ lang: 'en' }).view;
    expect(view.button.title).toBe(view.texts.button);
    expect(view.field.getAttribute('aria-label')).toBe(view.texts.label);
    expect(buttons(view).map(b => b.textContent)).toEqual([view.texts.save, view.texts.remove]);
    expect(view.panel.querySelector('small').textContent).toBe(view.texts.note);
  });

  test('rejected message is the one of the language', () => {
    expect(mount({ lang: 'en' }).view.keyRejectedMessage).toBe(mount({ lang: 'en' }).view.texts.rejected);
  });

  test('an unknown language falls back to Spanish', () => {
    const view = mount({ lang: 'fr' }).view;
    resetDom();
    expect(view.texts).toEqual(mount({ lang: 'es' }).view.texts);
  });
});
