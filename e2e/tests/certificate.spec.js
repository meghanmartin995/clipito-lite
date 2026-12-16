import { copyFileSync } from 'node:fs';
import { test, expect, actions } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { askBox, downloadPdf, openApp, openPdf } from '../fixtures/app.js';
// Test helpers of the web app: a self-signed .p12, a test time-stamping authority and the signature check. Nothing here is a real certificate.
import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';
import { makeTestTsa } from '../../web/src/test-support/test-tsa.js';
import { inspectSignature } from '../../web/src/test-support/pades.js';

const made = makeTestCertificate({ cn: 'PRUEBA ADA - 00000000T' });
const tsa = makeTestTsa();
const P12 = { name: 'prueba.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from(made.bytes) };
const REQUEST = 'Fírmalo con mi certificado';
// What /api/ask answers to it: the rules route plans the certificate window (api/ask/domain.py).
const ASK_CERTIFICATE = () => actions({ name: 'ask_user', input: { window: 'certificate' } });
const TIMESTAMP_OID = '1.2.840.113549.1.9.16.2.14';

async function ask(page, request) {
  await askBox(page).fill(request);
  await page.getByRole('button', { name: 'Enviar petición' }).click();
}

const quickField = page => page.locator('#pages .certquick');

/* The contract names «Fdo. El cliente» and «Fdo. El profesional» and no details here decide: signing asks the side first. */
async function answerSide(page, name = 'profesional') {
  const question = page.locator('.convo-ask');
  await expect(question).toContainText('¿Firmas como cliente o como profesional?');
  await question.getByRole('button', { name, exact: true }).click();
}

/* A second copy of the contract under another name, so the app opens it as another document. */
function secondCopy() {
  const path = test.info().outputPath('contrato-segunda-copia.pdf');
  copyFileSync(CONTRACT, path);
  return path;
}

/* /api/timestamp answers with a token of the test authority, as the API does with DigiCert's. */
async function serveTimestamps(page) {
  await page.route(url => url.pathname === '/api/timestamp', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 });
    const { hash } = route.request().postDataJSON();
    const token = Buffer.from(tsa.timestamp(Uint8Array.from(Buffer.from(hash, 'hex')))).toString('base64');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token }) });
  });
}

/* Signs the open document through the full window, which keeps the certificate in this browser. */
async function signInFullWindow(page, api) {
  api.replyAsk(ASK_CERTIFICATE());
  await ask(page, REQUEST);
  await answerSide(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Elige tu certificado')).toBeVisible();
  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

test.beforeEach(async ({ page }) => {
  await serveTimestamps(page);
  await openApp(page);
  await openPdf(page, CONTRACT);
});

test('without a saved certificate, «fírmalo con mi certificado» opens the full certificate window', async ({ page, api }) => {
  api.replyAsk(ASK_CERTIFICATE());
  await ask(page, REQUEST);
  await expect(page.getByRole('dialog')).toHaveCount(0); // the side comes before the window
  await answerSide(page);

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Firmar con certificado');
  await expect(dialog.getByText('Elige tu certificado')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Firmar', exact: true })).toBeDisabled();
  await expect(quickField(page)).toHaveCount(0);
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0);

  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
  await expect(page.locator('#pages .pl-cert')).toContainText('Firmado por PRUEBA ADA - 00000000T el día');
});

test('with the test .p12 saved, «fírmalo con mi certificado», the password and Enter give a signed PDF', async ({ page, api }) => {
  await signInFullWindow(page, api); // keeps the certificate in this browser
  await openPdf(page, secondCopy()); // a second, unsigned document
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0);

  api.replyAsk(ASK_CERTIFICATE());
  await ask(page, REQUEST);
  await expect(quickField(page)).toHaveCount(0); // the side comes before the password
  await answerSide(page);

  const field = quickField(page);
  await expect(field).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(field.locator('input')).toHaveCount(1);
  await expect(field.getByRole('button', { name: 'Firmar', exact: true })).toBeDisabled();
  await expect(page.locator('#pages .sheet').nth(2).locator('.certquick')).toHaveCount(1); // at the person's signature site, page 3
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0); // nothing is signed until the person types and presses

  await field.getByLabel('Contraseña del certificado').fill(made.password);
  await field.getByLabel('Contraseña del certificado').press('Enter');
  await expect(field).toHaveCount(0, { timeout: 20_000 });
  await expect(page.locator('#pages .pl-cert')).toHaveCount(1);

  const { bytes } = await downloadPdf(page);
  const info = inspectSignature(new Uint8Array(bytes), made.certificate);
  expect(info.subFilter).toBe('ETSI.CAdES.detached');
  expect(info.coversFile).toBe(true);
  expect(info.digestMatches).toBe(true);
  expect(info.signatureValid).toBe(true);
  expect(info.certHashMatches).toBe(true);
  expect(info.unsignedAttributes).toEqual([TIMESTAMP_OID]);
});

