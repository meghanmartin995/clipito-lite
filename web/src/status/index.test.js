import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { showStatus, withStatus, statusText, STATUS_EN, HINT_AFTER_MS, CONVERTING, CONVERT_HINT, WAKING_HINT, CANCEL } from './index.js';
import * as status from './index.js';

const $ = s => document.querySelector(s);

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="doc"><div id="toastSlot"></div></div><div id="box"></div>';
});
afterEach(() => vi.useRealTimers());

describe('showStatus', () => {
  test('says what is happening in a polite live region', () => {
    const s = showStatus({ text: CONVERTING });
    const el = $('.status');
    expect(el).toBe(s.el);
    expect(el.getAttribute('role')).toBe('status');
    expect(el.getAttribute('aria-live')).toBe('polite');
    expect(el.querySelector('.status-text').textContent).toBe('Convirtiendo a PDF…');
  });

  test('floats on the page, or in the toast slot while a document is open', () => {
    showStatus({ text: 'a' });
    expect($('.status').parentElement).toBe(document.body);
    $('#doc').classList.add('on');
    showStatus({ text: 'b' });
    expect($('#toastSlot .status .status-text').textContent).toBe('b');
  });

  test('goes inline in the element it is given', () => {
    showStatus({ text: 'a', mount: $('#box') });
    expect($('#box .status.inline')).not.toBeNull();
  });

  test('without a total the bar shimmers and there is no count', () => {
    showStatus({ text: 'a' });
    expect($('.status-bar').classList.contains('unknown')).toBe(true);
    expect($('.status-count').hidden).toBe(true);
  });

  test('with a total it shows the part done as a bar and N / M, and update moves it', () => {
    const s = showStatus({ text: 'Leyendo', done: 3, total: 12 });
    expect($('.status-bar').classList.contains('unknown')).toBe(false);
    expect($('.status-bar i').style.width).toBe('25%');
    expect($('.status-count').hidden).toBe(false);
    expect($('.status-count').textContent).toBe('3 / 12');
    s.update({ done: 12 });
    expect($('.status-bar i').style.width).toBe('100%');
    expect($('.status-count').textContent).toBe('12 / 12');
    s.update({ done: 40 });
    expect($('.status-count').textContent).toBe('12 / 12');
  });

  test('the second line shows only after about 3 seconds', () => {
    showStatus({ text: CONVERTING, hint: CONVERT_HINT });
    expect(HINT_AFTER_MS).toBe(3000);
    expect($('.status-hint').hidden).toBe(true);
    vi.advanceTimersByTime(2999);
    expect($('.status-hint').hidden).toBe(true);
    vi.advanceTimersByTime(1);
    expect($('.status-hint').hidden).toBe(false);
    expect($('.status-hint').textContent).toBe(CONVERT_HINT);
    expect($('.status').classList.contains('has-hint')).toBe(true);
  });

  test('a hint given late shows at once; one given early waits', () => {
    const s = showStatus({ text: 'a' });
    s.update({ hint: WAKING_HINT });
    expect($('.status-hint').hidden).toBe(true);
    vi.advanceTimersByTime(HINT_AFTER_MS);
    expect($('.status-hint').textContent).toBe(WAKING_HINT);
    s.update({ hint: CONVERT_HINT, text: 'b' });
    expect($('.status-hint').textContent).toBe(CONVERT_HINT);
    expect($('.status-text').textContent).toBe('b');
  });

  test('a new text is a new step: its hint waits 3 seconds again', () => {
    const s = showStatus({ text: 'uno', hint: 'h1' });
    vi.advanceTimersByTime(HINT_AFTER_MS);
    expect($('.status-hint').hidden).toBe(false);
    s.update({ text: 'dos', hint: 'h2' });
    expect($('.status-hint').hidden).toBe(true);
    vi.advanceTimersByTime(HINT_AFTER_MS);
    expect($('.status-hint').textContent).toBe('h2');
    s.update({ text: 'dos', done: 1, total: 2 });
    expect($('.status-hint').hidden).toBe(false);
  });

  test('Cancelar shows only with onCancel; it stops the wait and removes the line', () => {
    showStatus({ text: 'a' }).close();
    expect(document.querySelector('.status-cancel')).toBeNull();
    const onCancel = vi.fn();
    showStatus({ text: 'b', onCancel });
    const button = $('.status-cancel');
    expect(button.textContent).toBe(CANCEL);
    expect(button.type).toBe('button');
    button.click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect($('.status')).toBeNull();
  });

  test('close removes it, twice is fine, and update after close does nothing', () => {
    const s = showStatus({ text: 'a', hint: 'h' });
    s.close();
    s.close();
    s.update({ text: 'b' });
    expect($('.status')).toBeNull();
    vi.advanceTimersByTime(HINT_AFTER_MS);
    expect(s.el.querySelector('.status-hint').hidden).toBe(true);
  });

  test('with delayMs a wait that ends sooner shows nothing', () => {
    const quick = showStatus({ text: 'a', delayMs: 400 });
    expect($('.status')).toBeNull();
    quick.close();
    vi.advanceTimersByTime(400);
    expect($('.status')).toBeNull();
    showStatus({ text: 'b', delayMs: 400 });
    vi.advanceTimersByTime(400);
    expect($('.status-text').textContent).toBe('b');
  });

  test('lang en translates its own texts and leaves others as they are', () => {
    showStatus({ text: CONVERTING, hint: CONVERT_HINT, hintAfterMs: 0, onCancel: () => {}, lang: 'en' });
    expect($('.status-text').textContent).toBe('Converting to PDF…');
    expect($('.status-hint').textContent).toBe('Large documents take a little while');
    expect($('.status-cancel').textContent).toBe('Cancel');
    expect(statusText('Otra cosa', 'en')).toBe('Otra cosa');
    expect(statusText(CONVERTING)).toBe(CONVERTING);
  });

  test('every Spanish text of the module has its English', () => {
    const texts = Object.values(status).filter(v => typeof v === 'string');
    expect(texts.length).toBeGreaterThan(20);
    for (const text of texts) expect(STATUS_EN[text], text).toBeTruthy();
  });
});

describe('withStatus', () => {
  test('shows the status while the work runs and removes it after, also when it fails', async () => {
    let seen = null;
    const result = await withStatus({ text: 'a' }, async s => { seen = $('.status'); s.update({ done: 1, total: 2 }); return 7; });
    expect(result).toBe(7);
    expect(seen).not.toBeNull();
    expect($('.status')).toBeNull();
    await expect(withStatus({ text: 'b' }, async () => { throw new Error('x'); })).rejects.toThrow('x');
    expect($('.status')).toBeNull();
  });
});
