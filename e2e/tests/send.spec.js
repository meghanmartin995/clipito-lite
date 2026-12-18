import { readFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import { test, expect, answer } from '../fixtures/fake-api.js';
import { CONTRACT, FUNNY } from '../fixtures/samples.js';
import { askBox, fillFirstTime, openApp, openPdf, pressMain, readPdf, signBackInApp, thumbnails, drawSignature, detailAsk } from '../fixtures/app.js';

/* After the details the fill asks «¿Pongo la fecha de hoy?» for the date blank; Sí puts today's date and finishes the fill. */
async function todayDate(page) {
  const ask = detailAsk(page).filter({ hasText: '¿Pongo la fecha de hoy?' });
  // answerInChat may have answered it already
  const yes = ask.getByRole('button', { name: 'Sí', exact: true });
  if (await yes.isVisible().catch(() => false)) await yes.click();
  await expect(ask).toHaveCount(0);
}

const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));

const IN_FILES = 'in Archivos the card says Firmado once Laura signs, and the document opens as the signed copy';
const IN_FILES_OTHER = 'in Archivos a document that is not the last one opened also becomes the signed copy';
/* On the iPhone only the whole signing on a phone runs; the rest of the send is the same code the Android phone already tries. */
const MARK = 'on the phone «Firma aquí» is a button: big enough for a finger, and pressing it signs';
const ON_IPHONE = new Set(['sender sends, Laura signs on her phone and the copy shows both signatures', IN_FILES, MARK]);
/* Archivos watching the sends also runs on a computer, where it is mostly looked at. */
const ON_COMPUTER = new Set([IN_FILES, IN_FILES_OTHER]);

test.beforeEach(({}, testInfo) => {
  const where = ON_COMPUTER.has(testInfo.title) ? ['mobile', 'iphone', 'chromium'] : ['mobile', 'iphone'];
  test.skip(!where.includes(testInfo.project.name), 'The send is tried on a phone (Android and iPhone), with who sends and who signs as two pages');
  test.skip(testInfo.project.name === 'iphone' && !ON_IPHONE.has(testInfo.title), 'On the iPhone only the whole signing on a phone runs');
});

/* The storage contract opened, filled and signed by the sender; the main button is then Enviar. */
async function signedByMe(page) {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page);
  await todayDate(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();
}

