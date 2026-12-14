import { describe, expect, test, vi } from 'vitest';
import '../test-support/test-env.js';
import { loadPdf } from './reader.js';
import { makePdf } from '../test-support/fixtures.js';

vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs')).href };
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
