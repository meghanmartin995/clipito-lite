import { describe, expect, test } from 'vitest';
import { copyOf, formatText, textFormat, textItem } from './items.js';

const text = { t: 'text', text: 'Hola', x: 40, y: 50, k: 1 };

describe('formatText', () => {
  test('align, bold and ink change one value each', () => {
    expect(formatText(text, { align: 'center' }).align).toBe('center');
    expect(formatText(text, { bold: true }).bold).toBe(true);
    expect(formatText(text, { color: 'black' }).color).toBe('black');
    expect(formatText(text, { align: 'justify', color: 'red' })).toEqual(text);
  });
  test('size goes up and down by steps and stays between 0.5 and 2.5', () => {
    expect(formatText(text, { bigger: true }).s).toBeCloseTo(1.15, 3);
    expect(formatText(text, { smaller: true }).s).toBeCloseTo(0.87, 2);
    expect(formatText({ ...text, s: 2.4 }, { bigger: true }).s).toBe(2.5);
    expect(formatText({ ...text, s: 0.52 }, { smaller: true }).s).toBe(0.5);
  });
  test('does not change the given element', () => {
    formatText(text, { bold: true });
    expect(text.bold).toBeUndefined();
  });
  test('textFormat gives the defaults', () => {
    expect(textFormat(text)).toEqual({ align: 'left', bold: false, color: 'blue', s: 1 });
  });
});

describe('copyOf', () => {
  test('same page: a little to the side; other page: same place; both keep the format', () => {
    const t = { ...text, align: 'center', bold: true, color: 'black', mine: true };
    expect(copyOf(t, { samePage: true })).toEqual({ t: 'text', text: 'Hola', x: 43, y: 53, align: 'center', bold: true, color: 'black' });
    expect(copyOf(t, { samePage: false })).toMatchObject({ x: 40, y: 50, align: 'center', bold: true, color: 'black' });
    expect(copyOf(t, { samePage: false }).k).toBeUndefined();
  });
  test('stays inside the page', () => {
    expect(copyOf({ ...text, x: 97, y: 98 }, { samePage: true })).toMatchObject({ x: 96, y: 97 });
  });
});

describe('textItem', () => {
  test('keeps the line breaks', () => expect(textItem('a\r\nb\n')).toEqual({ t: 'text', text: 'a\nb', x: 50, y: 62 }));
  test('nothing to paste: no element', () => {
    expect(textItem('')).toBeNull();
    expect(textItem('  \n ')).toBeNull();
    expect(textItem(undefined)).toBeNull();
  });
});
