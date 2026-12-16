import { describe, expect, test, vi } from 'vitest';
import { PDFArray, PDFDocument, PDFName, PDFString, rgb } from '@cantoo/pdf-lib';
import '../test-support/test-env.js';
import { makePdf } from '../test-support/fixtures.js';
import { lockPdf, flattenAnnotations, randomPassword } from './lock.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

/* A form with two filled fields, a square comment with its appearance, its popup and a link on the first page. */
async function annotated() {
  const doc = await PDFDocument.load(await makePdf({ pages: 2, fields: [{ name: 'nombre', value: 'Laura Martín' }, { name: 'dni', value: '12345678Z' }] }));
  const { context } = doc;
  const page = doc.getPage(0);
  const ap = context.register(context.formXObject([], { BBox: [0, 0, 60, 40], Resources: {} }));
  const square = context.register(context.obj({ Type: 'Annot', Subtype: 'Square', Rect: [200, 300, 260, 340], F: 4, Contents: PDFString.of('Revisar'), AP: { N: ap } }));
  const popup = context.register(context.obj({ Type: 'Annot', Subtype: 'Popup', Rect: [200, 340, 300, 400], Parent: square }));
  const link = context.register(context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [10, 10, 50, 30], A: { S: 'URI', URI: PDFString.of('https://example.org') } }));
  page.node.addAnnot(square);
  page.node.addAnnot(popup);
  page.node.addAnnot(link);
  page.drawRectangle({ x: 10, y: 10, width: 5, height: 5, color: rgb(0, 0, 0) });
  return new Uint8Array(await doc.save());
}

const subtypes = page => {
  const annots = page.node.lookup(PDFName.of('Annots'));
  return annots instanceof PDFArray ? annots.asArray().map(ref => page.doc.context.lookup(ref).lookup(PDFName.of('Subtype')).decodeText()) : [];
};

describe('lockPdf', () => {
  test('flattens the form and the annotations, keeps links and sets read-only permissions', async () => {
    const before = await annotated();
    expect((await PDFDocument.load(before)).getForm().getFields()).toHaveLength(2);
    const locked = await lockPdf(before, { password: 'propietario' });

    // encrypted: opens without a password, with the owner password it is the same file
    const plain = await PDFDocument.load(locked, { password: '' });
    expect(plain.getPageCount()).toBe(2);
    expect(plain.catalog.get(PDFName.of('AcroForm'))).toBeUndefined();
    expect(plain.getForm().getFields()).toHaveLength(0);
    expect(subtypes(plain.getPage(0))).toEqual(['Link']);
    expect(subtypes(plain.getPage(1))).toEqual([]);

    // permissions: printing, copying and accessibility; no changes, comments, filling or assembling (PDF 32000-1, table 22)
    const raw = await PDFDocument.load(locked, { ignoreEncryption: true });
    expect(raw.isEncrypted).toBe(true);
    const encrypt = raw.context.lookup(raw.context.trailerInfo.Encrypt);
    const p = encrypt.lookup(PDFName.of('P')).asNumber();
    const bit = n => (p & (1 << (n - 1))) !== 0;
    expect([bit(3), bit(5), bit(10), bit(12)]).toEqual([true, true, true, true]);
    expect([bit(4), bit(6), bit(9), bit(11)]).toEqual([false, false, false, false]);

    // pdf.js opens it without asking, and the field values are now page text
    const { loadPdf, readText } = await import('./reader.js');
    const { pdf } = await loadPdf(locked, { askPassword: async () => { throw new Error('asked for a password'); } });
    const text = (await readText(pdf, 0)).map(i => i.str).join(' ');
    expect(text).toContain('Laura Martín');
    expect(text).toContain('12345678Z');
    expect((await (await pdf.getPage(1)).getAnnotations()).map(a => a.subtype)).toEqual(['Link']);
    expect(await (await pdf.getPage(2)).getAnnotations()).toEqual([]);
  }, 60000);

  test('draws a comment with an appearance into the page and drops one without', async () => {
    const doc = await PDFDocument.load(await annotated());
    const { context } = doc;
    const bare = context.register(context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [0, 0, 10, 10] }));
    doc.getPage(1).node.addAnnot(bare);
    const streamsBefore = doc.getPage(0).node.Contents().size();
    expect(flattenAnnotations(doc)).toBe(3); // the square and the two field widgets
    expect(subtypes(doc.getPage(0))).toEqual(['Link']);
    expect(subtypes(doc.getPage(1))).toEqual([]);
    expect(doc.getPage(0).node.Contents().size()).toBeGreaterThan(streamsBefore);
    const xobjects = doc.getPage(0).node.Resources().lookup(PDFName.of('XObject'));
    expect(xobjects.keys().map(k => k.decodeText()).filter(k => k.startsWith('Flat'))).toHaveLength(3);
  });

  test('each lock has its own owner password', () => {
    expect(randomPassword()).toMatch(/^[0-9a-f]{48}$/);
    expect(randomPassword()).not.toBe(randomPassword());
  });
});
