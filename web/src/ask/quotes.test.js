import { describe, expect, test, vi } from 'vitest';
import { quoteList } from './view.js';

describe('quotes under an answer', () => {
  test('no quotes, an empty list or broken items give nothing', () => {
    expect(quoteList(document, undefined)).toBeNull();
    expect(quoteList(document, [])).toBeNull();
    expect(quoteList(document, [{ quote: '  ', page: 1 }, { quote: 'a b', page: 0 }, { quote: 'a b' }, 'a b'])).toBeNull();
  });

  test('each quote is a button with the quote in «» and its page, in that order', () => {
    const list = quoteList(document, [
      { quote: 'Renta mensual: 850 EUR', page: 2 },
      { quote: 'fianza de dos mensualidades', page: 3 },
    ]);
    const buttons = [...list.querySelectorAll('button.quote')];
    expect(list.className).toBe('quotes');
    expect(buttons.map(b => b.type)).toEqual(['button', 'button']);
    expect(buttons.map(b => b.textContent)).toEqual(['«Renta mensual: 850 EUR» pág. 2', '«fianza de dos mensualidades» pág. 3']);
    expect(buttons[0].querySelector('span').classList.contains('a-noi18n')).toBe(true);
    expect(buttons[0].querySelector('small').textContent).toBe('pág. 2');
  });

  test('a click asks for the page of that quote', () => {
    const onPage = vi.fn();
    const list = quoteList(document, [{ quote: 'uno dos', page: 1 }, { quote: 'tres cuatro', page: 3 }], { onPage });
    list.querySelectorAll('button')[1].click();
    expect(onPage).toHaveBeenCalledExactlyOnceWith(3);
  });

  test('the quote goes in as text, never as HTML', () => {
    const markup = '<b>hola</b><i>adios</i>';
    const list = quoteList(document, [{ quote: markup, page: 1 }]);
    expect(list.querySelector('b')).toBeNull();
    expect(list.querySelector('i')).toBeNull();
    expect(list.querySelector('span').textContent).toBe(`«${markup}»`);
  });
});
