import { writeFileSync } from 'node:fs';
import { PDFArray, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT, DEMO, FUNNY } from '../fixtures/samples.js';
import { DETAILS, askBox, askWhenFree, detailAsk, downloadPdf, answerInChat, fillFirstTime, openApp, openPdf, pressMain, sideQuestion, drawSignature } from '../fixtures/app.js';

/* Clicks the page at a fraction of its size, so the same test works on a desktop and on a phone. */
async function clickOnPage(page, index, at) {
  const sheet = page.locator('#pages .sheet').nth(index);
  const box = await sheet.boundingBox();
  await sheet.click({ position: { x: box.width * at.x, y: box.height * at.y } });
}

/* The tabs of «Tu firma»: Dibujar first and open, then Escribir (#196). */
async function expectDrawFirst(dialog) {
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  const tabs = dialog.getByRole('tablist').getByRole('button');
  await expect(tabs.nth(0)).toHaveText('Dibujar');
  await expect(tabs.nth(1)).toHaveText('Escribir');
  await expect(dialog.locator('.seg3 .on')).toHaveText('Dibujar');
  await expect(dialog.getByLabel('Tu nombre')).toHaveCount(0); // nothing typed for the person
}

test('a fresh Firmar por mí opens Tu firma on Dibujar and places the drawn signature', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
  await fillFirstTime(page);
  await expect(page.locator('#pages .signprev')).toHaveCount(0); // nothing saved: no preview with a typed name

  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await expectDrawFirst(dialog);
  await expect(dialog.getByRole('button', { name: 'Firmar', exact: true })).toBeDisabled(); // nothing drawn yet
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Quitar' })).toBeVisible();
  await expect(page.locator('#pages .pl-sig img')).toBeVisible();
  await expect(page.locator('#pages .pl-sig')).not.toContainText(DETAILS.Nombre);
  await expect(page.getByText('Firmado', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('clipito.signing')).signature.png)).toMatch(/^data:image\/png;base64,/);
});

