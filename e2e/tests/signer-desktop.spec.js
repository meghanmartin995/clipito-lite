import AxeBuilder from '@axe-core/playwright';
import { PDFDocument, PDFDict, PDFName } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { DEMO, FUNNY } from '../fixtures/samples.js';
import { CONSENT, agreeAndReturn, askBox, drawSignature, fillFirstTime, openApp, openPdf, pressMain, signBackInApp, thumbnails } from '../fixtures/app.js';

/* A signing link opened on a computer: the whole app with the document, Firmar y devolver as the main button and No firmar beside it. */
const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));
const LEASE = DEMO.find(path => path.endsWith('01-contrato-alquiler-habitacion.pdf')); // two pages, signed on the second

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'The link on a computer is tried in Chromium, with the size and mouse of a desktop');
});

/* A contract (the storage one if none is given) signed by the sender and sent to Laura; returns the link of who signs. */
async function sendToLaura(page, contract = STORAGE) {
  await openApp(page);
  await openPdf(page, contract);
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
  // the sender's copy is the PDF Laura signed, without a page for the record
  await expect(thumbnails(page)).toHaveCount(after.getPageCount());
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
  // the same tabs as the owner's window: Dibujar, Escribir and Móvil (the certificate stays out: the document goes back rebuilt)
  await expect(dialog.locator('.seg3 button')).toHaveText(['Dibujar', 'Escribir', 'Móvil']);
  await dialog.getByRole('button', { name: 'Cancelar' }).click();

  // she has to tick that she agrees to sign electronically before it goes back
  await pressMain(laura, 'Firmar y devolver', () => expect(dialog.getByRole('heading', { name: 'Tu firma' })).toBeVisible({ timeout: 4000 }));
  await drawSignature(laura);
  await dialog.getByRole('button', { name: 'Firmar y devolver', exact: true }).click();
  await expect(dialog.getByRole('checkbox', { name: CONSENT })).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Firmar y devolver', exact: true })).toBeDisabled();
  expect(api.callsTo('POST', '/api/sign-requests/signer/sign')).toHaveLength(0);
  await agreeAndReturn(laura);
  await expect(laura.getByRole('button', { name: 'Descargar tu copia' })).toBeVisible();
  expect(api.callsTo('POST', '/api/sign-requests/signer/sign')).toHaveLength(1);
  expect(api.callsTo('POST', '/api/sign-requests/signer/sign')[0].body.consent).toBe(true);
  // the history of the send: sent, opened once, consent and signed
  expect(api.signRequests.requests[0].record.events.map(e => e.type)).toEqual(['sent', 'opened', 'consent', 'signed']);
  await expect(laura.getByRole('button', { name: 'No firmar' })).toBeHidden();
  await expectSignedBack(page, api);
});

