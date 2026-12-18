import { copyFileSync, readFileSync } from 'node:fs';
import { test, expect, actions } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { askBox, downloadPdf, openApp, openPdf } from '../fixtures/app.js';
// Test helpers of the web app: a self-signed .p12, a test time-stamping authority and the signature check. Nothing here is a real certificate.
import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';
import { makeTestTsa } from '../../web/src/test-support/test-tsa.js';
import { inspectSignature } from '../../web/src/test-support/pades.js';

/* Touch ID with a virtual platform authenticator of the Chrome DevTools Protocol (WebAuthn domain), with the PRF extension.
   Only Chromium has it; the other projects check that nothing changes there. */
const made = makeTestCertificate({ cn: 'PRUEBA TOUCH - 00000000T' });
const tsa = makeTestTsa();
const P12 = { name: 'prueba.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from(made.bytes) };
const REQUEST = 'Fírmalo con mi certificado';
const ASK_CERTIFICATE = () => actions({ name: 'ask_user', input: { window: 'certificate' } });
const TIMESTAMP_OID = '1.2.840.113549.1.9.16.2.14';

const quickField = page => page.locator('#pages .certquick');

/* Asks to sign with the certificate. The contract names «Fdo. El cliente» and «Fdo. El profesional» and no details here decide,
   so the side is asked first, before the window, the password or Touch ID; each document here is asked once. */
async function ask(page, api) {
  api.replyAsk(ASK_CERTIFICATE());
  await askBox(page).fill(REQUEST);
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  const question = page.locator('.convo-ask');
  await expect(question).toContainText('¿Firmas como cliente o como profesional?');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(quickField(page)).toHaveCount(0);
  await question.getByRole('button', { name: 'profesional', exact: true }).click();
}

function secondCopy() {
  const path = test.info().outputPath('contrato-segunda-copia.pdf');
  copyFileSync(CONTRACT, path);
  return path;
}

async function serveTimestamps(page) {
  await page.route(url => url.pathname === '/api/timestamp', async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 });
    const { hash } = route.request().postDataJSON();
    const token = Buffer.from(tsa.timestamp(Uint8Array.from(Buffer.from(hash, 'hex')))).toString('base64');
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ token }) });
  });
}

/* A platform authenticator (Touch ID) with user verification and PRF. Returns { cdp, authenticatorId }. */
async function addAuthenticator(page, { hasPrf = true } = {}) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasPrf, automaticPresenceSimulation: true },
  });
  return { cdp, authenticatorId };
}

/* What the certificate database of the page holds: the ids of its records and their fields. Several certificates can be kept:
   each is cert:<uuid>, its remembered key touchid:cert:<uuid>, and «chosen» names the one in use; the uuid reads cert:ID here. */
const storedRecords = page => page.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open('clipito-certificate');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const req = open.result.transaction('certificate').objectStore('certificate').getAll();
    req.onsuccess = () => resolve(req.result.map(r => ({ id: r.id.replace(/cert:[0-9a-f-]{36}$/, 'cert:ID'), fields: Object.keys(r).sort() })));
  };
}));

/* The first signature: the full window, the .p12, the password and, when offered, the ticked checkbox. */
async function firstSignature(page, api) {
  await ask(page, api);
  const dialog = page.getByRole('dialog');
  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await serveTimestamps(page);
});

