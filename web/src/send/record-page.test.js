import { describe, expect, test } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { makePdf } from '../test-support/fixtures.js';
import { addRecordPage } from './record-page.js';

const record = { signerName: 'Laura Martín', signedAt: '2026-12-15T10:30:00Z', documentSha256: 'a'.repeat(64), signedSha256: 'b'.repeat(64) };

describe('record page', () => {
  test('adds one page at the end and keeps the others', async () => {
    const bytes = await makePdf({ pages: 3 });
    const out = await PDFDocument.load(await addRecordPage(bytes, record));
    expect(out.getPageCount()).toBe(4);
    expect(out.getPage(0).getSize().width).toBe(300);
    expect(out.getPage(3).getSize().width).toBeCloseTo(595.28, 1);
  });

  test('works in English and with characters the font cannot write', async () => {
    const bytes = await makePdf({ pages: 1 });
    const out = await PDFDocument.load(await addRecordPage(bytes, { ...record, signerName: 'Łukasz 李' }, { lang: 'en' }));
    expect(out.getPageCount()).toBe(2);
  });
});
