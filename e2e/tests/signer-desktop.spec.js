import AxeBuilder from '@axe-core/playwright';
import { PDFDocument, PDFDict, PDFName } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { FUNNY } from '../fixtures/samples.js';
import { askBox, drawSignature, fillFirstTime, openApp, openPdf, pressMain, signBackInApp, thumbnails } from '../fixtures/app.js';

/* A signing link opened on a computer: the whole app with the document, Firmar y devolver as the main button and No firmar beside it. */
const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'The link on a computer is tried in Chromium, with the size and mouse of a desktop');
});

/* The storage contract signed by the sender and sent to Laura; returns the link of who signs. */
async function sendToLaura(page) {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();
  await pressMain(page, 'Enviar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByLabel('Quién firma').fill('Laura');
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  const field = dialog.getByLabel('Enlace para firmar');
  await expect(field).toHaveValue(/\/firmar\/#\S+/);
  const link = await field.inputValue();
  await dialog.getByRole('button', { name: /Cancelar|Cerrar|Listo/ }).first().click();
  return link;
}

/* Laura on her own computer: another browser, so nothing of the sender (her saved signature, her files) is there. */
async function openAsSigner(browser, api, link) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const laura = await context.newPage();
  await api.serve(laura);
  await laura.goto(link);
  await expect(laura.locator('#doc')).toBeVisible({ timeout: 15_000 });
  return laura;
}

/* The images drawn on a page of a PDF (its XObjects of subtype Image). */
function imagesOn(pdf, index) {
  const xobjects = pdf.getPage(index).node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!xobjects) return 0;
  return xobjects.keys().filter(key => xobjects.lookup(key)?.dict?.get(PDFName.of('Subtype'))?.toString() === '/Image').length;
}

/* The page of her site has one image more than the document sent, and the sender sees «ha firmado». */
async function expectSignedBack(page, api) {
  const sent = api.callsTo('POST', '/api/sign-requests')[0].body;
  const signed = api.callsTo('POST', '/api/sign-requests/signer/sign')[0].body;
  const before = await PDFDocument.load(Buffer.from(sent.document, 'base64'));
  const after = await PDFDocument.load(Buffer.from(signed.document, 'base64'));
  expect(after.getPageCount()).toBe(before.getPageCount());
  const at = sent.spot.page - 1;
  expect(imagesOn(after, at)).toBe(imagesOn(before, at) + 1);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Laura ha firmado. Ya están las dos firmas.')).toBeVisible();
}

test('on a computer the link opens the app; Tu firma opens on Dibujar, she draws with the mouse and the sender gets it', async ({ page, browser, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(browser, api, link);

  // the app as for any document: thumbnails, the ask box, the + menu; the token left the address
  await expect(laura).toHaveURL(/\/app\/#doc$/);
  await expect(thumbnails(laura).first()).toBeVisible();
  await expect(askBox(laura)).toBeVisible();
  await expect(laura.getByRole('button', { name: 'Añadir a la página' })).toBeVisible();
  await expect(laura.locator('#sendBtn')).toBeHidden();
  await expect(laura.getByRole('button', { name: 'No firmar' })).toBeVisible();
  await expect(laura.locator('[data-open]')).toHaveCount(0); // not kept in her Archivos

  // drawing is the default: Tu firma opens on Dibujar, chosen and focused
  await laura.getByRole('button', { name: 'Firmar y devolver', exact: true }).click();
  const dialog = laura.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Tu firma' })).toBeVisible();
  await expect(dialog.locator('.seg3 .on')).toHaveText('Dibujar');
  await expect(dialog.getByRole('button', { name: 'Dibujar', exact: true })).toBeFocused();
  await expect(dialog.locator('#mp canvas')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Móvil', exact: true })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Certificado', exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancelar' }).click();

  await signBackInApp(laura);
  await expect(laura.getByRole('button', { name: 'Descargar tu copia' })).toBeVisible();
  expect(api.callsTo('POST', '/api/sign-requests/signer/sign')).toHaveLength(1);
  await expect(laura.getByRole('button', { name: 'No firmar' })).toBeHidden();
  await expectSignedBack(page, api);
});

test('on a computer she can type her name instead', async ({ page, browser, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(browser, api, link);
  await signBackInApp(laura, { type: 'Laura Martín' });
  await expectSignedBack(page, api);
});

test('on a computer what she adds goes back with her signature', async ({ page, browser, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(browser, api, link);
  await laura.getByRole('button', { name: 'Añadir a la página' }).click();
  await laura.getByRole('menuitem', { name: 'Marca' }).click();
  await laura.locator('#pages .sheet').first().click({ position: { x: 120, y: 120 } });
  await signBackInApp(laura);
  const sent = api.callsTo('POST', '/api/sign-requests')[0].body;
  const signed = api.callsTo('POST', '/api/sign-requests/signer/sign')[0].body;
  expect(Buffer.from(signed.document, 'base64').length).toBeGreaterThan(Buffer.from(sent.document, 'base64').length);
});

test('on a computer No firmar sends the reason and the document stays open', async ({ page, browser, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(browser, api, link);
  await laura.getByRole('button', { name: 'No firmar' }).click();
  const dialog = laura.getByRole('dialog');
  await dialog.getByLabel('¿Por qué no lo firmas?').fill('El importe no es el acordado');
  await dialog.getByRole('button', { name: 'Enviar respuesta' }).click();
  await expect(laura.getByText('Respuesta enviada')).toBeVisible();
  await expect(thumbnails(laura).first()).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Laura no va a firmar: «El importe no es el acordado»')).toBeVisible();
});

test('on a computer a link that does not work says so on /firmar/', async ({ browser, api }) => {
  const context = await browser.newContext();
  const laura = await context.newPage();
  await api.serve(laura);
  await laura.goto('/firmar/#NO-EXISTE');
  await expect(laura.getByText('Este enlace no existe o ha caducado.')).toBeVisible();
  expect(new URL(laura.url()).pathname).toBe('/firmar/');
});
