import { describe, expect, test } from 'vitest';
import { setupReveal } from './index.js';

describe('the eye on password fields', () => {
  test('shows and hides what was typed, also for fields added later', async () => {
    document.body.innerHTML = '<form><input id="a" type="password"></form>';
    const stop = setupReveal(document);
    const a = document.querySelector('#a');
    const eye = a.parentElement.querySelector('.reveal-btn');
    expect(eye.getAttribute('aria-label')).toBe('Mostrar contraseña');
    eye.click();
    expect(a.type).toBe('text');
    expect(eye.getAttribute('aria-label')).toBe('Ocultar contraseña');
    eye.click();
    expect(a.type).toBe('password');
    document.body.insertAdjacentHTML('beforeend', '<div><input id="b" type="password"></div>');
    await new Promise(r => setTimeout(r, 0));
    expect(document.querySelector('#b').parentElement.querySelector('.reveal-btn')).not.toBeNull();
    stop();
  });

  test('the eye does not submit the form', () => {
    document.body.innerHTML = '<form><input id="c" type="password"></form>';
    let sent = 0;
    document.querySelector('form').addEventListener('submit', e => { e.preventDefault(); sent++; });
    setupReveal(document)();
    document.querySelector('.reveal-btn').click();
    expect(sent).toBe(0);
  });

  test('a field focused before the eye is added keeps the focus', async () => {
    document.body.innerHTML = '<form></form>';
    const stop = setupReveal(document);
    const input = document.createElement('input');
    input.type = 'password';
    document.querySelector('form').append(input);
    input.focus();
    await new Promise(r => setTimeout(r, 0));
    expect(input.parentElement.classList.contains('reveal-wrap')).toBe(true);
    expect(document.activeElement).toBe(input);
    stop();
  });
});