test('the + menu Firma opens Tu firma on Dibujar, and Guardar lets the drawn signature be placed', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.getByRole('menuitem', { name: 'Firma', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expectDrawFirst(dialog);
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toBeHidden();
  await clickOnPage(page, 0, { x: 0.4, y: 0.5 });
  await expect(page.locator('#pages .pl-sig img')).toBeVisible();
});

test('a typed signature saved before #196 is still used, without the window', async ({ page }) => {
  await page.addInitScript(() => { if (!localStorage.getItem('clipito.signing')) localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Laura Martín', png: null, ink: '#1f2a6b' } })); });
  await openApp(page);
  await openPdf(page, CONTRACT);
  await fillFirstTime(page);
  await pressMain(page, 'Firmar por mí', () => expect(page.locator('#pages .pl-sig')).toHaveCount(1, { timeout: 2000 }));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#pages .pl-sig').getByText('Laura Martín', { exact: true })).toBeVisible();
});

test('the typed signature, chosen in Escribir, is drawn with Allura served from the own origin', async ({ page }) => {
  const hosts = new Set();
  page.on('request', request => { hosts.add(new URL(request.url()).hostname); });
  await openApp(page);
  await openPdf(page, CONTRACT);
  await fillFirstTime(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByRole('button', { name: 'Escribir', exact: true }).click();
  await expect(dialog.getByLabel('Tu nombre')).toHaveValue(DETAILS.Nombre);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(page.locator('#pages .pl-sig').getByText(DETAILS.Nombre)).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.fonts.load('16px Allura').then(faces => faces.length > 0))).toBe(true);
  expect(await page.evaluate(() => document.fonts.check('16px Allura'))).toBe(true);
  expect(await page.evaluate(() => [...document.fonts].some(face => face.family.replace(/"/g, '') === 'Allura' && face.status === 'loaded'))).toBe(true);
  expect([...hosts]).not.toContain('fonts.gstatic.com');
});

test('the + menu adds a date to the page where the person clicks', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);

  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  // the names, without the letter of each row (plus-keys.spec.js)
  expect(await page.getByRole('menu').getByRole('menuitem').evaluateAll(items => items.map(item => [...item.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim())))
    .toEqual(['Firma', 'Iniciales', 'Firma digital', 'Sello de empresa', 'Texto', 'Fecha', 'Marca', 'Dibujar', 'Resaltar', 'Tapar', 'Tachar']);
  await page.getByRole('menuitem', { name: 'Fecha' }).click();
  await expect(page.getByText(/^(Fecha · Esc para terminar|Toca donde va la fecha)$/)).toBeVisible();
  await clickOnPage(page, 0, { x: 0.3, y: 0.5 });

  await expect(page.locator('#pages .pl-date')).toHaveText(/^\d{1,2} de \p{L}+ de \d{4}$/u);
  // the row stays on for another date (#213)
  await expect(page.getByText(/^(Fecha · Esc para terminar|Toca donde va la fecha)$/)).toBeVisible();
});

test('the + menu adds a mark to the page', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);

  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.getByRole('menuitem', { name: 'Marca' }).click();
  await clickOnPage(page, 0, { x: 0.3, y: 0.5 });

  await expect(page.locator('#pages .pl-check')).toBeVisible();
});

/* The storage contract names «Fdo. La arrendadora» and «Fdo. El arrendatario». */
const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));
const side = (page, name) => page.locator('.convo-ask').getByRole('button', { name, exact: true });
const signatureLeft = async page => parseFloat(await page.locator('#pages .pl-sig').first().evaluate(el => el.style.left));

/* Firmar por mí from the ask box («fírmalo», planned by the rules), so it runs before Rellenar por mí writes any details. */
async function askToSign(page, api) {
  api.replyAsk({ status: 200, body: { blocked: false, message: null, tool_calls: [{ name: 'sign', input: {} }], route: 'rules' } });
  await askWhenFree(page, api, 'fírmalo');
}

test('without details that decide the side, Firmar por mí asks it with the roles of the document and signs on the one chosen', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await askToSign(page, api);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();

  await expect(page.locator('.convo-ask')).toContainText('¿Firmas como arrendadora o como arrendatario?');
  await expect(page.locator('.convo-chips button')).toHaveText(['arrendadora', 'arrendatario']);
  await expect(page.locator('#pages .signprev')).toHaveCount(2);
  await expect(page.locator('#pages .pl-sig')).toHaveCount(0);
  await side(page, 'arrendadora').click();

  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(page.locator('#pages .signprev')).toHaveCount(0);
  expect(await signatureLeft(page)).toBeLessThan(50); // «Fdo. La arrendadora» is the left column

  // the side stays for the document: after undo, «fírmalo» signs there without asking
  await page.keyboard.press('ControlOrMeta+z');
  await expect(page.locator('#pages .pl-sig')).toHaveCount(0);
  await askToSign(page, api);
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(sideQuestion(page)).toHaveCount(0); // the chat goes on to its next step («¿Relleno lo que falta?»), not the side
  expect(await signatureLeft(page)).toBeLessThan(50);
});

/* Firmar por mí with the signature window the first time; returns once the signature is on the page or the question shows. */
async function signFirstTime(page) {
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();
}

test('Rellenar por mí asks the side before writing, and Firmar por mí signs on that side without asking again', async ({ page }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  const fillQuestion = sideQuestion(page, 'Rellenas');
  await pressMain(page, 'Rellenar por mí', () => expect(fillQuestion).toBeVisible({ timeout: 2000 }));
  await expect(fillQuestion).toContainText('¿Rellenas como arrendadora o como arrendatario?');
  await expect(fillQuestion.getByRole('button')).toHaveText(['arrendadora', 'arrendatario']);
  await expect(page.locator('#pages .fillspot')).toHaveCount(0); // nothing is written before the answer
  await fillQuestion.getByRole('button', { name: 'arrendatario', exact: true }).click();
  await answerInChat(page);
  await expect(page.locator('#pages .fillspot', { hasText: DETAILS.Nombre })).toHaveCount(1);

  await signFirstTime(page);
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(sideQuestion(page)).toHaveCount(0);
  expect(await signatureLeft(page)).toBeGreaterThan(50); // «Fdo. El arrendatario» is the right column
});

