import { describe, expect, test } from 'vitest';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { fitStamp, fitStampAtPoint, freeStamp, nearestFree, stampFits } from './spots.js';
import { certRows, certStampSize, CERT_MIN_PT } from './items.js';
import { wrapText } from '../pdf/overlay.js';

// the stamp as AutoFirma writes it, on an A4 page (595 x 842 points)
const TEXT = ['Firmado por PRUEBA ADA - 00000000T el día 16/12/2026 con un certificado emitido por PRUEBA ADA - 00000000T'];
const A4 = certStampSize(TEXT, 595, 842);
const line = (text, x, x1, y, page = 0) => ({ page, x, x1, y, y0: y - 1, y1: y + 1, text });
const box = g => ({ x0: g.x - A4.w * g.s / 2, x1: g.x + A4.w * g.s / 2, y0: g.y - A4.h * g.s / 2, y1: g.y + A4.h * g.s / 2 });
const touches = (b, l) => l.x < b.x1 && l.x1 > b.x0 && l.y0 < b.y1 && l.y1 > b.y0;
const clear = (g, lines) => !lines.filter(l => l.page === g.page).some(l => touches(box(g), l));

// a page of text from 10 % to 60 % of its height, then a signature block: «Firma del vocal:» and a line of underscores below
const body = Array.from({ length: 17 }, (_, i) => line('Reunido el jurado el 12 de diciembre de 2026 en el local de la asociación', 10, 88, 10 + 3 * i));
const vocal = line('Firma del vocal:', 10, 25, 66);
const rule = line('______________________________', 10, 40, 74);
const acta = [...body, vocal, rule];

describe('certStampSize: the stamp as overlay.js draws it', () => {
  test('wraps into the same rows as overlay.js with Courier', async () => {
    const doc = await PDFDocument.create();
    const courier = await doc.embedFont(StandardFonts.Courier);
    const size = 10;
    const width = (0.36 / 0.0145) * size - 2 * 0.8 * size;
    const texts = [TEXT[0], 'Firmado por MARTÍN RUIZ LAURA - 12345678Z el día 04/12/2026 con un certificado emitido por AC FNMT Usuarios', 'x'.repeat(90), 'corto', 'a b c d e f g h i j k l m n o p q r s t u v w x y z 0123456789012345678901234567890123456789'];
    for (const t of texts) expect(certRows([t])).toBe(wrapText(courier, t, size, width).length);
  });

  test('is 36 % of the page wide, its height follows its rows, and shrinks no further than 6 pt Courier', () => {
    expect(A4.w).toBeCloseTo(36, 5);
    expect(A4.h).toBeCloseTo((3 * 1.15 + 1.2) * 0.0145 * 595 / 842 * 100, 5);
    expect(A4.min * 0.0145 * 595).toBeCloseTo(CERT_MIN_PT, 5);
    expect(certStampSize(TEXT, 300, 400).min).toBe(1); // too narrow for 6 pt at a smaller scale: never shrunk there
  });
});

describe('fitStamp: at a signature site', () => {
  test('after a label ending in a colon: its left edge after the label, shrunk if needed, touching no line', () => {
    const spot = { page: 0, x: 26, y: 66, kind: 'label', align: 'start', s: 1, w: 20, h: 6.4, label: vocal.text, box: { x0: 10, x1: 25, y0: 65, y1: 67 } };
    const lines = [...body, vocal, line('Fecha: 16/12/2026', 10, 30, 69.5)];
    const g = fitStamp(spot, lines, A4);
    expect(g.page).toBe(0);
    expect(box(g).x0).toBeGreaterThanOrEqual(25);
    expect(Math.abs(g.y - 66)).toBeLessThan(3);
    expect(g.s).toBeLessThan(1); // «Fecha:» below leaves less room than the stamp at full size
    expect(g.s).toBeGreaterThanOrEqual(A4.min);
    expect(clear(g, lines)).toBe(true);
  });

  test('a label with a line of underscores under it: between the two when it fits there, off both', () => {
    const spot = { page: 0, x: 26, y: 66, kind: 'label', align: 'start', s: 1, w: 20, h: 6.4, label: vocal.text, box: { x0: 10, x1: 25, y0: 65, y1: 67 } };
    const g = fitStamp(spot, acta, A4);
    expect(box(g).y0).toBeGreaterThan(vocal.y1);
    expect(box(g).y1).toBeLessThan(rule.y0);
    expect(clear(g, acta)).toBe(true);
  });

  test('with a line to sign on: centred on it and just above it, never over its underscores', () => {
    const lines = [...body, rule, line('Fdo. El vocal', 10, 24, 77)];
    const spot = { page: 0, x: 25, y: 70, kind: 'label', s: 1, w: 20, h: 6.4, label: 'Fdo. El vocal', ruleAbove: true, box: { x0: 10, x1: 24, y0: 76, y1: 78 } };
    const g = fitStamp(spot, lines, A4);
    expect(box(g).y1).toBeLessThanOrEqual(rule.y0);
    expect(g.s).toBe(1);
    expect(clear(g, lines)).toBe(true);
  });

  test('a signature field: centred inside it', () => {
    const spot = { page: 0, x: 50, y: 85, kind: 'field', s: 1, w: 20, h: 6.4, label: 'firma', box: { x0: 30, x1: 70, y0: 80, y1: 90 } };
    const g = fitStamp(spot, body, A4);
    expect(g).toMatchObject({ page: 0, s: 1, x: 50, y: 85 });
  });

  test('a site with no room beside it: the free place nearest to it on its page', () => {
    const crowded = [...acta, line('Nombre del vocal y DNI del vocal que firma esta acta', 27, 95, 66)];
    const spot = { page: 0, x: 26, y: 66, kind: 'label', align: 'start', s: 1, w: 20, h: 6.4, label: vocal.text, box: { x0: 10, x1: 25, y0: 65, y1: 67 } };
    const g = fitStamp(spot, crowded, A4);
    expect(clear(g, crowded)).toBe(true);
    expect(g.page).toBe(0);
    expect(g.y).toBeGreaterThan(66); // below the block, the nearest room
  });

  test('a page with no room at all: null', () => {
    const full = Array.from({ length: 33 }, (_, i) => line('texto', 1, 99, 1 + 3 * i));
    const spot = { page: 0, x: 50, y: 50, kind: 'label', s: 1, w: 20, h: 6.4, label: 'Firma', box: { x0: 40, x1: 60, y0: 49, y1: 51 } };
    expect(fitStamp(spot, full, A4)).toBeNull();
  });
});

