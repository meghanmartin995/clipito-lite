import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { test, expect, actions } from '../fixtures/fake-api.js';
import { ALL_SAMPLES, DEMO } from '../fixtures/samples.js';
import { askBox, downloadPdf, openApp, thumbnails } from '../fixtures/app.js';
// Test helpers of the web app: a self-signed .p12, the signature check and where the stamp landed. Nothing here is a real certificate.
import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';
import { makeTestTsa } from '../../web/src/test-support/test-tsa.js';
import { inspectSignature } from '../../web/src/test-support/pades.js';
import { checkStamp, findText } from '../../web/src/test-support/stamp-check.js';

const made = makeTestCertificate({ cn: 'PRUEBA ADA - 00000000T' });
const P12 = { name: 'prueba.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from(made.bytes) };
const tsa = makeTestTsa();
const PASSWORDS = { '08-acta-tortilla-con-contrasena.pdf': 'tortilla2026' }; // our own fake file and its test password

// pdf.js and the .p12 run the same in every browser: one is enough for every sample
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'Chromium only');
test.describe.configure({ timeout: 60_000 });

/* /api/timestamp answers with a token of the test authority, as the API does with DigiCert's. */
async function serveTimestamps(page) {
  await page.route(url => url.pathname === '/api/timestamp', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 });
    const { hash } = route.request().postDataJSON();
    const token = Buffer.from(tsa.timestamp(Uint8Array.from(Buffer.from(hash, 'hex')))).toString('base64');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token }) });
  });
}

/* The stamp and the text around it, without the notices and the ask bar over the page, in the test's output (stamp.png). */
async function shoot(page) {
  const hide = await page.addStyleTag({ content: '.toast{display:none!important}' });
  const bar = await askBox(page).evaluateHandle(el => {
    let up = el;
    while (up.parentElement && !up.parentElement.querySelector('#pages')) up = up.parentElement; // the bar, not the page under it
    up.style.visibility = 'hidden';
    return up;
  });
  const stamp = page.locator('#pages .pl-cert');
  await stamp.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const sheet = await page.locator('#pages .sheet', { has: page.locator('.pl-cert') }).boundingBox();
  const at = await stamp.boundingBox();
  const top = Math.max(sheet.y, at.y - 160);
  await page.screenshot({ path: test.info().outputPath('stamp.png'), clip: { x: sheet.x, y: top, width: sheet.width, height: Math.min(at.y + at.height + 160, sheet.y + sheet.height) - top } });
  await bar.evaluate(el => { el.style.visibility = ''; });
  await hide.evaluate(el => el.remove());
}

/* Opens the file and, when it has a password, gives it. */
async function open(page, path) {
  const password = PASSWORDS[basename(path)];
  await page.locator('#fileIn').setInputFiles(path);
  if (password) {
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Contraseña').fill(password);
    await dialog.getByRole('button', { name: 'Abrir' }).click();
  }
  await expect(thumbnails(page).first()).toBeVisible({ timeout: 15_000 });
  return password;
}

/* «Fírmalo con mi certificado» through the full window; a document of two parties asks the side first. */
async function signWithCertificate(page, api) {
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'certificate' } }));
  await askBox(page).fill('Fírmalo con mi certificado');
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  const dialog = page.getByRole('dialog');
  const side = page.locator('.toast', { hasText: '¿Firmas como' });
  await expect(dialog.or(side)).toBeVisible();
  if (await side.isVisible()) await side.getByRole('button').first().click();
  await expect(dialog.getByText('Elige tu certificado')).toBeVisible();
  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
}

for (const path of [...DEMO, ...ALL_SAMPLES]) {
  test(`${basename(path)}: the certificate stamp covers no character of the document and the signature is valid`, async ({ page, api }) => {
    await serveTimestamps(page);
    await openApp(page);
    const password = await open(page, path);
    await signWithCertificate(page, api);
    await shoot(page);

    const { bytes } = await downloadPdf(page);
    const info = inspectSignature(new Uint8Array(bytes), made.certificate);
    expect(info.coversFile).toBe(true);
    expect(info.digestMatches).toBe(true);
    expect(info.signatureValid).toBe(true);

    const stamp = await checkStamp(readFileSync(path), bytes, { password });
    expect(stamp.covered).toEqual([]);
    expect(stamp.size).toBeGreaterThanOrEqual(6 - 0.01); // Courier no smaller than 6 pt
    expect(stamp.rect.x0).toBeGreaterThanOrEqual(0);
    expect(stamp.rect.y0).toBeGreaterThanOrEqual(0);
    expect(stamp.rect.x1).toBeLessThanOrEqual(stamp.pageSize.w);
    expect(stamp.rect.y1).toBeLessThanOrEqual(stamp.pageSize.h);
  });
}

test('05-normas-comunidad.pdf: a stamp placed with a click on the text goes off the text', async ({ page, api }) => {
  const path = DEMO.find(p => basename(p) === '05-normas-comunidad.pdf');
  const at = await findText(readFileSync(path), 'que responderá con la calma'); // the line the stamp covered on the live app
  await serveTimestamps(page);
  await openApp(page);
  await open(page, path);
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.getByRole('menuitem', { name: 'Firma digital' }).click();
  const sheet = page.locator('#pages .sheet').nth(at.page);
  const box = await sheet.boundingBox();
  await sheet.click({ position: { x: box.width * at.x, y: box.height * at.y } });
  const dialog = page.getByRole('dialog');
  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await shoot(page);

  const { bytes } = await downloadPdf(page);
  expect(inspectSignature(new Uint8Array(bytes), made.certificate).signatureValid).toBe(true);
  const stamp = await checkStamp(readFileSync(path), bytes);
  expect(stamp.covered).toEqual([]);
  expect(stamp.size).toBeGreaterThanOrEqual(6 - 0.01);
  expect(Math.abs(stamp.rect.y0 / stamp.pageSize.h - at.y)).toBeLessThan(0.2); // near the click, not anywhere
});
