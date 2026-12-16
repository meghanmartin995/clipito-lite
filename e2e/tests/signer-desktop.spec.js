import AxeBuilder from '@axe-core/playwright';
import { PDFDocument, PDFDict, PDFName } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { FUNNY } from '../fixtures/samples.js';
import { drawSignature, fillFirstTime, openApp, openPdf, pressMain } from '../fixtures/app.js';

/* /firmar/ opened on a computer: the document large, the panel at its side with Dibujar (the default) and Escribir. */
const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'The page of who signs on a computer is tried in Chromium, with the size and mouse of a desktop');
});

/* The storage contract signed by the sender and sent to Laura; returns the link of who signs. */
async function sendToLaura(page) {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page); // Tu firma opens on Dibujar (#196): Firmar waits for a drawing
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

async function openAsSigner(context, api, link) {
  const laura = await context.newPage();
  await api.serve(laura);
  await laura.goto(link);
  await expect(laura.locator('.sheet').first()).toBeVisible();
  return laura;
}

/* Fills every blank in the panel. */
async function fillBlanks(laura) {
  const blanks = laura.locator('.sg-blank');
  const count = await blanks.count();
  for (let i = 0; i < count; i++) {
    await blanks.nth(i).click();
    await laura.locator('#sgEditIn').fill(`Dato ${i + 1}`);
    await laura.getByRole('button', { name: 'Listo', exact: true }).click();
  }
}

/* The images drawn on a page of a PDF (its XObjects of subtype Image). */
function imagesOn(pdf, index) {
  const resources = pdf.getPage(index).node.Resources();
  const xobjects = resources?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  if (!xobjects) return 0;
  return xobjects.keys().filter(key => xobjects.lookup(key)?.dict?.get(PDFName.of('Subtype'))?.toString() === '/Image').length;
}

/* Sends Laura's answer, checks the sender sees «ha firmado» and that the page of her site has one image more than the one sent. */
async function expectSignedBack(page, api) {
  const sent = api.callsTo('POST', '/api/sign-requests')[0].body;
  const signed = api.callsTo('POST', '/api/sign-requests/signer/sign')[0].body;
  const before = await PDFDocument.load(Buffer.from(sent.document, 'base64'));
  const after = await PDFDocument.load(Buffer.from(signed.document, 'base64'));
  const at = sent.spot.page - 1;
  expect(imagesOn(after, at)).toBe(imagesOn(before, at) + 1);

  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Laura ha firmado. Ya están las dos firmas.')).toBeVisible();
}

test('on a computer Laura draws with the mouse, signs, and the sender gets her signature', async ({ page, context, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(context, api, link);

  const panel = laura.locator('.sg-panel');
  await expect(panel.getByText('te pide que firmes')).toBeVisible();
  await expect(laura.getByText('Firma aquí con el dedo')).toHaveCount(0);
  // drawing is the default: Dibujar is chosen and has the focus
  const draw = panel.getByRole('tab', { name: 'Dibujar' });
  await expect(draw).toHaveAttribute('aria-selected', 'true');
  await expect(draw).toBeFocused();
  await expect(panel.getByRole('tab', { name: 'Escribir' })).toHaveAttribute('aria-selected', 'false');
  await expect(laura.locator('.sg-spot')).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Privacidad' })).toBeVisible();

  await fillBlanks(laura);
  const pad = await laura.locator('#sgPad canvas').boundingBox();
  await laura.mouse.move(pad.x + 30, pad.y + 100);
  await laura.mouse.down();
  for (const [x, y] of [[60, 60], [90, 110], [120, 55], [150, 105], [190, 70], [230, 95]]) await laura.mouse.move(pad.x + x, pad.y + y, { steps: 6 });
  await laura.mouse.up();
  await expect(laura.getByRole('button', { name: 'Borrar' })).toBeVisible();
  await laura.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
  await expect(laura.getByRole('button', { name: 'Descargar tu copia' })).toBeVisible();

  await expectSignedBack(page, api);
});

test('on a computer Laura can type her name instead, with the keyboard', async ({ page, context, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(context, api, link);
  await fillBlanks(laura);

  const draw = laura.getByRole('tab', { name: 'Dibujar' });
  await draw.focus();
  await laura.keyboard.press('ArrowRight');
  const type = laura.getByRole('tab', { name: 'Escribir' });
  await expect(type).toBeFocused();
  await expect(type).toHaveAttribute('aria-selected', 'true');
  await laura.keyboard.press('Tab');
  await expect(laura.getByLabel('Tu nombre', { exact: true })).toBeFocused();
  await laura.keyboard.type('Laura Martín');
  await expect(laura.locator('#sgTyped')).toHaveText('Laura Martín');
  await laura.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(laura.getByText('¡Firmado!')).toBeVisible();

  await expectSignedBack(page, api);
});

test('on a computer not signing keeps the document in view and sends the reason', async ({ page, context, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(context, api, link);
  await laura.getByRole('button', { name: 'No firmar' }).click();
  await expect(laura.locator('.sg-panel #sgWhy')).toBeFocused();
  await expect(laura.locator('.sheet').first()).toBeVisible();
  await laura.locator('#sgWhy').fill('El importe no es el acordado');
  await laura.getByRole('button', { name: 'Enviar respuesta' }).click();
  await expect(laura.getByText('Respuesta enviada')).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Laura no va a firmar: «El importe no es el acordado»')).toBeVisible();
});

/* #241: the page has a heading and the document is reached with Tab and scrolls with the arrows. */
test('on a computer the page has a heading, a focusable document and no serious axe failures', async ({ page, context, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(context, api, link);
  await expect(laura.getByRole('heading', { level: 1, name: /te pide que firmes/ })).toBeVisible();
  const doc = laura.locator('#sgScroll');
  await expect(doc).toHaveAttribute('tabindex', '0');
  await doc.focus();
  await laura.keyboard.press('PageDown');
  await expect.poll(() => doc.evaluate(d => d.scrollTop)).toBeGreaterThan(0);
  const { violations } = await new AxeBuilder({ page: laura }).analyze();
  expect(violations.filter(v => v.impact === 'serious' || v.impact === 'critical' || v.id === 'page-has-heading-one').map(v => v.id)).toEqual([]);
});