test('with the test .p12 saved, a wrong password shows the error in the same field and does not sign', async ({ page, api }) => {
  await signInFullWindow(page, api);
  await openPdf(page, secondCopy());
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0);

  api.replyAsk(ASK_CERTIFICATE());
  await ask(page, REQUEST);
  await answerSide(page);
  const field = quickField(page);
  const password = field.getByLabel('Contraseña del certificado');
  await password.fill('no-es-esta');
  await password.press('Enter');

  await expect(password).toHaveAttribute('aria-invalid', 'true', { timeout: 20_000 });
  await expect(password).toHaveAttribute('placeholder', 'La contraseña no es correcta');
  await expect(password).toHaveValue('');
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0);

  await password.press('Escape');
  await expect(field).toHaveCount(0);
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0);
});

test('Tus datos shows a long certificate on its own row above the buttons, in two lines at most, with the day as dd/mm/yyyy', async ({ page, api }) => {
  const long = makeTestCertificate({ cn: 'MARTIN MEGHAN NOREEN ALEXANDRA DE LA FUENTE GARCÍA - Y6859680J' });
  api.replyAsk(ASK_CERTIFICATE());
  await ask(page, REQUEST);
  await answerSide(page);
  const dialog = page.getByRole('dialog');
  await dialog.locator('#p12').setInputFiles({ ...P12, buffer: Buffer.from(long.bytes) });
  await dialog.getByLabel('Contraseña del certificado').fill(long.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
  await expect(page.getByText(/^Firmado con certificado/)).toBeVisible(); // shown once the certificate is kept

  await page.getByRole('button', { name: 'Archivos' }).first().click();
  await page.getByRole('button', { name: 'Tus datos' }).click();
  const line = dialog.locator('.dcert');
  await expect(line).toContainText('MARTIN MEGHAN NOREEN');
  await expect(line).toContainText(/Caduca el \d{2}\/\d{2}\/\d{4}$/);
  const boxes = await dialog.evaluate(el => {
    const rect = node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
    const cert = el.querySelector('.dcert');
    return {
      cert: rect(cert),
      lineHeight: parseFloat(getComputedStyle(cert).lineHeight),
      modal: rect(el),
      buttons: [...el.querySelectorAll('.actions button')].map(rect),
    };
  });
  expect(boxes.buttons.length).toBeGreaterThanOrEqual(3); // Olvidar, Cancelar and Guardar
  for (const button of boxes.buttons) {
    const apart = button.top >= boxes.cert.bottom || button.bottom <= boxes.cert.top || button.left >= boxes.cert.right || button.right <= boxes.cert.left;
    expect(apart, 'the certificate line and the buttons do not overlap').toBe(true);
    expect(button.top).toBeGreaterThanOrEqual(boxes.cert.bottom); // the line is above the buttons
  }
  expect(boxes.cert.height).toBeLessThanOrEqual(boxes.lineHeight * 2 + 1); // two lines at most
  expect(boxes.cert.right - boxes.cert.left).toBeGreaterThan((boxes.modal.right - boxes.modal.left) * 0.8); // its own full-width row
});