/* Sends the document to a name through the Enviar window; returns the link of the signer. */
async function sendTo(page, name) {
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Enviar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByLabel('Quién firma').fill(name);
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  const link = dialog.getByLabel('Enlace para firmar');
  await expect(link).toHaveValue(/\/firmar\/#\S+/);
  const value = await link.inputValue();
  await dialog.getByRole('button', { name: /Cancelar|Cerrar|Listo/ }).first().click();
  return value;
}

/* Opens the link as who signs: a second page of the same browser, on the same fake API. */
async function openAsSigner(context, api, link) {
  const laura = await context.newPage();
  await api.serve(laura);
  await laura.goto(link);
  return laura;
}

/* Fills every blank, draws with a finger and presses Firmar; on a computer the link opens the app and she signs there. */
async function signAsSigner(laura) {
  await expect(laura.locator('#doc.on, #sgPad').first()).toBeVisible({ timeout: 15_000 });
  if (new URL(laura.url()).pathname.startsWith('/app/')) return signBackInApp(laura);
  const blanks = laura.locator('.sg-blank');
  const count = await blanks.count();
  for (let i = 0; i < count; i++) {
    await blanks.nth(i).click();
    await laura.locator('#sgEditIn').fill(`Dato ${i + 1}`);
    await laura.getByRole('button', { name: 'Listo', exact: true }).click();
  }
  const pad = await laura.locator('#sgPad canvas').boundingBox();
  await laura.mouse.move(pad.x + 20, pad.y + 20);
  await laura.mouse.down();
  await laura.mouse.move(pad.x + 120, pad.y + 60, { steps: 6 });
  await laura.mouse.move(pad.x + 60, pad.y + 30, { steps: 6 });
  await laura.mouse.up();
  await laura.getByRole('checkbox', { name: 'Acepto firmar este documento de forma electrónica' }).check();
  await laura.getByRole('button', { name: 'Firmar', exact: true }).click();
}

/* Makes the page of the sender look at the state of its send, as it does when the tab comes back. */
const lookAtTheSend = page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('sender sends, Laura signs on her phone and the copy shows both signatures', async ({ page, context, api }) => {
  await signedByMe(page);
  const { pageCount } = await readPdf(STORAGE);

  const post = () => api.callsTo('POST', '/api/sign-requests');
  expect(post()).toHaveLength(0);
  const link = await sendTo(page, 'Laura');
  expect(link).toMatch(/\/firmar\/#SIGNER-\d+$/);
  expect(post()).toHaveLength(1);
  expect(post()[0].body).toMatchObject({ signer_name: 'Laura', document_name: expect.stringMatching(/\S/) });
  expect(post()[0].body.spot).toMatchObject({ page: expect.any(Number) });
  expect(post()[0].headers['x-client-id']).toMatch(/\S/);
  await expect(page.getByRole('dialog')).toBeHidden(); // the nav button stays «Enviar» while the link waits (cdd819e)

  const laura = await openAsSigner(context, api, link);
  await expect(laura.getByText('te pide que firmes')).toBeVisible();
  await expect(laura.locator('.sheet').first()).toBeVisible();
  expect(laura.url()).toContain('/firmar/#SIGNER-');
  await signAsSigner(laura);
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
  expect(api.callsTo('POST', '/api/sign-requests/signer/sign')).toHaveLength(1);
  expect(api.callsTo('POST', '/api/sign-requests/signer/sign')[0].body.consent).toBe(true);
  // nothing of the link went in an address of the API
  expect(api.calls.filter(call => call.path.includes('SIGNER-'))).toEqual([]);
  await laura.close();

  await lookAtTheSend(page);
  await expect(page.getByText('Laura lo ha firmado', { exact: false }).first()).toBeVisible(); // the nav button goes back to «Enviar» and the chat says who signed (a422af5)
  await expect(page.getByText('Laura ha firmado. Ya están las dos firmas.')).toBeVisible();
  // the copy is the signed PDF as she signed it: the record is not a page of it
  await expect(thumbnails(page)).toHaveCount(pageCount);
  expect(api.callsTo('GET', '/api/sign-requests/sender/document')).toHaveLength(1);

  await page.getByRole('button', { name: 'Enviar', exact: true }).first().click(); // once signed, Enviar opens the record
  const record = page.getByRole('dialog');
  await expect(record.getByText('Registro de firma')).toBeVisible();
  await expect(record.getByText('Laura', { exact: false }).first()).toBeVisible();
  await expect(record.getByText('Huella del documento enviado')).toBeVisible();
  await expect(record.getByText('Huella del documento firmado')).toBeVisible();
  await expect(record.getByText('El registro se guarda aparte del documento firmado.')).toBeVisible();
});

test(MARK, async ({ page, context, api }) => {
  await signedByMe(page);
  const link = await sendTo(page, 'Laura');
  const laura = await openAsSigner(context, api, link);
  const mark = laura.getByRole('button', { name: 'Firma aquí', exact: true });
  await expect(mark).toBeVisible({ timeout: 15_000 });
  // a purple paper sticky note pointing at the line (1c827bd)
  const look = await mark.evaluate(el => { const c = getComputedStyle(el), n = getComputedStyle(el, '::before'); return { bg: n.backgroundImage.startsWith('linear-gradient'), cursor: c.cursor, note: n.clipPath.startsWith('polygon') }; });
  expect(look).toEqual({ bg: true, cursor: 'pointer', note: true });
  // a finger 20px above or below its middle still lands on it (44px of tap area)
  const hits = await mark.evaluate(el => {
    const r = el.getBoundingClientRect();
    return [-20, 0, 20].map(dy => document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2 + dy)?.closest('.sg-spot') === el);
  });
  expect(hits).toEqual([true, true, true]);
  // with nothing drawn it points her to the pad; with her signature drawn it signs
  const blanks = laura.locator('.sg-blank');
  for (let i = 0; i < await blanks.count(); i++) {
    await blanks.nth(i).click();
    await laura.locator('#sgEditIn').fill(`Dato ${i + 1}`);
    await laura.getByRole('button', { name: 'Listo', exact: true }).click();
  }
  await mark.click();
  await expect(laura.locator('#sgPad')).toHaveClass(/sg-ready/); // with nothing drawn the pad lights up, ready for her finger (a22707f)
  expect(api.callsTo('POST', '/api/sign-requests/signer/sign')).toHaveLength(0);
  const pad = await laura.locator('#sgPad canvas').boundingBox();
  await laura.mouse.move(pad.x + 20, pad.y + 20);
  await laura.mouse.down();
  await laura.mouse.move(pad.x + 120, pad.y + 60, { steps: 6 });
  await laura.mouse.up();
  await laura.getByRole('checkbox', { name: 'Acepto firmar este documento de forma electrónica' }).check();
  await mark.click();
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
  expect(api.callsTo('POST', '/api/sign-requests/signer/sign')).toHaveLength(1);
});

/* Goes to Archivos with the button of the top bar. */
async function toFiles(page) {
  await page.getByRole('button', { name: 'Archivos', exact: true }).click();
  await expect(page.locator('#start')).toBeVisible();
}

test(IN_FILES, async ({ page, context, api }) => {
  await signedByMe(page);
  const { pageCount } = await readPdf(STORAGE);
  const link = await sendTo(page, 'Laura');
  await toFiles(page);
  const state = page.locator('[data-open] .fst');
  await expect(state).toHaveText('Esperando a Laura');
  // on showing Archivos it already asked once
  await expect.poll(() => api.callsTo('GET', '/api/sign-requests/sender').length).toBeGreaterThan(0);

  const laura = await openAsSigner(context, api, link);
  await signAsSigner(laura);
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
  await laura.close();

  await lookAtTheSend(page);
  await expect(state).toHaveText('Firmado');
  await expect(page.locator('#start')).toBeVisible();
  expect(api.callsTo('GET', '/api/sign-requests/sender/document')).toHaveLength(1);
  // nothing waits any more: Archivos stops asking
  const asked = api.callsTo('GET', '/api/sign-requests/sender').length;
  await lookAtTheSend(page);
  await page.waitForTimeout(300);
  expect(api.callsTo('GET', '/api/sign-requests/sender')).toHaveLength(asked);

  await page.locator('[data-open]').filter({ has: page.locator('.fst') }).locator('.mini').click();
  await expect(thumbnails(page)).toHaveCount(pageCount);
  await page.getByRole('button', { name: 'Enviar', exact: true }).first().click(); // once signed, Enviar opens the record
  const record = page.getByRole('dialog');
  await expect(record.getByText('Registro de firma')).toBeVisible();
  await expect(record.getByText('Huella del documento firmado')).toBeVisible();
  // the record is downloaded apart, as its own PDF
  const download = page.waitForEvent('download');
  // dispatched: on CI's iPhone WebKit the button never counts as «stable» for a click (passes locally); the download is what is tested here
  await record.getByRole('button', { name: 'Descargar registro' }).dispatchEvent('click');
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/[ _]\(registro[ _]de[ _]firma\)\.pdf$/);
  const doc = await PDFDocument.load(readFileSync(await file.path()));
  expect(doc.getTitle()).toBe('Registro de firma');
  expect(doc.getPageCount()).toBe(1);
  expect(api.callsTo('GET', '/api/sign-requests/sender/document')).toHaveLength(1);
});

