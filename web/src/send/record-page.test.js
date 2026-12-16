import '../test-support/test-env.js';
import { describe, expect, test, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { makePdf } from '../test-support/fixtures.js';
import { addRecordPage, deviceOf, recordPagePdf } from './record-page.js';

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

  test('shows the history with time, ip and browser, and the whole user agent', async () => {
    const ua = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const events = [
      { type: 'sent', at: '2026-12-15T09:00:00Z', ip: '', userAgent: '' },
      { type: 'opened', at: '2026-12-15T10:00:00Z', ip: '5.6.7.8', userAgent: ua },
      { type: 'consent', at: '2026-12-15T10:30:00Z', ip: '5.6.7.8', userAgent: ua },
      { type: 'signed', at: '2026-12-15T10:30:00Z', ip: '5.6.7.8', userAgent: ua },
    ];
    const es = await lastPageText(await recordPagePdf({ ...record, events }));
    expect(es).toContain('Registro de firma');
    expect(es).toContain('Historial');
    expect(es).toContain('9:00:00 UTC · Enviado');
    expect(es).toContain('10:00:00 UTC · Abierto');
    expect(es).toContain('Aceptó firmar de forma electrónica');
    expect(es).toContain('10:30:00 UTC · Firmado');
    expect(es).toContain('IP 5.6.7.8 · Safari · iPhone');
    expect(es).toContain('Version/18.0 Mobile/15E148 Safari/604.1');
    const en = await lastPageText(await recordPagePdf({ ...record, events }, { lang: 'en' }));
    expect(en).toContain('Signature record');
    expect(en).toContain('History');
    expect(en).toContain('Opened');
    expect(en).toContain('Agreed to sign electronically');
  });

  test('without events there is no history', async () => {
    const es = await lastPageText(await recordPagePdf(record));
    expect(es).not.toContain('Historial');
  });

  test('a long history goes on to another page', async () => {
    const ua = 'Mozilla/5.0 '.repeat(20);
    const events = Array.from({ length: 30 }, (_, i) => ({ type: 'opened', at: '2026-12-15T10:00:00Z', ip: `10.0.0.${i}`, userAgent: ua }));
    const doc = await PDFDocument.load(await recordPagePdf({ ...record, events }));
    expect(doc.getPageCount()).toBeGreaterThan(1);
  });
});

describe('deviceOf', () => {
  test.each([
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 'Safari · iPhone'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1', 'Chrome · iPhone'],
    ['Mozilla/5.0 (Linux; Android 14; SM-S911B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36', 'Samsung Internet · Android'],
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0', 'Edge · Windows'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:133.0) Gecko/20100101 Firefox/133.0', 'Firefox · Mac'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Chrome · Mac'],
    ['curl/8.0', ''],
    ['', ''],
    [undefined, ''],
  ])('%s is «%s»', (ua, text) => {
    expect(deviceOf(ua)).toBe(text);
  });
});

describe('record page with a code to sign', () => {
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
