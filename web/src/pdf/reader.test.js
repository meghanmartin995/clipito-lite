import { describe, expect, test, vi } from 'vitest';
import '../test-support/test-env.js';
import { loadPdf, readText, readFields } from './reader.js';
import { makePdf } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

describe('reader', () => {
  test('reads page count and sizes', async () => {
    const r = await loadPdf(await makePdf({ pages: 3, size: [300, 400] }), {});
    expect(r.pageCount).toBe(3);
    expect(r.sizes.map(s => s.w)).toEqual([300, 310, 320]);
    expect(r.signed).toBe(false);
  });

  test('detects a filled signature field', async () => {
    const r = await loadPdf(await makePdf({ pages: 1, signature: true }), {});
    expect(r.signed).toBe(true);
  });

  test('a plain text field is not a signature', async () => {
    const r = await loadPdf(await makePdf({ pages: 1, fields: [{ name: 'a', value: 'x' }] }), {});
    expect(r.signed).toBe(false);
  });

  test('bytes that are not a pdf throw not_pdf', async () => {
    await expect(loadPdf(new TextEncoder().encode('hello world'), {})).rejects.toMatchObject({ code: 'not_pdf' });
  });

  test('a broken pdf throws damaged', async () => {
    await expect(loadPdf(new TextEncoder().encode('%PDF-1.7\nnot really a pdf'), {})).rejects.toMatchObject({ code: 'damaged' });
  });

  test('asks for the password with the reason, then opens', async () => {
    const bytes = await makePdf({ pages: 2, password: 'clave' });
    const reasons = [];
    const answers = ['mala', 'clave'];
    const r = await loadPdf(bytes, { askPassword: async reason => { reasons.push(reason); return answers.shift(); } });
    expect(reasons).toEqual(['needed', 'incorrect']);
    expect(r.pageCount).toBe(2);
    expect(r.password).toBe('clave');
  });

  test('cancelling the password throws password_cancelled', async () => {
    const bytes = await makePdf({ pages: 1, password: 'clave' });
    await expect(loadPdf(bytes, { askPassword: async () => null })).rejects.toMatchObject({ code: 'password_cancelled' });
  });
});

describe('reader text and fields', () => {
  test('reads text items with position and size', async () => {
    const { pdf } = await loadPdf(await makePdf({ pages: 1, lines: [{ text: 'Nombre:', x: 40, y: 300, size: 12 }] }), {});
    const items = await readText(pdf, 0);
    const item = items.find(i => i.str.startsWith('Nombre'));
    expect(item.x).toBeCloseTo(40);
    expect(item.y).toBeCloseTo(300);
    expect(item.size).toBeCloseTo(12);
    expect(item.w).toBeGreaterThan(20);
  });

  test('reads form fields with kind, value, page and box', async () => {
    const { pdf } = await loadPdf(await makePdf({ pages: 2, fields: [{ name: 'dni', page: 1, value: '' }, { name: 'nombre', page: 0, value: 'Ana' }] }), {});
    const fields = await readFields(pdf);
    const dni = fields.find(f => f.name === 'dni');
    expect(dni).toMatchObject({ n: 1, kind: 'text', value: '', readOnly: false })
    expect(dni.w).toBeGreaterThan(148);
    expect(dni.h).toBeGreaterThan(19);;
    expect(fields.find(f => f.name === 'nombre')).toMatchObject({ n: 0, value: 'Ana' });
  });

  test('a signature widget is kind sign', async () => {
    const { pdf } = await loadPdf(await makePdf({ pages: 1, signature: true }), {});
    expect((await readFields(pdf)).find(f => f.name === 'Signature1').kind).toBe('sign');
  });
});
