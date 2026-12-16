import { test, expect } from '../fixtures/fake-api.js';
import { corpus, FUNNY } from '../fixtures/samples.js';
import { drawSignature, fillFirstTime, openApp, openPdf, pressMain } from '../fixtures/app.js';

/* Issue #215: «Solo enviar» sends a link to read and download the document, with no signature. «Para que firme» stays as it was. */

const PLAIN = corpus('pdfa.pdf'); // no site for anyone to sign
const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf')); // a site for the sender and one for the other person

test.beforeEach(({}, testInfo) => {
  test.skip(!['chromium', 'mobile'].includes(testInfo.project.name), 'Solo enviar is tried on a computer (Chrome) and an Android phone');
});

/* Opens the window with Enviar in the top bar. */
async function openSendWindow(page) {
  await page.locator('#sendBtn').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

test('Solo enviar: the link opens /ver/ with the document, who sent it and Descargar', async ({ page, context, api }) => {
  await openApp(page);
  await openPdf(page, PLAIN);
  // without a site for someone else the main button never becomes Enviar
  await expect(page.locator('#main')).not.toHaveText(/Enviar/);

  const dialog = await openSendWindow(page);
  const share = dialog.getByRole('radio', { name: 'Solo enviar' });
  await expect(share).toHaveAttribute('aria-checked', 'true');
  await expect(dialog.getByRole('radio', { name: 'Para que firme' })).toHaveAttribute('aria-checked', 'false');
  await dialog.getByLabel('Para quién').fill('Laura');
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  const field = dialog.getByLabel('Enlace para ver');
  await expect(field).toHaveValue(/\/ver\/#VIEW-\d+$/);
  const link = await field.inputValue();
  await expect(dialog.getByText('Caduca en 7 días')).toBeVisible();
  const [call] = api.callsTo('POST', '/api/sign-requests/share');
  expect(Object.keys(call.body).sort()).toEqual(['document', 'document_name', 'sender_name']);
  expect(call.headers['x-client-id']).toMatch(/\S/);
  expect(api.callsTo('POST', '/api/sign-requests')).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Listo' }).click();

  // the card in Archivos says it went to Laura, and nothing asks the API about it
  await page.getByRole('button', { name: 'Archivos', exact: true }).click();
  await expect(page.locator('[data-open] .fst')).toHaveText('Enviado a Laura');
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.waitForTimeout(300);
  expect(api.callsTo('GET', '/api/sign-requests/sender')).toHaveLength(0);

  // the person who gets the link reads the document and downloads it as it was sent
  const reader = await context.newPage();
  await api.serve(reader);
  await reader.goto(link);
  // without her details saved there is no sender name: the page still says what it is
  await expect(reader.getByText(/te ha enviado un documento|Te han enviado un documento/)).toBeVisible();
  await expect(reader.locator('.sheet').first()).toBeVisible();
  await expect(reader.getByRole('button', { name: 'Firmar' })).toHaveCount(0);
  const [download] = await Promise.all([reader.waitForEvent('download'), reader.getByRole('button', { name: 'Descargar' }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const saved = await download.createReadStream();
  const chunks = [];
  for await (const chunk of saved) chunks.push(chunk);
  expect(Buffer.concat(chunks).equals(Buffer.from(call.body.document, 'base64'))).toBe(true);
  // nothing of the link went in an address of the API
  expect(api.calls.filter(item => item.path.includes('VIEW-'))).toEqual([]);
  await reader.close();
});

test('an expired /ver/ link says so and shows no document', async ({ page, context, api }) => {
  await openApp(page);
  await openPdf(page, PLAIN);
  const dialog = await openSendWindow(page);
  await dialog.getByLabel('Para quién').fill('Laura');
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(dialog.getByLabel('Enlace para ver')).toHaveValue(/\/ver\/#VIEW-\d+$/);
  const link = await dialog.getByLabel('Enlace para ver').inputValue();
  api.signRequests.expire(link.split('#')[1]);
  const reader = await context.newPage();
  await api.serve(reader);
  await reader.goto(link);
  await expect(reader.getByText('Este enlace no existe o ha caducado.')).toBeVisible();
  await expect(reader.locator('.sheet')).toHaveCount(0);
});

test('Para que firme is unchanged: with a site for the other person it is the first way and sends to /firmar/', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();

  await pressMain(page, 'Enviar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await expect(dialog.getByRole('radio', { name: 'Para que firme' })).toHaveAttribute('aria-checked', 'true');
  await dialog.getByLabel('Quién firma').fill('Laura');
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(dialog.getByLabel('Enlace para firmar')).toHaveValue(/\/firmar\/#SIGNER-\d+$/);
  expect(api.callsTo('POST', '/api/sign-requests')).toHaveLength(1);
  expect(api.callsTo('POST', '/api/sign-requests/share')).toHaveLength(0);
  await dialog.getByRole('button', { name: /Cerrar|Listo/ }).first().click();
  await expect(page.getByRole('button', { name: 'Esperando a Laura' })).toBeVisible();
});