test('on a computer her site is a «Firma aquí» button: from the keyboard it opens Tu firma', async ({ page, browser, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(browser, api, link);
  const site = laura.getByRole('button', { name: 'Firma aquí', exact: true });
  await expect(site).toBeVisible();
  const pill = site.locator('.signpill');
  await expect(pill).toHaveText('Firma aquí');
  // the purple paper sticky note: a gradient of the accent with dark ink text
  expect(await pill.evaluate(el => [getComputedStyle(el, '::before').backgroundImage, getComputedStyle(el).color])) // the shape is the ::before layer.toEqual(['linear-gradient(rgb(185, 179, 255) 0%, rgb(164, 156, 247) 100%)', 'rgb(31, 26, 92)']);
  await site.focus();
  await laura.keyboard.press('Enter');
  await expect(laura.getByRole('dialog').getByRole('heading', { name: 'Tu firma' })).toBeVisible();
});

test('on a computer the link takes her to where she signs, on the second page, and the view stays there', async ({ page, browser, api }) => {
  const link = await sendToLaura(page, LEASE);
  const laura = await openAsSigner(browser, api, link);
  const site = laura.getByRole('button', { name: 'Firma aquí', exact: true });
  await expect(site).toBeInViewport({ timeout: 10_000 });
  // a document opened to read goes back to its first page for 4 s; here nothing moves the view away from her site
  await laura.waitForTimeout(4500);
  await expect(site).toBeInViewport({ timeout: 1 });
});

test('on a computer she can type her name instead', async ({ page, browser, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(browser, api, link);
  await signBackInApp(laura, { type: 'Laura Martín' });
  await expectSignedBack(page, api);
});

test('on a computer she can sign with her phone: the QR of Móvil, the finger on the phone, and the document goes back', async ({ page, browser, api }) => {
  const link = await sendToLaura(page);
  const laura = await openAsSigner(browser, api, link);
  await pressMain(laura, 'Firmar y devolver', () => expect(laura.getByRole('heading', { name: 'Tu firma' })).toBeVisible({ timeout: 4000 }));
  const dialog = laura.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Móvil', exact: true }).click();
  await expect(dialog.locator('#phoneQr svg')).toBeVisible();
  await expect(dialog.getByText('Esperando a tu móvil')).toBeVisible();

  // a signature-only request of her own browser: no sign token of the send goes with it
  const [created] = api.callsTo('POST', '/api/sign-requests/phone');
  expect(created.headers['x-client-id']).toBeTruthy();
  expect(created.headers['x-sign-token']).toBeUndefined();
  const request = api.signRequests.requests.find(item => item.kind === 'signature');

  // her phone opens the code: the pad, a stroke with the finger, Enviar firma
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const phone = await phoneContext.newPage();
  await api.serve(phone);
  await phone.goto(`/firmar/#${request.signerToken}`);
  const pad = await phone.locator('#sgPad canvas').boundingBox();
  await phone.mouse.move(pad.x + 20, pad.y + 20);
  await phone.mouse.down();
  await phone.mouse.move(pad.x + 120, pad.y + 60, { steps: 6 });
  await phone.mouse.move(pad.x + 60, pad.y + 30, { steps: 6 });
  await phone.mouse.up();
  await phone.getByRole('button', { name: 'Enviar firma' }).click();
  await expect(phone.getByText('Firma enviada')).toBeVisible();
  await phoneContext.close();

  // the computer collects it; she agrees to sign electronically and the document goes back with it, as with a signature drawn there
  await expect(dialog.getByRole('checkbox', { name: CONSENT })).toBeVisible({ timeout: 10_000 });
  await agreeAndReturn(laura);
  expect(api.signRequests.requests.some(item => item.kind === 'signature')).toBe(false);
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

/* The Certicalia lease signed from its link (22 Dec): the signer's app started the questions of the blanks by itself («¿28014 Madrid?»)
   over Firmar y devolver. Who opens a document to sign it is asked nothing unasked; Rellenar por mí is there for her blanks. */
test('on a computer the questions of the blanks do not start by themselves for who signs', async ({ page, browser, api }) => {
  const link = await sendToLaura(page);
  const maps = api.callsTo('POST', '/api/fields/map').length;
  api.replyFieldMap(body => ({
    parties: [{ role: 'arrendador', printed: 'EL ARRENDADOR' }, { role: 'arrendatario', printed: 'EL ARRENDATARIO' }],
    me: 'arrendatario',
    spots: body.spots.map(s => ({ id: s.id, owner: 'other_party', party: 'arrendador', field: 'text', question: '¿Qué va aquí?', formula: null, confidence: 0.95 })),
  }));
  const laura = await openAsSigner(browser, api, link);
  await expect(laura.locator('#main')).toHaveText('Firmar y devolver');
  await laura.waitForTimeout(2500);
  await expect(laura.locator('#askOut .guide .anstext')).toHaveCount(0);
  expect(api.callsTo('POST', '/api/fields/map').length).toBe(maps);
});
