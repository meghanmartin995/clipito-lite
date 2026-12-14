import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { buildPdf } from './writer.js';
import { makePdf, readFields, pageSizes } from '../test-support/fixtures.js';

const pg = (src, n, rot = 0) => ({ id: `${src}:${n}`, src, n, rot });

describe('writer', () => {
  test('keeps order, rotation and form fields', async () => {
    const bytes = await makePdf({ pages: 3, size: [300, 400], fields: [{ name: 'nombre', page: 0, value: 'Ana' }, { name: 'ciudad', page: 1, value: 'Lugo' }] });
    // moves page 3 first, rotates page 2, keeps page 1
    const out = await buildPdf([pg('a', 2), pg('a', 1, 90), pg('a', 0)], { a: { bytes } });
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(3);
    expect((await pageSizes(out)).map(s => s.rot)).toEqual([0, 90, 0]);
    expect(await readFields(out)).toEqual([
      { name: 'ciudad', type: 'PDFTextField', value: 'Lugo' },
      { name: 'nombre', type: 'PDFTextField', value: 'Ana' },
    ]);
  });

  test('page order follows the list', async () => {
    const a = await makePdf({ pages: 3, size: [300, 400] });
    const out = await buildPdf([pg('a', 2), pg('a', 0)], { a: { bytes: a } });
    expect((await pageSizes(out)).map(s => s.w)).toEqual([320, 300]);
  });

  test('adds the given rotation to the rotation the page already has', async () => {
    const bytes = await makePdf({ pages: 1 });
    const once = await buildPdf([pg('a', 0, 90)], { a: { bytes } });
    const twice = await buildPdf([pg('b', 0, 270)], { b: { bytes: once } });
    expect((await pageSizes(twice))[0].rot).toBe(0);
  });

  test('drops fields that only lived on removed pages', async () => {
    const bytes = await makePdf({ pages: 2, fields: [{ name: 'uno', page: 0, value: 'x' }, { name: 'dos', page: 1, value: 'y' }] });
    const out = await buildPdf([pg('a', 0)], { a: { bytes } });
    expect((await readFields(out)).map(f => f.name)).toEqual(['uno']);
  });

  test('adds pages from another pdf with its fields', async () => {
    const a = await makePdf({ pages: 2, fields: [{ name: 'alfa', page: 0, value: 'A' }] });
    const b = await makePdf({ pages: 3, fields: [{ name: 'beta', page: 2, value: 'B' }] });
    const out = await buildPdf([pg('a', 0), pg('a', 1), pg('b', 0), pg('b', 1), pg('b', 2)], { a: { bytes: a }, b: { bytes: b } });
    expect((await PDFDocument.load(out)).getPageCount()).toBe(5);
    expect(await readFields(out)).toEqual([
      { name: 'alfa', type: 'PDFTextField', value: 'A' },
      { name: 'beta', type: 'PDFTextField', value: 'B' },
    ]);
  });

  test('renames a clashing field', async () => {
    const a = await makePdf({ pages: 1, fields: [{ name: 'dato', page: 0, value: 'uno' }] });
    const b = await makePdf({ pages: 1, fields: [{ name: 'dato', page: 0, value: 'dos' }] });
    const out = await buildPdf([pg('a', 0), pg('b', 0)], { a: { bytes: a }, b: { bytes: b } });
    const fields = await readFields(out);
    expect(fields).toHaveLength(2);
    expect(new Set(fields.map(f => f.name)).size).toBe(2);
    expect(fields.map(f => f.value).sort()).toEqual(['dos', 'uno']);
    expect(fields.map(f => f.name)).toContain('dato');
    expect(fields.find(f => f.value === 'dos').name).toMatch(/^dato.+/);
  });

  test('builds from an encrypted source with its password', async () => {
    const bytes = await makePdf({ pages: 2, password: 'clave' });
    const out = await buildPdf([pg('a', 1), pg('a', 0)], { a: { bytes, password: 'clave' } });
    expect(out.length).toBeGreaterThan(0);
  });

  test('download of an encrypted original has no Encrypt', async () => {
    const bytes = new Uint8Array(readFileSync(resolve(process.cwd(), 'src/pdf/__fixtures__/con-contrasena.pdf')));
    const password = 'abrir123';
    const before = await PDFDocument.load(bytes, { password });
    const names = before.getForm().getFields().map(f => f.getName()).sort();
    const out = await buildPdf([pg('a', 1, 90), pg('a', 0)], { a: { bytes, password } });
    expect(new TextDecoder('latin1').decode(out)).not.toContain('/Encrypt');
    const doc = await PDFDocument.load(out); // no password, no ignoreEncryption
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getForm().getFields().map(f => f.getName()).sort()).toEqual(names);
    expect((await pageSizes(out)).map(s => s.rot)).toEqual([90, 0]);
  });

  test('does not change the source bytes', async () => {
    const bytes = await makePdf({ pages: 2 });
    const copy = bytes.slice();
    await buildPdf([pg('a', 1, 90)], { a: { bytes } });
    expect(bytes).toEqual(copy);
  });
});