test(IN_FILES_OTHER, async ({ page, context, api }) => {
  await signedByMe(page);
  const { pageCount } = await readPdf(STORAGE);
  const link = await sendTo(page, 'Laura');
  await toFiles(page);
  await openPdf(page, CONTRACT);
  await toFiles(page);
  const state = page.locator('[data-open] .fst');
  await expect(state).toHaveText('Esperando a Laura');

  const laura = await openAsSigner(context, api, link);
  await signAsSigner(laura);
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
  await laura.close();

  await lookAtTheSend(page);
  await expect(state).toHaveText('Firmado');
  await page.locator('[data-open]').filter({ has: page.locator('.fst') }).locator('.mini').click();
  await expect(thumbnails(page)).toHaveCount(pageCount);
  await page.getByRole('button', { name: 'Enviar', exact: true }).first().click(); // once signed, Enviar opens the record (a422af5)
  await expect(page.getByRole('dialog').getByText('Registro de firma')).toBeVisible();
  expect(api.callsTo('GET', '/api/sign-requests/sender/document')).toHaveLength(1);
});

test('the ask box gets who signed and when, so «¿ha firmado Laura?» can be answered', async ({ page, context, api }) => {
  await signedByMe(page);
  const link = await sendTo(page, 'Laura');
  const laura = await openAsSigner(context, api, link);
  await signAsSigner(laura);
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
  await laura.close();
  await lookAtTheSend(page);
  await expect(page.getByText('Laura lo ha firmado', { exact: false }).first()).toBeVisible(); // the nav button goes back to «Enviar» and the chat says who signed (a422af5)

  api.replyAsk(answer('Sí, Laura firmó el documento.'));
  await askBox(page).fill('¿Ha firmado Laura?');
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  await expect(page.locator('.ask').getByText('Sí, Laura firmó el documento.').filter({ visible: true }).first()).toBeVisible(); // in the thread (the answer card is its hidden twin)
  const [call] = api.callsTo('POST', '/api/ask');
  const text = call.body.note;
  // with the pages, the state of this document's send as a note: to whom, when, and when she signed (the API puts it after the pages)
  expect(call.body.pages.length).toBeGreaterThan(0);
  expect(text).toMatch(/^Estado del envío a firmar de este documento/);
  expect(text).toMatch(/Enviado a Laura el \d{1,2} de \p{L}+ de \d{4}, a las \d{2}:\d{2}\./u);
  expect(text).toMatch(/Laura firmó el \d{1,2} de \p{L}+ de \d{4}, a las \d{2}:\d{2}\./u);
});

