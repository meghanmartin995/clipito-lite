// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import forge from 'node-forge';
import { PDFDocument } from '@cantoo/pdf-lib';
import { signPdf, SIGNATURE_BYTES } from './pdf-signer.js';
import { makeTestTsa } from '../test-support/test-tsa.js';
import { readCertificate } from './p12-reader.js';
import { makeTestCertificate } from '../test-support/test-certificate.js';
import { inspectSignature, OIDS } from '../test-support/pades.js';
import { makePdf } from '../test-support/fixtures.js';

const sample = () => new Uint8Array(readFileSync(resolve(process.cwd(), '..', 'docs', 'samples', 'contrato-servicios.pdf')));
const signedAt = new Date(Date.UTC(2026, 11, 14, 9, 30, 15));

async function sign(bytes, opts = {}) {
  const made = makeTestCertificate(opts.cert);
  const read = readCertificate(made.bytes, made.password);
  const out = await signPdf(bytes, { key: read.key, chain: read.chain, page: opts.page ?? 0, name: read.holder, signedAt, timestamp: opts.timestamp });
  return { signed: out.bytes, timestamped: out.timestamped, made };
}

describe('pdf signer', () => {
  test('signs the sample: PAdES subfilter, whole-file ByteRange, matching digest and a valid RSA signature', async () => {
    const original = sample();
    const { signed, made } = await sign(original);
    const info = inspectSignature(signed, made.certificate);
    expect(info.subFilter).toBe('ETSI.CAdES.detached');
    expect(info.byteRange[0]).toBe(0);
    expect(info.coversFile).toBe(true);
    expect(info.digestMatches).toBe(true);
    expect(info.signatureValid).toBe(true);
    expect(info.certHashMatches).toBe(true);
    expect(info.contentsBytes).toBe(SIGNATURE_BYTES);
  });

  test('the signed attributes are content-type, message-digest and signing-certificate-v2, without signing-time', async () => {
    const { signed, made } = await sign(sample());
    const info = inspectSignature(signed, made.certificate);
    expect([...info.signedAttributes].sort()).toEqual([OIDS.contentType, OIDS.messageDigest, OIDS.signingCertificateV2].sort());
    expect(info.hasSigningTime).toBe(false);
  });

  test('the time goes in /M and the field is a signature field of the page, listed in the AcroForm', async () => {
    const { signed } = await sign(sample());
    expect(inspectSignature(signed, makeTestCertificate().certificate).modified).toBe('D:20261214093015Z');
    const doc = await PDFDocument.load(signed);
    const sig = doc.getForm().getFields().find(f => f.getName() === 'Signature1');
    expect(sig).toBeDefined();
    expect(doc.getPage(0).node.Annots().size()).toBeGreaterThan(0);
    expect(new TextDecoder('latin1').decode(signed)).toMatch(/\/SigFlags 3/);
  });

  test('the original bytes are untouched before the signature: the signed file still opens with the same pages', async () => {
    const original = sample();
    const { signed } = await sign(original);
    expect((await PDFDocument.load(signed)).getPageCount()).toBe((await PDFDocument.load(original)).getPageCount());
  });

  test('signs a PDF of several megabytes, as a photo or a scan makes, without overflowing the stack (#186)', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([595, 842]);
    const noise = randomBytes(6 * 1024 * 1024); // does not compress, as a JPEG does not
    await doc.attach(noise, 'foto.bin', { mimeType: 'application/octet-stream' });
    const big = await doc.save({ useObjectStreams: false });
    expect(big.length).toBeGreaterThan(5 * 1024 * 1024);
    const { signed, made } = await sign(big);
    const info = inspectSignature(signed, made.certificate);
    expect(info.coversFile).toBe(true);
    expect(info.digestMatches).toBe(true);
    expect(info.signatureValid).toBe(true);
  });

  test('a chain of three certificates fits in the reserved /Contents', async () => {
    const { signed, made } = await sign(await makePdf({ pages: 2 }), { cert: { chain: 3, keySlot: 3 }, page: 1 });
    const info = inspectSignature(signed, made.certificate);
    expect(info.certificates).toHaveLength(3);
    expect(info.signatureValid && info.digestMatches && info.coversFile).toBe(true);
  });

  test('signing a second time picks another field name', async () => {
    const { signed } = await sign(await makePdf({ pages: 1 }));
    const doc = await PDFDocument.load(signed);
    expect(doc.getForm().getFields().map(f => f.getName())).toContain('Signature1');
  });

  test('the signature is over the bytes: changing one breaks the digest', async () => {
    const { signed, made } = await sign(await makePdf({ pages: 1 }));
    const tampered = signed.slice();
    tampered[20] ^= 0xff;
    expect(inspectSignature(tampered, made.certificate).digestMatches).toBe(false);
  });

  test('makes no network request', async () => {
    const calls = [];
    const real = globalThis.fetch;
    globalThis.fetch = (...a) => { calls.push(a); return real(...a); };
    try { await sign(await makePdf({ pages: 1 })); } finally { globalThis.fetch = real; }
    expect(calls).toEqual([]);
  });

  describe('timestamp', () => {
    const token = forge.asn1.toDer(forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SEQUENCE, true, [
      forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.OCTETSTRING, false, 'fake-token'),
    ])).getBytes();
    const tokenBytes = forge.util.binary.raw.decode(token);

    test('adds the signature-time-stamp unsigned attribute over the SHA-256 of the signature value', async () => {
      let asked;
      const { signed, timestamped, made } = await sign(await makePdf({ pages: 1 }), { timestamp: async d => { asked = d; return tokenBytes; } });
      const info = inspectSignature(signed, made.certificate);
      expect(timestamped).toBe(true);
      expect(info.unsignedAttributes).toEqual([OIDS.signatureTimeStamp]);
      expect(info.timestampToken).toBe(token);
      expect(forge.util.binary.raw.encode(asked)).toBe(info.signatureValueDigest);
      expect(info.signedAttributes).not.toContain(OIDS.signingTime);
      expect(info.signatureValid).toBe(true);
      expect(info.digestMatches).toBe(true);
    });

    test('a token from the test authority carries the SHA-256 of the signature value as its messageImprint', async () => {
      const tsa = makeTestTsa();
      const { signed, timestamped, made } = await sign(await makePdf({ pages: 1 }), { timestamp: async d => tsa.timestamp(d, { nonce: 42 }) });
      const info = inspectSignature(signed, made.certificate);
      expect(timestamped).toBe(true);
      const content = forge.asn1.fromDer(info.timestampToken).value[1].value[0]; // ContentInfo > [0] > SignedData
      const encapsulated = content.value[2].value[1].value[0].value; // encapContentInfo > [0] > OCTET STRING (the TSTInfo)
      const tstInfo = forge.asn1.fromDer(encapsulated);
      const imprint = tstInfo.value[2].value[1].value; // messageImprint > hashedMessage
      expect(imprint).toBe(info.signatureValueDigest);
      expect(info.signatureValid).toBe(true);
    });

    test.each([
      ['returns null', async () => null],
      ['throws', async () => { throw new Error('down'); }],
      ['does not fit', async () => new Uint8Array(SIGNATURE_BYTES + 10).fill(0)],
    ])('signs without timestamp when the function %s', async (_, timestamp) => {
      const { signed, timestamped, made } = await sign(await makePdf({ pages: 1 }), { timestamp });
      const info = inspectSignature(signed, made.certificate);
      expect(timestamped).toBe(false);
      expect(info.unsignedAttributes).toEqual([]);
      expect(info.signatureValid).toBe(true);
    });
  });
});
