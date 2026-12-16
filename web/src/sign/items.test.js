import { describe, expect, test } from 'vitest';
import { copyOf, formatText, signatureWidth, stampSpec, textFormat, textItem, toDrawable } from './items.js';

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

describe('toDrawable', () => {
  const saved = { png: null, text: 'Laura Martín', ink: '#222222', initials: 'LM', today: '14 de diciembre de 2026' };

  test('a text keeps its lines, size, weight, ink and alignment', () => {
    const d = toDrawable({ t: 'text', text: 'Uno\ndos', x: 40, y: 25, s: 2, align: 'center', bold: true, color: 'black' }, saved);
    expect(d).toMatchObject({ kind: 'text', x: 0.4, y: 0.25, lines: ['Uno', 'dos'], bold: true, align: 'center', color: '#1c1b22' });
    expect(d.size).toBeCloseTo(0.043, 4);
    expect(d.minWidth).toBeCloseTo(8 * 0.043, 4);
  });

  test('a text with defaults is blue, left and regular; an empty text is nothing', () => {
    expect(toDrawable({ t: 'text', text: 'Hola', x: 1, y: 2 }, saved)).toMatchObject({ align: 'left', bold: false, color: '#1f2a6b' });
    expect(toDrawable({ t: 'text', text: '  \n', x: 1, y: 2 }, saved)).toBeNull();
  });

  test('characters the standard font cannot write make the text an image; accents and the euro do not', () => {
    expect(toDrawable({ t: 'text', text: 'Año 1.800 €', x: 1, y: 2 }, saved).kind).toBe('text');
    expect(toDrawable({ t: 'text', text: 'Hola 🙂', x: 1, y: 2 }, saved).kind).toBe('textimage');
    expect(toDrawable({ t: 'text', text: 'Привет', x: 1, y: 2 }, saved).kind).toBe('textimage');
  });

  test('the date is the saved date as a text', () => {
    expect(toDrawable({ t: 'date', x: 50, y: 62 }, saved)).toMatchObject({ kind: 'text', lines: [saved.today], minWidth: 0 });
  });

  test('a typed signature and initials are handwriting; a drawn one is an image at the height of the prototype', () => {
    expect(toDrawable({ t: 'sig', x: 10, y: 20 }, saved)).toMatchObject({ kind: 'hand', text: 'Laura Martín', ink: '#222222', size: 0.06 });
    expect(toDrawable({ t: 'ini', x: 10, y: 20, s: 2 }, saved)).toMatchObject({ kind: 'hand', text: 'LM', size: 0.12 });
    expect(toDrawable({ t: 'sig', x: 10, y: 20 }, { ...saved, png: 'data:image/png;base64,AA==' })).toMatchObject({ kind: 'drawn', h: 0.09, src: 'data:image/png;base64,AA==' });
    expect(toDrawable({ t: 'sig', x: 10, y: 20 }, {})).toBeNull();
  });

  test('a mark is a check or a cross', () => {
    expect(toDrawable({ t: 'check', x: 10, y: 20 }, saved)).toMatchObject({ kind: 'check', size: 0.034 });
    expect(toDrawable({ t: 'check', cross: true, x: 10, y: 20 }, saved).kind).toBe('cross');
  });

  test('a stamp is its picture with what it shows at its scale; an empty stamp and other kinds are nothing', () => {
    expect(toDrawable({ t: 'stamp', name: ' Estudio López, S.L. ', cif: 'B12345678', shape: 'round', ink: 'red', x: 70, y: 80, s: 1.2 }, saved)).toEqual({
      x: 0.7, y: 0.8, kind: 'stampart', s: 1.2, spec: { shape: 'round', ink: 'red', name: 'Estudio López, S.L.', cif: 'B12345678', address: '', city: '', phone: '' },
    });
    expect(toDrawable({ t: 'stamp', name: '', x: 70, y: 80 }, saved)).toBeNull();
    expect(toDrawable({ t: 'cert', x: 1, y: 1 }, saved)).toBeNull();
  });

  test('a stamp saved before shapes and inks is a blue rectangular one; unknown values fall back to them', () => {
    expect(stampSpec({ name: 'Estudio', cif: 'B1', city: 'Madrid' })).toEqual({ shape: 'rect', ink: 'blue', name: 'Estudio', cif: 'B1', address: '', city: 'Madrid', phone: '' });
    expect(stampSpec({ name: 'Estudio', shape: 'star', ink: '#ff0000' })).toMatchObject({ shape: 'rect', ink: 'blue' });
    expect(stampSpec()).toEqual({ shape: 'rect', ink: 'blue', name: '', cif: '', address: '', city: '', phone: '' });
  });

  test('a certificate stamp is black text in a box as wide as on screen, like AutoFirma', () => {
    const lines = ['Firmado por ADA PRUEBA el día 04/12/2026 con un certificado emitido por AC Prueba'];
    expect(toDrawable({ t: 'cert', x: 40, y: 80, lines }, { withCertificate: true })).toEqual({ x: 0.4, y: 0.8, kind: 'certstamp', size: 0.0145, width: 0.36, lines, color: '#000000' });
    expect(toDrawable({ t: 'cert', x: 40, y: 80, lines }, {})).toBeNull();
  });
});

describe('signatureWidth', () => {
  test('the typed signature is as wide as the download draws it, from its width in em', () => {
    expect(signatureWidth({ text: 'Ana' }, { handEm: 5 })).toBeCloseTo(30, 5);
    expect(signatureWidth({ text: 'Ana' }, { handEm: 10 })).toBeCloseTo(60, 5);
  });
  test('the drawn signature is as wide as its proportions say at the drawn height', () => {
    expect(signatureWidth({ png: 'data:image/png;base64,x' }, { png: { w: 200, h: 100 } })).toBeCloseTo(18, 5);
    expect(signatureWidth({ png: 'data:image/png;base64,x' }, { png: { w: 100, h: 100 } })).toBeCloseTo(9, 5);
  });
  test('without a signature, or when it cannot be measured, there is no width', () => {
    expect(signatureWidth({}, {})).toBeNull();
    expect(signatureWidth({ text: 'Ana' }, { handEm: 0 })).toBeNull();
    expect(signatureWidth({ png: 'x' }, { png: { w: 0, h: 0 } })).toBeNull();
    expect(signatureWidth({ png: 'x' }, {})).toBeNull();
  });
});
