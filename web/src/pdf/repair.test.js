import '../test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { makePdf } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
const writable = vi.hoisted(() => ({ first: true }));
vi.mock('./repair.js', async importActual => {
  const actual = await importActual();
  // the first inspection says pdf-lib cannot write the file, as with a file only pdf.js understands
  return { ...actual, inspectPdf: vi.fn(async (...args) => ({ ...(await actual.inspectPdf(...args)), ...(writable.first ? { writable: (writable.first = false) } : {}) })) };
});

const corpus = name => new Uint8Array(readFileSync(resolve(process.cwd(), `../docs/samples/corpus/${name}`)));

describe('repair', () => {
  test('a file pdf-lib cannot write is written again by pdf.js, with the same pages, and opens with the same password', async () => {
    const { loadPdf } = await import('./reader.js');
    writable.first = true;
    const asked = [];
    const loaded = await loadPdf(corpus('con-contrasena.pdf'), { askPassword: async reason => { asked.push(reason); return 'clipito'; } });
    expect(asked).toEqual(['needed']);
    expect(loaded).toMatchObject({ repaired: true, password: 'clipito', pageCount: 1 });
    expect(loaded.bytes).not.toEqual(corpus('con-contrasena.pdf'));
    expect((await PDFDocument.load(loaded.bytes, { password: 'clipito' })).getPageCount()).toBe(1);
  });

  test('repairBytes gives null when no page is left, and a file pdf.js opens otherwise', async () => {
    const { repairBytes } = await vi.importActual('./repair.js');
    expect(await repairBytes(new TextEncoder().encode('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n'))).toBeNull();
    const whole = await makePdf({ pages: 2 });
    const fixed = await repairBytes(whole.slice(0, whole.length - 40));
    expect((await PDFDocument.load(fixed)).getPageCount()).toBe(2);
  });
});
