import { test, expect, actions } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { askBox, openApp, openPdf, sideQuestion } from '../fixtures/app.js';
// A self-signed test .p12: nothing here is a real certificate.
import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';

const made = makeTestCertificate({ cn: 'PRUEBA ADA - 00000000T', chain: 3 });
const P12 = { name: 'prueba.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from(made.bytes) };
const REVOKED = { status: 'revoked', revokedAt: '2026-06-05T10:00:00Z', reason: 'superseded', notAfter: '2099-01-01T00:00:00Z' };

async function openWindow(page, api) {
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'certificate' } }));
  await askBox(page).fill('Fírmalo con mi certificado');
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  const question = sideQuestion(page);
  await expect(question).toContainText('¿Firmas como cliente o como profesional?');
  await question.getByRole('button', { name: 'profesional', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#p12').setInputFiles(P12);
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
});

test('a revoked certificate is not used: the window says so and nothing is signed', async ({ page, api }) => {
  api.replyCertStatus(REVOKED);
  const dialog = await openWindow(page, api);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();

  await expect(dialog.locator('.certerr')).toContainText('Este certificado está revocado (sustituido el 05/06/2026).');
  await expect(dialog).toBeVisible();
  await expect(page.locator('#pages .pl-cert')).toHaveCount(0);
  const [call] = api.callsTo('POST', '/api/cert-status');
  expect(Object.keys(call.body).sort()).toEqual(['issuer', 'leaf']); // public certificates only
  expect(call.body.leaf).toMatch(/^MI/); // DER in base64, never the .p12 or the key
  expect(call.body.issuer).toMatch(/^MI/);
  expect(api.callsTo('POST', '/api/timestamp')).toHaveLength(0);
});
