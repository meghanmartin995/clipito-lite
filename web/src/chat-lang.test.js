import { describe, expect, test, vi } from 'vitest';
import { createChatLanguage, detectLanguage } from './chat-lang.js';

describe('chat language', () => {
  test.each([
    ['fill this in for me', 'en'],
    ['what is the deposit?', 'en'],
    ['yes', 'en'],
    ['skip', 'en'],
    ['sign it', 'en'],
    ['my name is Lucía Gómez Pardo', 'en'],
    ['rellénalo', 'es'],
    ['¿Cuál es la fianza?', 'es'],
    ['Sí', 'es'],
    ['hoy', 'es'],
  ])('%s is %s', (text, lang) => {
    expect(detectLanguage(text)).toBe(lang);
  });

  test.each(['Lucía Gómez Pardo', 'Lucía Gómez de la Fuente', '48392716A', 'lucia.gomez@ejemplo.es', 'Calle Mayor 3, 28013 Madrid',
    '612 345 678', '20/01/2027', 'ok', 'no', 'Sandra Page', 'Will', 'ES91 2100 0418 4502 0005 1332', ''])('%s changes nothing', text => {
    expect(detectLanguage(text)).toBe(null);
  });

  test('a clear English message turns the chat to English; names and ids keep it; Spanish turns it back', () => {
    const chat = createChatLanguage({ page: () => 'es' });
    const seen = vi.fn();
    chat.onChange(seen);
    expect(chat.current()).toBe('es');
    expect(chat.forApi()).toBe(null);
    expect(chat.note('fill this in for me')).toBe(true);
    expect(chat.current()).toBe('en');
    expect(chat.forApi()).toBe('en');
    chat.note('Lucía Gómez Pardo');
    chat.note('48392716A');
    chat.note('lucia.gomez@ejemplo.es');
    expect(chat.current()).toBe('en');
    expect(chat.note('rellénalo, por favor')).toBe(true);
    expect(chat.current()).toBe('es');
    expect(chat.forApi()).toBe('es');
    expect(seen.mock.calls).toEqual([['en'], ['es']]);
  });

  test('with the page in English the chat starts in English', () => {
    const chat = createChatLanguage({ page: () => 'en' });
    expect(chat.current()).toBe('en');
    expect(chat.forApi()).toBe('en');
    expect(chat.note('firma aquí, por favor')).toBe(true);
    expect(chat.current()).toBe('es');
  });

});