test('answering the other side leaves that party\'s blanks empty, not missing, and signs on its line', async ({ page }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  const fillQuestion = sideQuestion(page, 'Rellenas');
  await pressMain(page, 'Rellenar por mí', () => expect(fillQuestion).toBeVisible({ timeout: 2000 }));
  await fillQuestion.getByRole('button', { name: 'arrendadora', exact: true }).click();
  // the landlord has no blanks of hers: no details are asked, only the date of the shared «En Valladolid, a ____» line
  await expect(detailAsk(page)).toContainText('¿Pongo la fecha de hoy?');
  await detailAsk(page).getByRole('button', { name: 'Sí', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Firmar por mí', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('#pages .fillspot.missing')).toHaveCount(0);
  await expect(page.locator('#pages .fillspot', { hasText: DETAILS.Nombre })).toHaveCount(0);

  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(sideQuestion(page)).toHaveCount(0);
  expect(await signatureLeft(page)).toBeLessThan(50); // «Fdo. La arrendadora»
});

/* Every way the side question ends takes its previews away; a preview is never an element of the page. */
const CLOSINGS = {
  Esc: page => page.keyboard.press('Escape'),
  'Deshacer': page => page.keyboard.press('ControlOrMeta+z'),
  'a request from the ask box': async (page, api) => {
    api.replyAsk({ status: 200, body: { blocked: false, message: null, tool_calls: [{ name: 'answer', input: { text: 'Es un contrato.' } }], route: 'rules' } });
    await askBox(page).fill('¿Qué es esto?');
    await askBox(page).press('Enter');
  },
  'going back to Archivos': page => page.getByRole('button', { name: 'Archivos' }).click(),
};
for (const [how, close] of Object.entries(CLOSINGS)) {
  test(`${how} closes the side question and leaves no preview behind`, async ({ page, api }) => {
    await openApp(page);
    await openPdf(page, STORAGE);
    await askToSign(page, api);
    const dialog = page.getByRole('dialog');
    await drawSignature(page);
    await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
    await expect(sideQuestion(page)).toHaveCount(1);
    await expect(page.locator('#pages .signprev')).toHaveCount(2);
    await close(page, api);
    await expect(sideQuestion(page)).toHaveCount(0);
    await expect(page.locator('.signprev')).toHaveCount(0);
    await expect(page.locator('#pages .pl')).toHaveCount(0);
    if (how === 'going back to Archivos') {
      await page.locator('[data-open]').first().click(); // the document again: still nothing
      await expect(page.locator('#pages .sheet')).toHaveCount(3);
      await expect(page.locator('.signprev')).toHaveCount(0);
      await expect(sideQuestion(page)).toHaveCount(0);
    }
  });
}

/* A question in the chat waits for its answer: a click elsewhere on the page neither closes it nor adds anything there. */
test('a click outside the side question keeps it and its previews, and adds nothing to the page', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await askToSign(page, api);
  const dialog = page.getByRole('dialog');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(sideQuestion(page)).toHaveCount(1);
  await expect(page.locator('#pages .signprev')).toHaveCount(2);
  // on the page, above the previews (they scrolled into view), where nothing else is
  const sheet = await page.locator('#pages .sheet').last().boundingBox();
  const preview = await page.locator('#pages .signprev').first().boundingBox();
  await page.mouse.click(sheet.x + sheet.width * 0.5, preview.y - 0.12 * sheet.height);
  await page.waitForTimeout(300);
  await expect(sideQuestion(page)).toHaveCount(1);
  await expect(page.locator('#pages .signprev')).toHaveCount(2);
  await expect(page.locator('#pages .pl')).toHaveCount(0);
  // the question still answers
  await side(page, 'arrendatario').click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(page.locator('#pages .signprev')).toHaveCount(0);
});

test('a deleted signature leaves no lighter copy on the page, and a preview never reaches the download', async ({ page }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page, DETAILS, { side: 'arrendatario' });
  // one clear site and a saved signature to come: the preview shows only before the first signature
  await signFirstTime(page);
  const signature = page.locator('#pages .pl-sig');
  await expect(signature).toHaveCount(1);
  await page.keyboard.press('Delete');
  await expect(signature).toHaveCount(0);
  await page.waitForTimeout(300);
  await expect(page.locator('#pages .signprev')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(signature).toHaveCount(1);
  await page.keyboard.press('ControlOrMeta+z');
  await expect(signature).toHaveCount(0);
  await page.waitForTimeout(1000); // also lets the document be saved in this browser
  await expect(page.locator('#pages .signprev')).toHaveCount(0);
  // after a reload the document comes back from Archivos, and the preview stays away
  await page.reload();
  await page.locator('[data-open]').first().click();
  await expect(page.locator('#pages .sheet')).toHaveCount(3);
  await page.waitForTimeout(500);
  await expect(page.locator('#pages .signprev')).toHaveCount(0);
  const { pdf } = await downloadPdf(page);
  const images = pdf.getPages().flatMap(p => p.node.Resources()?.lookup?.(PDFName.of('XObject'))?.keys?.() ?? []);
  expect(images).toHaveLength(0); // no signature, not even the preview's
});

/* #190: a click on a signature site signs there; a click elsewhere adds nothing (a text comes only from + › Texto). */
const LEASE = DEMO.find(path => path.endsWith('01-contrato-alquiler-habitacion.pdf'));
const SAVED = { signature: { text: 'Laura Martín Ruiz', png: null, ink: '#1f2a6b' } };

/* The room under «Fdo. El arrendatario», between the label and its line of underscores, as a point on screen; and that line's box. */
async function tenantSite(page) {
  const sheet = page.locator('#pages .sheet').nth(1);
  const label = sheet.locator('.pdftext span').filter({ hasText: /^Fdo\. El arrendatario$/ });
  await label.scrollIntoViewIfNeeded();
  const l = await label.boundingBox();
  const rules = sheet.locator('.pdftext span').filter({ hasText: /^_{10,}$/ });
  const boxes = await Promise.all((await rules.all()).map(r => r.boundingBox()));
  const rule = boxes.sort((a, b) => Math.abs(a.x - l.x) - Math.abs(b.x - l.x))[0];
  return { at: { x: l.x + l.width / 2, y: (l.y + l.height + rule.y) / 2 }, rule };
}

/* Brings the page of the signatures into view and waits for its text. */
async function sitesRead(page) {
  const sheet = page.locator('#pages .sheet').nth(1);
  await sheet.scrollIntoViewIfNeeded();
  await expect(sheet.locator('.pdftext span').filter({ hasText: /^Fdo\. El arrendatario$/ })).toHaveCount(1, { timeout: 15_000 });
}

test('a click under «Fdo. El arrendatario» puts the saved signature on its line, in one undo step; a click elsewhere adds nothing', async ({ page }) => {
  await page.addInitScript(saved => localStorage.setItem('clipito.signing', JSON.stringify(saved)), SAVED);
  await openApp(page);
  await openPdf(page, LEASE);
  await sitesRead(page);
  let { at, rule } = await tenantSite(page);
  await expect(async () => {
    ({ at, rule } = await tenantSite(page)); // measured on each try: WebKit can still be moving the page
    await page.mouse.click(at.x, at.y);
    await expect(page.locator('#pages .pl-sig')).toHaveCount(1, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await expect(page.locator('#pages .pltext')).toHaveCount(0);
  const sig = await page.locator('#pages .pl-sig').boundingBox();
  // fitted to the line as Firmar por mí fits it: centred over it, its foot on it
  expect(Math.abs(sig.x + sig.width / 2 - (rule.x + rule.width / 2))).toBeLessThan(rule.width / 4);
  expect(sig.y + sig.height).toBeGreaterThan(rule.y - 12);
  expect(sig.y + sig.height).toBeLessThan(rule.y + rule.height + 6);

  // one Deshacer takes it away
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(0);

  // far from any site: nothing at all, no text and no signature (once the «Deshecho · Rehacer» notice is gone: on a phone it floats over that part of the page)
  await expect(page.locator('.toast')).toHaveCount(0, { timeout: 10_000 });
  const box = await page.locator('#pages .sheet').nth(1).boundingBox();
  await page.mouse.click(box.x + box.width * 0.2, rule.y + rule.height + 60);
  await page.waitForTimeout(300);
  await expect(page.locator('#pages .pl')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('without a saved signature, a click on the site opens the signature window and signs there', async ({ page }) => {
  await openApp(page);
  await openPdf(page, LEASE);
  await sitesRead(page);
  let { at, rule } = await tenantSite(page);
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    ({ at, rule } = await tenantSite(page)); // measured on each try: WebKit can still be moving the page
    await page.mouse.click(at.x, at.y);
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await expect(page.locator('#pages .pltext')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Escribir', exact: true }).click(); // it opens on Dibujar (#196)
  await dialog.getByLabel('Tu nombre').fill('Laura Martín Ruiz');
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  const sig = await page.locator('#pages .pl-sig').boundingBox();
  expect(Math.abs(sig.x + sig.width / 2 - (rule.x + rule.width / 2))).toBeLessThan(rule.width / 4);
});

test('a click on the line of underscores signs too, and settles the side: the other party\'s site then says whose it is, with no empty text', async ({ page }) => {
  await page.addInitScript(saved => localStorage.setItem('clipito.signing', JSON.stringify(saved)), SAVED);
  await openApp(page);
  await openPdf(page, LEASE);
  await sitesRead(page);
  const sheet = page.locator('#pages .sheet').nth(1);
  const underscores = sheet.locator('.pdftext span').filter({ hasText: /^_{10,}$/ }).first();
  let landlord;
  await expect(async () => {
    // measured again on each try: WebKit can still be moving the page when the sites are read
    await underscores.scrollIntoViewIfNeeded();
    landlord = await underscores.boundingBox();
    await page.mouse.click(landlord.x + landlord.width / 2, landlord.y + landlord.height / 2);
    await expect(page.locator('#pages .pl-sig')).toHaveCount(1, { timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  const sig = await page.locator('#pages .pl-sig').boundingBox();
  expect(Math.abs(sig.x + sig.width / 2 - (landlord.x + landlord.width / 2))).toBeLessThan(landlord.width / 4);
  await expect(sideQuestion(page)).toHaveCount(0);

  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(0);
  const { at } = await tenantSite(page);
  await page.mouse.click(at.x, at.y);
  const note = page.locator('.toast').filter({ hasText: 'Aquí firma el arrendatario' });
  await expect(note).toBeVisible();
  await expect(note.getByRole('button', { name: 'Enviar para que firme' })).toBeVisible();
  await expect(page.locator('#pages .pltext')).toHaveCount(0);
  await expect(page.locator('#pages .pl-sig')).toHaveCount(0);

  // with a text open, one click on your own site signs at once; on a phone the note sits over the room under the line, so the page moves up first
  await sheet.evaluate(el => { let p = el.parentElement; while (p && p.scrollHeight <= p.clientHeight) p = p.parentElement; (p || document.scrollingElement).scrollBy(0, 160); });
  await page.waitForTimeout(100);
  const line = await sheet.locator('.pdftext span').filter({ hasText: /^_{10,}$/ }).first().boundingBox();
  const box = await sheet.boundingBox();
  await page.mouse.click(box.x + box.width * 0.2, line.y + line.height + 60);
  await page.waitForTimeout(300);
  await expect(page.locator('#pages .pl')).toHaveCount(0); // a click on an empty spot adds nothing
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.getByRole('menuitem', { name: 'Texto' }).click();
  await page.mouse.click(box.x + box.width * 0.2, line.y + line.height + 60);
  await expect(page.locator('#pages .pltext')).toHaveCount(1);
  await page.mouse.click(line.x + line.width / 2, line.y + line.height / 2);
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(page.locator('#pages .pltext')).toHaveCount(0);
});

/* The strings a page writes, literal and hex, as Latin-1: enough to tell whether a text reached the file. */
function pageStrings(pdf) {
  const out = [];
  for (const page of pdf.getPages()) {
    const contents = page.node.Contents();
    const streams = contents instanceof PDFArray ? contents.asArray().map(ref => pdf.context.lookup(ref)) : [contents];
    for (const stream of streams) {
      if (!(stream instanceof PDFRawStream)) continue;
      const ops = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
      for (const m of ops.matchAll(/\(((?:\\.|[^\\)])*)\)|<([0-9A-Fa-f\s]+)>/g)) out.push(m[1] ?? Buffer.from(m[2].replace(/\s/g, ''), 'hex').toString('latin1'));
    }
  }
  return out.join(' ');
}

test('every signature preview carries the «Firma aquí» flag, pressing it signs, and the flag never reaches the download', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await askToSign(page, api);
  const dialog = page.getByRole('dialog');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  // the side question: a flag on each preview
  await expect(page.locator('#pages .signprev')).toHaveCount(2);
  await expect(page.locator('#pages .signprev .signtab')).toHaveText(['Firma aquí', 'Firma aquí']);
  // each preview is named by its side (#242)
  const names = await page.locator('#pages .signprev').evaluateAll(bs => bs.map(b => b.getAttribute('aria-label')).sort());
  expect(names).toEqual(['Firma aquí: arrendadora', 'Firma aquí: arrendatario']);
  await page.locator('#pages .signprev .signtab').last().click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(page.locator('.signtab')).toHaveCount(0);
  expect(await signatureLeft(page)).toBeGreaterThan(50);

  // with the signature saved, another document shows its one clear site as a preview, with its flag, until it is signed
  await page.getByRole('button', { name: 'Archivos' }).click();
  const contract = DEMO.find(path => path.endsWith('01-contrato-alquiler-habitacion.pdf'));
  await openPdf(page, contract);
  const { Nombre, 'DNI / NIE': dni, Domicilio } = DETAILS; // the three details it asks for
  await fillFirstTime(page, { Nombre, 'DNI / NIE': dni, Domicilio }, { side: 'arrendatari[oa]' });
  const flag = page.locator('#pages .signprev .signtab');
  await expect(flag).toHaveCount(1);
  await expect(flag).toBeVisible();
  await expect(flag).toHaveText('Firma aquí');
  // a button, not a label: a purple paper sticky note (a gradient of the accent), dark ink text, no pen icon, a hand cursor
  const look = await flag.evaluate(el => {
    const c = getComputedStyle(el), pen = el.querySelector('svg');
    return { bg: getComputedStyle(el, '::before').backgroundImage, fg: c.color, cursor: c.cursor, pen: Boolean(pen && getComputedStyle(pen).display !== 'none') };
  });
  expect(look).toEqual({ bg: 'linear-gradient(rgb(185, 179, 255) 0%, rgb(164, 156, 247) 100%)', fg: 'rgb(31, 26, 92)', cursor: 'pointer', pen: false });
  await expect(page.locator('#rail .signtab')).toHaveCount(0); // the thumbnails draw the PDF, never the preview

  const { pdf } = await downloadPdf(page);
  const written = pageStrings(pdf);
  expect(written).toContain(DETAILS.Nombre); // what was filled is read, so the check below can see a text
  expect(written).not.toContain('Firma aqu');
  expect(written).not.toContain('Sign here');
  const images = pdf.getPages().flatMap(p => p.node.Resources()?.lookup?.(PDFName.of('XObject'))?.keys?.() ?? []);
  expect(images).toHaveLength(0); // nor the preview's signature

  // from the keyboard: Tab reaches it and Enter signs there
  await page.locator('#pages .signprev').focus();
  await expect(page.locator('#pages .signprev')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(page.locator('.signtab')).toHaveCount(0);
});

/* A letter with blanks and no place to sign: Firmar por mí asks to tap where the signature goes. */
async function letterWithoutSite(path) {
  const pdf = await PDFDocument.create();
  const sheet = pdf.addPage([595, 842]);
  ['CARTA DE PRUEBA', 'Nombre: ______________________________', 'DNI: ____________________', 'Domicilio: ______________________________________', 'Texto de la carta, sin sitio para firmar.']
    .forEach((line, i) => sheet.drawText(line, { x: 60, y: 760 - i * 34, size: 12 }));
  writeFileSync(path, await pdf.save());
  return path;
}

test('asked to tap where the signature goes, the chat leaves the page in view and a tap in its middle signs', async ({ page, isMobile }, testInfo) => {
  await openApp(page);
  await openPdf(page, await letterWithoutSite(testInfo.outputPath('carta.pdf')));
  await fillFirstTime(page);
  await page.getByRole('button', { name: /^Firmar( por mí)?$/ }).first().click();
  await drawSignature(page, { press: true });
  await expect(page.locator('.toast').filter({ hasText: /donde va tu firma/ })).toBeVisible();
  if (isMobile) {
    // of the part of the page inside the window, how much can be tapped
    await expect.poll(() => page.locator('#pages .sheet').first().evaluate(el => {
      const r = el.getBoundingClientRect(), top = Math.max(r.top, 0), bottom = Math.min(r.bottom, innerHeight);
      let free = 0, all = 0;
      for (let y = top + 5; y < bottom; y += 12) for (let x = r.left + 5; x < Math.min(r.right, innerWidth); x += 12) { all += 1; if (document.elementFromPoint(x, y)?.closest('#pages')) free += 1; }
      return free / all;
    })).toBeGreaterThan(0.6);
  }
  const { width, height } = page.viewportSize();
  await page.mouse.click(width / 2, height / 2);
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
});
