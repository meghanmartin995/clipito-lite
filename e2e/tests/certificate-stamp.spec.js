import { copyFileSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { test, expect, actions } from '../fixtures/fake-api.js';
import { ALL_SAMPLES, DEMO, corpus } from '../fixtures/samples.js';
import { askBox, downloadPdf, openApp, thumbnails } from '../fixtures/app.js';
// Test helpers of the web app: a self-signed .p12, the signature check and where the stamp landed. Nothing here is a real certificate.
import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';
import { makeTestTsa } from '../../web/src/test-support/test-tsa.js';
import { inspectSignature } from '../../web/src/test-support/pades.js';
import { checkStamp, findText } from '../../web/src/test-support/stamp-check.js';

const made = makeTestCertificate({ cn: 'PRUEBA ADA - 00000000T' });
const P12 = { name: 'prueba.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from(made.bytes) };
const tsa = makeTestTsa();
const DEMO_FOLDER = dirname(DEMO[0]);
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
    await dialog.getByRole('textbox', { name: /^Contraseña/ }).fill(password);
    await dialog.getByRole('button', { name: 'Abrir' }).click();
  }
  await expect(thumbnails(page).first()).toBeVisible({ timeout: 15_000 });
  return password;
}

/* «Fírmalo con mi certificado» through the full window; a document of two parties asks the side first. */
async function signWithCertificate(page, api, { remember = false } = {}) {
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'certificate' } }));
  await askBox(page).fill('Fírmalo con mi certificado');
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  const dialog = page.getByRole('dialog');
  const side = page.locator('.convo-ask', { hasText: '¿Firmas como' });
  await expect(dialog.or(side)).toBeVisible();
  if (await side.isVisible()) await side.getByRole('button').first().click();
  await expect(dialog.getByText('Elige tu certificado')).toBeVisible();
  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  const touch = dialog.getByRole('checkbox', { name: 'Recordar con Touch ID' });
  if (remember) await touch.check();
  else if (await touch.count()) await touch.uncheck();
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
    expect(stamp.covered.filter(t => !/^[_.\s]+$/.test(t))).toEqual([]); // an empty signature line may be covered: the stamp sits on it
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
  expect(stamp.covered.filter(t => !/^[_.\s]+$/.test(t))).toEqual([]); // an empty signature line may be covered: the stamp sits on it
  expect(stamp.size).toBeGreaterThanOrEqual(6 - 0.01);
  expect(Math.abs(stamp.rect.y0 / stamp.pageSize.h - at.y)).toBeLessThan(0.2); // near the click, not anywhere
});

/* #186: a photo or a scan is a PDF of several megabytes once opened; signing it with the certificate failed with «Algo ha fallado».
   The stamp goes off the text the app read with OCR, so the drawn page under it has no ink. */
const PHOTO = join(DEMO_FOLDER, '07-foto-solicitud-biblioteca.jpg');
const SCAN = corpus('escaneado.pdf');

/* Touch ID: a virtual platform authenticator of the Chrome DevTools Protocol with PRF. */
async function addAuthenticator(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable', { enableUI: false });
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
  });
}

/* The share of dark pixels of the drawn page under the stamp: the page has no text layer, so the ink of the image is the text OCR read. */
const inkUnderStamp = page => page.locator('#pages .sheet', { has: page.locator('.pl-cert') }).evaluate(sheet => {
  const canvas = sheet.querySelector('canvas');
  const c = canvas.getBoundingClientRect();
  const s = sheet.querySelector('.pl-cert').getBoundingClientRect();
  const [kx, ky] = [canvas.width / c.width, canvas.height / c.height];
  const x = Math.max(0, Math.round((s.left - c.left) * kx));
  const y = Math.max(0, Math.round((s.top - c.top) * ky));
  const w = Math.min(canvas.width - x, Math.round(s.width * kx));
  const h = Math.min(canvas.height - y, Math.round(s.height * ky));
  const { data } = canvas.getContext('2d').getImageData(x, y, w, h);
  let dark = 0;
  for (let i = 0; i < data.length; i += 4) if (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] < 110) dark++;
  return dark / (w * h);
});

/* The download validates, and the stamp lies on the page, legible, over no text of the photo or the scan. */
async function expectValidOffText(page, unsigned) {
  expect(await inkUnderStamp(page)).toBeLessThan(0.002);
  const { bytes } = await downloadPdf(page);
  const info = inspectSignature(new Uint8Array(bytes), made.certificate);
  expect(info.coversFile).toBe(true);
  expect(info.digestMatches).toBe(true);
  expect(info.signatureValid).toBe(true);
  const stamp = await checkStamp(unsigned, bytes); // the unsigned download: what the signature adds is the stamp
  expect(stamp.size).toBeGreaterThanOrEqual(6 - 0.01);
  expect(stamp.rect.x0).toBeGreaterThanOrEqual(0);
  expect(stamp.rect.y0).toBeGreaterThanOrEqual(0);
  expect(stamp.rect.x1).toBeLessThanOrEqual(stamp.pageSize.w);
  expect(stamp.rect.y1).toBeLessThanOrEqual(stamp.pageSize.h);
}

for (const path of [PHOTO, SCAN]) {
  const name = basename(path);

  test(`${name}: certificate signature with the password, Touch ID unticked, validates with the stamp off the OCR text`, async ({ page, api }) => {
    await serveTimestamps(page);
    await openApp(page);
    await open(page, path);
    const { bytes: unsigned } = await downloadPdf(page);
    await signWithCertificate(page, api);
    await expectValidOffText(page, unsigned);
  });

  test(`${name}: certificate signature with Recordar con Touch ID ticked, then a copy signed with Touch ID, both validate`, async ({ page, api }) => {
    await serveTimestamps(page);
    await addAuthenticator(page);
    await openApp(page);
    await open(page, path);
    const { bytes: unsigned } = await downloadPdf(page);
    await signWithCertificate(page, api, { remember: true });
    await expectValidOffText(page, unsigned);

    const copy = test.info().outputPath(`copia${extname(path)}`);
    copyFileSync(path, copy);
    await open(page, copy);
    await expect(page.locator('#pages .pl-cert')).toHaveCount(0);
    api.replyAsk(actions({ name: 'ask_user', input: { window: 'certificate' } }));
    await askBox(page).fill('Fírmalo con mi certificado');
    await page.getByRole('button', { name: 'Enviar petición' }).click();
    const side = page.locator('.convo-ask', { hasText: '¿Firmas como' });
    const field = page.locator('#pages .certquick');
    await expect(field.or(side)).toBeVisible();
    if (await side.isVisible()) await side.getByRole('button').first().click();
    await field.getByRole('button', { name: 'Firmar con Touch ID' }).click();
    await expect(field).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
    await expectValidOffText(page, unsigned);
  });
}

test('07-foto-solicitud-biblioteca.jpg: + → Firma digital on the photo signs where clicked and validates', async ({ page }) => {
  await serveTimestamps(page);
  await openApp(page);
  await open(page, PHOTO);
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.getByRole('menuitem', { name: 'Firma digital' }).click();
  const sheet = page.locator('#pages .sheet').first();
  const box = await sheet.boundingBox();
  await sheet.click({ position: { x: box.width * 0.5, y: box.height * 0.85 } });
  const dialog = page.getByRole('dialog');
  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
  const { bytes } = await downloadPdf(page);
  expect(inspectSignature(new Uint8Array(bytes), made.certificate).signatureValid).toBe(true);
});
