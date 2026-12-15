/* Writes the fixtures that pyHanko checks (api/timestamp/tests/fixtures/): a PDF signed by certificate/pdf-signer.js
   with a test certificate and a TimeStampToken from test-support/test-tsa.js, and the test roots in PEM.
   Private keys stay in this script. Run from web/: node scripts/timestamp-fixture.mjs */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import forge from 'node-forge';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { registerHooks } from 'node:module';

/* buffer-global.js imports 'buffer/' (the npm package, for browsers); Node resolves the directory import to nothing,
   so it is mapped to the built-in Buffer, which does the same here. */
registerHooks({
  resolve(specifier, context, next) {
    return specifier === 'buffer/' ? next('node:buffer', context) : next(specifier, context);
  },
});
const { signPdf } = await import('../src/certificate/pdf-signer.js');
const { readCertificate } = await import('../src/certificate/p12-reader.js');
const { makeTestCertificate } = await import('../src/test-support/test-certificate.js');
const { makeTestTsa } = await import('../src/test-support/test-tsa.js');

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../../api/timestamp/tests/fixtures');
mkdirSync(out, { recursive: true });

const doc = await PDFDocument.create();
const font = await doc.embedFont(StandardFonts.Helvetica);
doc.addPage([300, 400]).drawText('Documento de prueba', { x: 20, y: 340, size: 18, font });

const made = makeTestCertificate({ chain: 3, validityDays: 3650 });
const read = readCertificate(made.bytes, made.password);
const tsa = makeTestTsa();
const signedAt = new Date();
const result = await signPdf(await doc.save({ useObjectStreams: false }), {
  key: read.key,
  chain: read.chain,
  page: 0,
  name: read.holder,
  signedAt,
  timestamp: async digest => tsa.timestamp(digest, { genTime: new Date() }),
});
if (!result.timestamped) throw new Error('the fixture has no timestamp');

const pem = certs => certs.map(c => forge.pki.certificateToPem(c)).join('');
writeFileSync(resolve(out, 'signed-timestamped.pdf'), result.bytes);
writeFileSync(resolve(out, 'signer-root.pem'), pem([made.chain[2]]));
writeFileSync(resolve(out, 'tsa-root.pem'), tsa.rootPem);
console.log(`written ${out}`);
