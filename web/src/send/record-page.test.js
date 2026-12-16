import '../test-support/test-env.js';
import { describe, expect, test, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { makePdf } from '../test-support/fixtures.js';
import { addRecordPage, recordPagePdf } from './record-page.js';

vi.mock('../pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});

/* The text of the last page of a PDF, with the spaces collapsed. */
async function lastPageText(bytes) {
  const { loadPdf } = await import('../pdf/reader.js');
  const { pdf } = await loadPdf(bytes.slice());
  const page = await pdf.getPage(pdf.numPages);
  return (await page.getTextContent()).items.map(i => i.str).join(' ').replace(/\s+/g, ' ');
}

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

  test('shows the rfc 3161 timestamp', async () => {
    const bytes = await makePdf({ pages: 1 });
    const stamped = { ...record, timestamp: { time: '2026-12-15T10:30:01Z', authority: 'tsa.example.test' } };
    const es = await lastPageText(await addRecordPage(bytes, stamped));
    expect(es).toContain('Sello de tiempo RFC 3161 (no cualificado)');
    expect(es).toContain('15 de diciembre de 2026');
    expect(es).toContain('10:30:01 UTC, tsa.example.test');
    expect(es).not.toContain('Sin sello');
    const en = await lastPageText(await addRecordPage(bytes, stamped, { lang: 'en' }));
    expect(en).toContain('RFC 3161 time stamp (non-qualified)');
    expect(en).toContain('15 December 2026');
    expect(en).toContain('10:30:01 UTC, tsa.example.test');
    expect(en).not.toContain('No stamp');
  });

  test('says there is no timestamp', async () => {
    const bytes = await makePdf({ pages: 1 });
    for (const timestamp of [null, undefined]) {
      const es = await lastPageText(await addRecordPage(bytes, { ...record, timestamp }));
      expect(es).toContain('Sello de tiempo RFC 3161 (no cualificado)');
      expect(es).toContain('Sin sello: la autoridad de tiempo no respondió.');
      const en = await lastPageText(await addRecordPage(bytes, { ...record, timestamp }, { lang: 'en' }));
      expect(en).toContain('RFC 3161 time stamp (non-qualified)');
      expect(en).toContain('No stamp: the time authority did not respond.');
    }
  });

  test('the record alone is one A4 page, the same as the last page of the signed copy', async () => {
    const alone = await recordPagePdf(record);
    const doc = await PDFDocument.load(alone);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getPage(0).getSize().width).toBeCloseTo(595.28, 1);
    expect(doc.getTitle()).toBe('Registro de firma');
    const signed = await addRecordPage(await makePdf({ pages: 2 }), record);
    expect(await lastPageText(alone)).toBe(await lastPageText(signed));
    expect(await lastPageText(alone)).toContain('Firmado por Laura Martín');
    expect((await PDFDocument.load(await recordPagePdf(record, { lang: 'en' }))).getTitle()).toBe('Signature record');
  });

  test('with a code to sign, the record says when it was sent and verified, how, and to which masked destination', async () => {
    const code = [
      { type: 'code_sent', at: '2026-12-15T10:20:00+00:00', channel: 'sms', to: '···678' },
      { type: 'code_verified', at: '2026-12-15T10:21:05+00:00', channel: 'sms', to: '···678' },
    ];
    const bytes = await makePdf({ pages: 1 });
    const es = await lastPageText(await addRecordPage(bytes, { ...record, code }));
    expect(es).toMatch(/Código enviado 15 de diciembre de 2026.{1,8}10:20:00 UTC · SMS a ···678/);
    expect(es).toMatch(/Código verificado 15 de diciembre de 2026.{1,8}10:21:05 UTC · SMS a ···678/);
    const en = await lastPageText(await addRecordPage(bytes, { ...record, code: [{ ...code[0], channel: 'email', to: 'l···@example.com' }] }, { lang: 'en' }));
    expect(en).toContain('Code sent');
    expect(en).toContain('Email to l···@example.com');
    expect(await lastPageText(await addRecordPage(bytes, record))).not.toContain('Código');
  });
});