test('the signer page links the privacy policy', async ({ page, context, api }) => {
  await signedByMe(page);
  const link = await sendTo(page, 'Laura');
  const laura = await openAsSigner(context, api, link);
  const privacy = laura.getByRole('link', { name: 'Privacidad' });
  await expect(privacy).toBeVisible();
  await expect(privacy).toHaveAttribute('href', '/privacidad');
  await expect(laura.locator('.sheet').first()).toBeVisible();
  await expect(laura.getByRole('button', { name: 'Firmar', exact: true })).toBeVisible();
  // it sits in the fixed header: above the scrolling document and clear of the buttons
  const linkBox = await privacy.boundingBox();
  const bodyBox = await laura.locator('.sg-body').boundingBox();
  const signBox = await laura.getByRole('button', { name: 'Firmar', exact: true }).boundingBox();
  expect(linkBox.y + linkBox.height).toBeLessThanOrEqual(bodyBox.y + 1);
  expect(linkBox.y + linkBox.height).toBeLessThanOrEqual(signBox.y);
  expect(linkBox.x + linkBox.width).toBeLessThanOrEqual(laura.viewportSize().width);
});

test('declining with a reason shows on the sender copy', async ({ page, context, api }) => {
  await signedByMe(page);
  const link = await sendTo(page, 'Laura');

  const laura = await openAsSigner(context, api, link);
  await laura.getByRole('button', { name: 'No firmar' }).click();
  await laura.getByLabel('¿Por qué no lo firmas?').fill('El importe no es el acordado');
  await laura.getByRole('button', { name: 'Enviar respuesta' }).click();
  await expect(laura.getByText('Respuesta enviada')).toBeVisible();
  expect(api.callsTo('POST', '/api/sign-requests/signer/decline')[0].body).toEqual({ reason: 'El importe no es el acordado' });
  await laura.close();

  await lookAtTheSend(page);
  await expect(page.getByText('Laura no va a firmar: «El importe no es el acordado»')).toBeVisible();
  // sending again is offered from the toast and from the main button
  await expect(page.getByRole('button', { name: 'Enviar de nuevo', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'No firmado · Enviar de nuevo', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar a Laura', exact: true })).toHaveCount(0);

  // the card of the file in Archivos says it was not signed
  await page.getByRole('button', { name: 'Archivos' }).click();
  await expect(page.locator('[data-open] .fst')).toHaveText('No firmado');
});

test('after a refusal Enviar says «No firmado · Enviar de nuevo»', async ({ page, context, api }) => {
  await signedByMe(page);
  const link = await sendTo(page, 'Laura');
  const laura = await openAsSigner(context, api, link);
  await laura.getByRole('button', { name: 'No firmar' }).click();
  await laura.getByRole('button', { name: 'Enviar respuesta' }).click();
  await expect(laura.getByText('Respuesta enviada')).toBeVisible();
  await lookAtTheSend(page);
  await expect(page.getByText('Laura no va a firmar')).toBeVisible();
  const main = page.getByRole('button', { name: 'No firmado · Enviar de nuevo', exact: true });
  await expect(main).toBeVisible();
  await expect(page.getByRole('button', { name: 'Enviar a Laura', exact: true })).toHaveCount(0);
  await main.click();
  await expect(page.getByRole('dialog').getByLabel('Quién firma')).toHaveValue('Laura');
});

test('an unknown link shows a clear message', async ({ page, api }) => {
  await page.goto('/firmar/#NO-EXISTE');
  await expect(page.getByText('Este enlace no existe o ha caducado.')).toBeVisible();
  await expect(page.locator('.sheet')).toHaveCount(0);
  expect(api.callsTo('GET', '/api/sign-requests/signer/document')).toHaveLength(0);
});

test('a link past its deadline shows the same message and no document', async ({ page, context, api }) => {
  await signedByMe(page);
  const link = await sendTo(page, 'Laura');
  api.signRequests.expire(link.split('#')[1]);

  const laura = await openAsSigner(context, api, link);
  await expect(laura.getByText('Este enlace no existe o ha caducado.')).toBeVisible();
  await expect(laura.locator('.sheet')).toHaveCount(0);
});

test('a document already answered says so and shows no document', async ({ page, context, api }) => {
  await signedByMe(page);
  const link = await sendTo(page, 'Laura');
  const first = await openAsSigner(context, api, link);
  await first.getByRole('button', { name: 'No firmar' }).click();
  await first.getByRole('button', { name: 'Enviar respuesta' }).click();
  await expect(first.getByText('Respuesta enviada')).toBeVisible();

  const second = await openAsSigner(context, api, link);
  await expect(second.getByText('Este documento ya está respondido.')).toBeVisible();
  await expect(second.locator('.sheet')).toHaveCount(0);
});

test('the page of who signs runs under the CSP of Netlify without errors', async ({ page, context, api }) => {
  await signedByMe(page);
  const link = await sendTo(page, 'Laura');
  const toml = (await import('node:fs')).readFileSync(new URL('../../netlify.toml', import.meta.url), 'utf8');
  const csp = toml.match(/Content-Security-Policy = "([^"]+)"/)[1];

  const laura = await context.newPage();
  await api.serve(laura);
  // vite preview sends no headers: the policy of netlify.toml is put on the page, with the API of the test as its origin
  await laura.route(url => url.pathname.startsWith('/firmar/'), async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': csp.replace('https://clipito-lite-api.onrender.com', 'http://localhost:4173') } });
  });
  const problems = [];
  laura.on('console', message => { if (['error', 'warning'].includes(message.type())) problems.push(message.text()); });
  laura.on('pageerror', error => problems.push(error.message));
  await laura.goto(link);
  await expect(laura.locator('.sheet').first()).toBeVisible();
  await signAsSigner(laura);
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
  expect(problems.filter(text => !/Failed to load resource.*404/i.test(text))).toEqual([]);
});