test.describe('with a Touch ID authenticator with PRF', () => {
  test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium has a virtual WebAuthn authenticator');

  let auth;
  test.beforeEach(async ({ page }) => {
    auth = await addAuthenticator(page);
    await openApp(page);
    await openPdf(page, CONTRACT);
  });

  test('first signature with the password and Recordar con Touch ID, the next one with Touch ID only, and the PDF validates', async ({ page, api }) => {
    const dialog = await firstSignature(page, api);
    const remember = dialog.getByRole('checkbox', { name: 'Recordar con Touch ID' });
    await expect(remember).toBeChecked();
    await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await expect(page.locator('#pages .pl-cert')).toHaveCount(1);

    // only the certificate and the encrypted key are stored: ciphertext, IV, credential id and the public chain
    const records = await storedRecords(page);
    expect(records).toEqual([
      { id: 'cert:ID', fields: ['addedAt', 'bytes', 'fileName', 'holder', 'id', 'issuer', 'notAfter'] },
      { id: 'chosen', fields: ['certId', 'id'] },
      { id: 'touchid:cert:ID', fields: ['chain', 'ciphertext', 'credentialId', 'id', 'iv'] },
    ]);
    const { credentials } = await auth.cdp.send('WebAuthn.getCredentials', { authenticatorId: auth.authenticatorId });
    expect(credentials).toHaveLength(1);
    expect(credentials[0].rpId).toBe('localhost');

    await openPdf(page, secondCopy());
    await expect(page.locator('#pages .pl-cert')).toHaveCount(0);
    await ask(page, api);
    const field = quickField(page);
    await expect(field).toBeVisible();
    await expect(field.locator('input')).toHaveCount(0); // no password
    await expect(field.getByRole('button', { name: 'Usar contraseña' })).toBeVisible();
    await expect(page.locator('#pages .pl-cert')).toHaveCount(0); // nothing is signed until the person presses
    await field.getByRole('button', { name: 'Firmar con Touch ID' }).click();
    await expect(field).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
    await expect(page.locator('#pages .pl-cert')).toContainText('Firmado por PRUEBA TOUCH - 00000000T el día');

    const { bytes } = await downloadPdf(page);
    const info = inspectSignature(new Uint8Array(bytes), made.certificate);
    expect(info.subFilter).toBe('ETSI.CAdES.detached');
    expect(info.coversFile).toBe(true);
    expect(info.digestMatches).toBe(true);
    expect(info.signatureValid).toBe(true);
    expect(info.certHashMatches).toBe(true);
    expect(info.unsignedAttributes).toEqual([TIMESTAMP_OID]);
  });

  test('cancelled Touch ID signs nothing, and Usar contraseña signs with the password', async ({ page, api }) => {
    const dialog = await firstSignature(page, api);
    await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await openPdf(page, secondCopy());
    await expect(page.locator('#pages .pl-cert')).toHaveCount(0);
    await ask(page, api);
    const field = quickField(page);
    await expect(field.getByRole('button', { name: 'Firmar con Touch ID' })).toBeVisible();
    // the person cancels Touch ID: the authenticator does not verify them, and the browser rejects with NotAllowedError
    await auth.cdp.send('WebAuthn.setUserVerified', { authenticatorId: auth.authenticatorId, isUserVerified: false });
    await field.getByRole('button', { name: 'Firmar con Touch ID' }).click();
    await expect(field.getByRole('button', { name: 'Firmar con Touch ID' })).toBeEnabled({ timeout: 20_000 });
    await expect(page.locator('#pages .pl-cert')).toHaveCount(0);
    await expect(field).toBeVisible();

    await field.getByRole('button', { name: 'Usar contraseña' }).click();
    const password = field.getByLabel('Contraseña del certificado');
    await expect(password).toBeFocused();
    await password.fill(made.password);
    await password.press('Enter');
    await expect(field).toHaveCount(0, { timeout: 20_000 });
    await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
  });

  test('Descargar with Firma digital and a remembered key offers Touch ID, not the password, and downloads the signed PDF', async ({ page, api }) => {
    const dialog = await firstSignature(page, api);
    await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    await openPdf(page, secondCopy());
    await expect(page.locator('#pages .pl-cert')).toHaveCount(0);

    await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
    const window = page.getByRole('dialog');
    const digital = window.getByRole('checkbox', { name: /^Firma digital · PRUEBA TOUCH/ });
    await expect(digital).not.toBeChecked(); // ticked only when the document already carries her firma digital
    await digital.check();
    await window.getByRole('button', { name: 'Descargar', exact: true }).click();
    const question = page.locator('.convo-ask');
    await expect(question).toContainText('¿Firmas como cliente o como profesional?');
    await question.getByRole('button', { name: 'profesional', exact: true }).click();
    const field = quickField(page);
    await expect(field.locator('input')).toHaveCount(0); // no password
    const download = page.waitForEvent('download', { timeout: 20_000 });
    await field.getByRole('button', { name: 'Firmar con Touch ID' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^contrato-segunda-copia[ _]\(firmado\)\.pdf$/);
    const info = inspectSignature(new Uint8Array(readFileSync(await file.path())), made.certificate);
    expect(info.signatureValid).toBe(true);
    expect(info.coversFile).toBe(true);
  });

  test('a certificate saved without Touch ID can remember it from the field at the signature site', async ({ page, api }) => {
    const dialog = await firstSignature(page, api);
    await dialog.getByRole('checkbox', { name: 'Recordar con Touch ID' }).uncheck();
    await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    expect((await storedRecords(page)).map(r => r.id)).toEqual(['cert:ID', 'chosen']);

    await openPdf(page, secondCopy());
    await expect(page.locator('#pages .pl-cert')).toHaveCount(0);
    await ask(page, api);
    const field = quickField(page);
    const remember = field.getByRole('button', { name: 'Recordar con Touch ID' });
    await expect(remember).toHaveAttribute('aria-pressed', 'true');
    await field.getByLabel('Contraseña del certificado').fill(made.password);
    await field.getByLabel('Contraseña del certificado').press('Enter');
    await expect(field).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(async () => (await storedRecords(page)).map(r => r.id)).toEqual(['cert:ID', 'chosen', 'touchid:cert:ID']);
  });

  test('Olvidar deletes the encrypted key with the certificate', async ({ page, api }) => {
    const dialog = await firstSignature(page, api);
    await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
    await expect(dialog).toBeHidden({ timeout: 20_000 });
    expect((await storedRecords(page)).map(r => r.id)).toEqual(['cert:ID', 'chosen', 'touchid:cert:ID']);

    await page.getByRole('button', { name: 'Archivos' }).first().click();
    await page.getByRole('button', { name: 'Tus datos' }).click();
    await dialog.getByRole('button', { name: 'Olvidar' }).click();
    await dialog.getByRole('button', { name: 'Borrar', exact: true }).click();
    await expect(page.getByText('Datos olvidados en este navegador')).toBeVisible();
    await expect.poll(() => storedRecords(page)).toEqual([]);
  });
});

/* A browser without PRF: WebKit and Firefox here have none; in Chromium the capability is reported as missing. */
test('without PRF there is no Recordar con Touch ID, and signing asks for the password as before', async ({ page, api, browserName }) => {
  if (browserName === 'chromium') {
    await addAuthenticator(page, { hasPrf: false });
    await page.addInitScript(() => {
      const caps = PublicKeyCredential.getClientCapabilities.bind(PublicKeyCredential);
      PublicKeyCredential.getClientCapabilities = async () => ({ ...(await caps()), 'extension:prf': false });
    });
  }
  await openApp(page);
  await openPdf(page, CONTRACT);
  const dialog = await firstSignature(page, api);
  await expect(dialog.getByRole('checkbox', { name: 'Recordar con Touch ID' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
  expect((await storedRecords(page)).map(r => r.id)).toEqual(['cert:ID', 'chosen']);

  await openPdf(page, secondCopy());
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0); // the second document is on screen
  await ask(page, api);
  await expect(quickField(page).getByLabel('Contraseña del certificado')).toBeVisible();
  await expect(quickField(page).getByRole('button', { name: 'Firmar con Touch ID' })).toHaveCount(0);
});

/* Chromium reports PRF for any platform authenticator; one without it gives no PRF at creation, so nothing is kept. */
test('an authenticator without PRF keeps no key: the signature goes on with the password', async ({ page, api, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium has a virtual WebAuthn authenticator');
  await addAuthenticator(page, { hasPrf: false });
  await openApp(page);
  await openPdf(page, CONTRACT);
  const dialog = await firstSignature(page, api);
  await expect(dialog.getByRole('checkbox', { name: 'Recordar con Touch ID' })).toBeChecked();
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.locator('#pages .pl-cert')).toHaveCount(1);
  expect((await storedRecords(page)).map(r => r.id)).toEqual(['cert:ID', 'chosen']);
});
