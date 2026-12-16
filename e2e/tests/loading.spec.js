import { test, expect, actions, answer } from '../fixtures/fake-api.js';
import { CONTRACT, DOCX } from '../fixtures/samples.js';
import { askBox, openApp, openPdf, thumbnails } from '../fixtures/app.js';
// Test helper of the web app: a self-signed .p12. Not a real certificate.
import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';

/* The status line of each wait (#225), with the fake API held back: it says what happens, changes with each step and,
   after about 3 s, says why it takes long. */

const status = (page, text) => page.getByRole('status').filter({ hasText: text });

/* Holds the calls to path until release() is called; then they go on to the fake API (or answer with reply). */
async function holdCalls(page, path, reply) {
  let release;
  const held = new Promise(resolve => { release = resolve; });
  await page.route(url => url.pathname === path, async route => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    await held;
    return reply ? route.fulfill(reply) : route.fallback();
  });
  return () => release();
}

test('the ask box says it reads, then thinks, then that the server is waking up', async ({ page, api }) => {
  await page.route(url => url.pathname === '/healthz', () => {}); // the API sleeps: /healthz never answers
  const release = await holdCalls(page, '/api/ask');
  api.replyAsk(answer('Un contrato de servicios.'));
  await openApp(page);
  await openPdf(page, CONTRACT);
  await askBox(page).fill('¿De qué trata?');
  await page.getByRole('button', { name: 'Enviar petición' }).click();

  const line = page.locator('#askOut [role="status"]');
  await expect(line).toHaveAttribute('aria-live', 'polite');
  await expect(line.locator('.status-text')).toHaveText('Pensando la respuesta…');
  await expect(line.locator('.status-text')).toHaveText('Despertando…', { timeout: 6000 });
  await expect(line.locator('.status-hint')).toBeVisible();
  await expect(line.locator('.status-hint')).toHaveText('El servidor se está despertando, unos segundos más');
  release();
  await expect(page.locator('#askOut')).toContainText('Un contrato de servicios.');
  await expect(page.locator('#askOut [role="status"]')).toHaveCount(0);
});

test('converting a Word says so, explains after 3 s and can be cancelled', async ({ page }) => {
  await page.route(url => url.pathname === '/healthz', () => {});
  const release = await holdCalls(page, '/api/convert');
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(DOCX);

  const line = status(page, 'Convirtiendo a PDF…');
  await expect(line).toBeVisible();
  await expect(line.locator('.status-hint')).toBeHidden();
  await expect(line.locator('.status-hint')).toBeVisible({ timeout: 6000 });
  await expect(line.locator('.status-hint')).toHaveText(/tardan un poco|despertando/);
  await line.getByRole('button', { name: 'Cancelar' }).click();
  await expect(line).toHaveCount(0);
  release();
  // nothing opens and nothing says it failed
  await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
  await expect(thumbnails(page)).toHaveCount(0);
  await expect(page.locator('.toast')).toHaveCount(0);

  // without cancelling, the line goes when the PDF opens
  await page.locator('#fileIn').setInputFiles(DOCX);
  await expect(thumbnails(page).first()).toBeVisible();
  await expect(status(page, 'Convirtiendo a PDF…')).toHaveCount(0);
});

test('signing with a certificate says each step: checking it, then the timestamp', async ({ page, api }) => {
  const made = makeTestCertificate({ cn: 'PRUEBA ADA - 00000000T' });
  const releaseCheck = await holdCalls(page, '/api/cert-status');
  const releaseStamp = await holdCalls(page, '/api/timestamp', { status: 503, contentType: 'application/json', body: '{}' });
  await openApp(page);
  await openPdf(page, CONTRACT);
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'certificate' } }));
  await askBox(page).fill('Fírmalo con mi certificado');
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  await page.locator('.toast').filter({ hasText: '¿Firmas como' }).getByRole('button', { name: 'profesional', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.locator('#p12').setInputFiles({ name: 'prueba.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from(made.bytes) });
  await dialog.getByLabel('Contraseña del certificado').fill(made.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();

  const line = dialog.getByRole('status');
  await expect(line.locator('.status-text')).toHaveText('Comprobando el certificado…');
  releaseCheck();
  await expect(line.locator('.status-text')).toHaveText('Sellando la fecha y la hora…', { timeout: 15_000 });
  await expect(line.locator('.status-hint')).toBeHidden();
  await expect(line.locator('.status-hint')).toBeVisible({ timeout: 6000 });
  await expect(line.locator('.status-hint')).toHaveText('El sello de tiempo tarda unos segundos');
  releaseStamp();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Sellando' })).toHaveCount(0);
});