describe('fitStampAtPoint: at a click', () => {
  test('in an empty place its left edge goes on the click, at full size', () => {
    const g = fitStampAtPoint({ page: 0, x: 20, y: 85 }, acta, A4);
    expect(g).toMatchObject({ page: 0, s: 1 });
    expect(box(g).x0).toBeCloseTo(20, 5);
  });

  test('a click on the text moves it off the text instead of covering it', () => {
    const g = fitStampAtPoint({ page: 0, x: 30, y: 40 }, acta, A4);
    expect(clear(g, acta)).toBe(true);
    expect(g.s).toBeGreaterThanOrEqual(A4.min);
  });

  test('a click on an empty signature line puts the stamp on that line, clear of every other text', () => {
    const g = fitStampAtPoint({ page: 0, x: 12, y: 74 }, acta, A4);
    const rule = acta.filter(l => l.page === 0 && /^_{3,}$/.test(l.text)).sort((p, q) => Math.abs(p.y - 74) - Math.abs(q.y - 74))[0];
    const b = box(g);
    expect(b.y0 <= rule.y1 && b.y1 >= rule.y0).toBe(true);
    expect(b.x0 < rule.x1 && b.x1 > rule.x).toBe(true);
    expect(clear(g, acta.filter(l => l !== rule))).toBe(true);
  });
});

describe('freeStamp: no signature site', () => {
  test('goes under the last line of the last page, at its left margin', () => {
    const pages = [...body, ...body.map(l => ({ ...l, page: 1 })).slice(0, 5)];
    const g = freeStamp(2, pages, () => A4);
    expect(g.page).toBe(1);
    expect(g.s).toBe(1);
    expect(box(g).x0).toBeCloseTo(10, 0);
    expect(box(g).y0).toBeGreaterThan(22);
    expect(box(g).y0).toBeLessThanOrEqual(24.5);
    expect(clear(g, pages)).toBe(true);
  });

  test('a full last page: an earlier page with room', () => {
    const full = Array.from({ length: 33 }, (_, i) => line('texto', 1, 99, 1 + 3 * i, 1));
    const g = freeStamp(2, [...body, ...full], () => A4);
    expect(g.page).toBe(0);
    expect(clear(g, [...body, ...full])).toBe(true);
  });

  test('shrinks no further than legible to fit a gap, and with no gap anywhere gives null (the person clicks)', () => {
    const gap = A4.h * 0.8 + 2 * 0.6 + 0.6; // room for the stamp at 80 %, with its margin
    const tight = [...Array.from({ length: 10 }, (_, i) => line('texto', 1, 99, 2 + 3 * i)), ...Array.from({ length: 30 }, (_, i) => line('texto', 1, 99, 31 + gap + 3 * i))];
    const g = freeStamp(1, tight, () => A4);
    expect(g.s).toBeLessThan(1);
    expect(g.s).toBeGreaterThanOrEqual(A4.min);
    expect(clear(g, tight)).toBe(true);
    const full = Array.from({ length: 33 }, (_, i) => line('texto', 1, 99, 1 + 3 * i));
    expect(freeStamp(1, full, () => A4)).toBeNull();
  });
});

describe('nearestFree and stampFits', () => {
  test('keep the stamp inside the page and off every line', () => {
    const g = nearestFree(acta, A4, { x: 50, y: 99 });
    expect(stampFits(box(g), acta)).toBe(true);
    expect(box(g).y1).toBeLessThanOrEqual(98 + 1e-9);
  });
});
