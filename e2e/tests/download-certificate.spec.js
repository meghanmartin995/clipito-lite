import { copyFileSync, readFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import { test, expect, actions } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { askBox, openApp, openPdf, sideQuestion } from '../fixtures/app.js';
// Test helpers of the web app: a self-signed .p12, a test time-stamping authority and the signature check. Nothing here is a real certificate.
import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';
import { makeTestTsa } from '../../web/src/test-support/test-tsa.js';
import { inspectSignature } from '../../web/src/test-support/pades.js';
import * as pdfjs from '../../web/node_modules/pdfjs-dist/legacy/build/pdf.mjs';

/* Más opciones: the rarer settings of Descargar, closed until asked for. */
const openMore = async d => { const more = d.locator('.dl-more'); if (!(await more.evaluate(e => e.open))) await more.locator('summary').click(); };

/* Firma digital from the Descargar window, with the certificate saved in this browser, in Chromium and WebKit (Safari). */
test.beforeEach(({}, testInfo) => {
  test.skip(!['chromium', 'webkit'].includes(testInfo.project.name), 'The download options are tried in Chromium and WebKit');
});

const made = makeTestCertificate({ cn: 'PRUEBA ADA - 00000000T' });
const tsa = makeTestTsa();
const P12 = { name: 'prueba.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from(made.bytes) };

/* delay: how long the time-stamping authority takes, as a real one over the network can. */
async function serveTimestamps(page, { delay = 0 } = {}) {
  await page.route(url => url.pathname === '/api/timestamp', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 });
    if (delay) await new Promise(r => setTimeout(r, delay));
    const { hash } = route.request().postDataJSON();
    const token = Buffer.from(tsa.timestamp(Uint8Array.from(Buffer.from(hash, 'hex')))).toString('base64');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token }) });
  });
}

async function answerSide(page) {
  const question = sideQuestion(page);
  await expect(question).toContainText('¿Firmas como cliente o como profesional?');
  await question.getByRole('button', { name: 'profesional', exact: true }).click();
}

/* Signs the contract once through the full window, which keeps the certificate in this browser. */
async function saveCertificate(page, api) {
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'certificate' } }));
  await askBox(page).fill('Fírmalo con mi certificado');
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  await answerSide(page);
  const dialog = page.getByRole('dialog');
  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

test('Firma digital in Descargar asks for the password at the signature site and downloads the signed PDF with its page numbers', async ({ page, api }) => {
  test.setTimeout(60_000);
  await serveTimestamps(page);
  await openApp(page);
  await openPdf(page, CONTRACT);
  await saveCertificate(page, api);
  const copy = test.info().outputPath('contrato-exportar.pdf');
  copyFileSync(CONTRACT, copy);
  await openPdf(page, copy);
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0);

  await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  const firma = dialog.getByRole('checkbox', { name: /^Firma digital · PRUEBA ADA/ });
  await expect(firma).toBeVisible();
  await openMore(dialog);
  await dialog.getByLabel('Números de página').selectOption('es');
  await firma.check();
  await expect(dialog.getByRole('textbox', { name: /^Contraseña/ })).toBeDisabled(); // the eye beside it is «Mostrar contraseña»
  await openMore(dialog);
  await expect(dialog.getByRole('switch', { name: 'Bloqueado' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Descargar', exact: true }).click();
  await expect(dialog).toBeHidden();

  await answerSide(page);
  const field = page.locator('#pages .certquick');
  await expect(field).toBeVisible();
  const download = page.waitForEvent('download');
  await field.getByLabel('Contraseña del certificado').fill(made.password);
  await field.getByLabel('Contraseña del certificado').press('Enter');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^contrato-exportar[ _]\(firmado\)\.pdf$/);
  const bytes = new Uint8Array(readFileSync(await file.path()));
  const info = inspectSignature(bytes, made.certificate);
  expect(info.coversFile).toBe(true);
  expect(info.digestMatches).toBe(true);
  expect(info.signatureValid).toBe(true);
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
  // the page numbers are in the signed content
  const doc = await pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true, isEvalSupported: false }).promise;
  for (let n = 1; n <= 3; n++) {
    const { items } = await (await doc.getPage(n)).getTextContent();
    expect(items.map(i => i.str).join(' ')).toContain(`Página ${n} de 3`);
  }
  await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
  await expect(page.locator('.toast').filter({ hasText: /^Descargado · contrato-exportar \(firmado\)\.pdf/ })).toBeVisible();
});

/* The live bug: the field at the signature site goes away while the signature is under way (the page draws the stamp), and with a
   time-stamping authority that takes a moment the download used to give up before the signed PDF existed. Firma digital starts unticked
   on a document without her firma digital. */
test('with a slow timestamp the signed PDF still downloads, and Firma digital starts unticked on an unsigned document', async ({ page, api }) => {
  test.setTimeout(60_000);
  await serveTimestamps(page, { delay: 2500 });
  await openApp(page);
  await openPdf(page, CONTRACT);
  await saveCertificate(page, api);
  const copy = test.info().outputPath('contrato-lento.pdf');
  copyFileSync(CONTRACT, copy);
  await openPdf(page, copy);
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0);

  await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  const firma = dialog.getByRole('checkbox', { name: /^Firma digital · PRUEBA ADA/ });
  await expect(firma).not.toBeChecked();
  await firma.check();
  await dialog.getByRole('button', { name: 'Descargar', exact: true }).click();
  await answerSide(page);
  const field = page.locator('#pages .certquick');
  const download = page.waitForEvent('download', { timeout: 20_000 });
  await field.getByLabel('Contraseña del certificado').fill(made.password);
  await field.getByLabel('Contraseña del certificado').press('Enter');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^contrato-lento[ _]\(firmado\)\.pdf$/);
  const info = inspectSignature(new Uint8Array(readFileSync(await file.path())), made.certificate);
  expect(info.coversFile).toBe(true);
  expect(info.signatureValid).toBe(true);
  await expect(page.locator('.toast').filter({ hasText: /^Descargado · contrato-lento \(firmado\)\.pdf/ })).toBeVisible();
});

/* Firma digital starts ticked on a document that carries her firma digital, and the download is that signed PDF, not a second signature. */
test('a document already signed with the certificate downloads its signed PDF without asking the password again', async ({ page, api }) => {
  test.setTimeout(60_000);
  await serveTimestamps(page);
  await openApp(page);
  await openPdf(page, CONTRACT);
  await saveCertificate(page, api);
  await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox', { name: /^Firma digital · PRUEBA ADA/ })).toBeChecked();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Descargar', exact: true }).click();
  const file = await download;
  await expect(page.locator('#pages .certquick')).toHaveCount(0);
  const info = inspectSignature(new Uint8Array(readFileSync(await file.path())), made.certificate);
  expect(info.signatureValid).toBe(true);
});
