import { test, expect } from '../fixtures/fake-api.js';
import { FUNNY } from '../fixtures/samples.js';
import { downloadPdf, drawSignature, fillFirstTime, openApp, openPdf, pressMain, detailAsk } from '../fixtures/app.js';

import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';
import { makeTestTsa } from '../../web/src/test-support/test-tsa.js';
import { inspectSignature } from '../../web/src/test-support/pades.js';

/* After the details the fill asks «¿Pongo la fecha de hoy?» for the date blank; Sí puts today's date and finishes the fill. */
async function todayDate(page) {
  const ask = detailAsk(page).filter({ hasText: '¿Pongo la fecha de hoy?' });
  // answerInChat may have answered it already
  const yes = ask.getByRole('button', { name: 'Sí', exact: true });
  if (await yes.isVisible().catch(() => false)) await yes.click();
  await expect(ask).toHaveCount(0);
}

/* #201: with a send pending, signing with the certificate is never blocked. One question says the other signature will make it
   no longer valid; «Firmar igual» signs as always, «Esperar» leaves the document as it was. */
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'Chromium only');

const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));
const made = makeTestCertificate({ cn: 'PRUEBA ADA - 00000000T' });
const tsa = makeTestTsa();
const P12 = { name: 'prueba.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from(made.bytes) };
const QUESTION = 'Si Laura firma después, tu firma digital dejará de ser válida.';

/* /api/timestamp answers with a token of the test authority, as the API does with DigiCert's. */
async function serveTimestamps(page) {
  await page.route(url => url.pathname === '/api/timestamp', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 });
    const { hash } = route.request().postDataJSON();
    const token = Buffer.from(tsa.timestamp(Uint8Array.from(Buffer.from(hash, 'hex')))).toString('base64');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token }) });
  });
}

/* The storage contract signed by the sender and sent to Laura, who has not signed yet. */
async function sentToLaura(page) {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page);
  await todayDate(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page); // Tu firma opens on Dibujar (#196): Firmar waits for a drawing
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();
  await pressMain(page, 'Enviar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByLabel('Quién firma').fill('Laura');
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(dialog.getByLabel('Enlace para firmar')).toHaveValue(/\/firmar\/#\S+/);
  await dialog.getByRole('button', { name: /Cancelar|Cerrar|Listo/ }).first().click();
  await expect(page.getByRole('dialog')).toBeHidden(); // the nav button stays «Enviar» while the link waits (cdd819e)
  await expect(page.locator('#tb-send, [title^="Enviar"]').first()).toBeVisible();
}

async function plusDigitalSignature(page) {
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.getByRole('menuitem', { name: 'Firma digital' }).click();
}

const question = page => page.locator('.toast').filter({ hasText: QUESTION });

test.beforeEach(async ({ page }) => {
  await serveTimestamps(page);
  await sentToLaura(page);
});

test('with a send pending, + → Firma digital asks once, and «Firmar igual» signs with the certificate', async ({ page }) => {
  await plusDigitalSignature(page);
  await expect(question(page)).toBeVisible();
  await expect(question(page).getByRole('button')).toHaveText(['Esperar', 'Firmar igual']);
  await expect(page.getByText('cuando firme')).toHaveCount(0);
  await question(page).getByRole('button', { name: 'Firmar igual' }).click();
  await expect(question(page)).toHaveCount(0);

  const sheet = page.locator('#pages .sheet').first();
  const box = await sheet.boundingBox();
  await sheet.click({ position: { x: box.width * 0.5, y: box.height * 0.85 } });
  const dialog = page.getByRole('dialog');
  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
  await expect(question(page)).toHaveCount(0); // asked once, not again before the window

  const { bytes } = await downloadPdf(page);
  const info = inspectSignature(new Uint8Array(bytes), made.certificate);
  expect(info.coversFile).toBe(true);
  expect(info.signatureValid).toBe(true);
});

test('with a send pending, «Esperar» leaves nothing: no window, no placing, no stamp', async ({ page }) => {
  await plusDigitalSignature(page);
  await question(page).getByRole('button', { name: 'Esperar' }).click();
  await expect(question(page)).toHaveCount(0);
  await page.locator('#pages .sheet').first().click({ position: { x: 100, y: 100 } });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toBeHidden(); // the nav button stays «Enviar» while the link waits (cdd819e)
  await expect(page.locator('#tb-send, [title^="Enviar"]').first()).toBeVisible();
});
