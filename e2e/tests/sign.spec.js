import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT, FUNNY } from '../fixtures/samples.js';
import { DETAILS, askBox, fillFirstTime, openApp, openPdf, pressMain } from '../fixtures/app.js';

/* Clicks the page at a fraction of its size, so the same test works on a desktop and on a phone. */
async function clickOnPage(page, index, at) {
  const sheet = page.locator('#pages .sheet').nth(index);
  const box = await sheet.boundingBox();
  await sheet.click({ position: { x: box.width * at.x, y: box.height * at.y } });
}

test('Firmar por mí puts the signature on the page', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
  await fillFirstTime(page);

  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await expect(dialog.getByLabel('Tu nombre')).toHaveValue(DETAILS.Nombre);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: 'Quitar' })).toBeVisible();
  await expect(page.locator('#pages .pl-sig').getByText(DETAILS.Nombre)).toBeVisible();
  await expect(page.getByText('Firmado', { exact: true })).toBeVisible();
});

test('the typed signature is drawn with Allura served from the own origin', async ({ page }) => {
  const hosts = new Set();
  page.on('request', request => { hosts.add(new URL(request.url()).hostname); });
  await openApp(page);
  await openPdf(page, CONTRACT);
  await fillFirstTime(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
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
    .toEqual(['Firma', 'Iniciales', 'Firma digital', 'Sello de empresa', 'Texto', 'Fecha', 'Marca']);
  await page.getByRole('menuitem', { name: 'Fecha' }).click();
  await expect(page.getByText(/(Haz clic|Toca) donde va la fecha/)).toBeVisible();
  await clickOnPage(page, 0, { x: 0.3, y: 0.5 });

  await expect(page.locator('#pages .pl-date')).toHaveText(/^\d{1,2} de \p{L}+ de \d{4}$/u);
  await expect(page.getByText('Añadido')).toBeVisible();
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
const side = (page, name) => page.locator('.toast').getByRole('button', { name, exact: true });
const signatureLeft = async page => parseFloat(await page.locator('#pages .pl-sig').first().evaluate(el => el.style.left));

/* Firmar por mí from the ask box («fírmalo», planned by the rules), so it runs before Rellenar por mí writes any details. */
async function askToSign(page, api) {
  api.replyAsk({ status: 200, body: { blocked: false, message: null, tool_calls: [{ name: 'sign', input: {} }], route: 'rules' } });
  await askBox(page).fill('fírmalo');
  await page.getByRole('button', { name: 'Enviar petición' }).click();
}

test('without details that decide the side, Firmar por mí asks it with the roles of the document and signs on the one chosen', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await askToSign(page, api);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await dialog.getByLabel('Tu nombre').fill(DETAILS.Nombre);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();

  await expect(page.locator('.toast')).toContainText('¿Firmas como arrendadora o como arrendatario?');
  await expect(page.locator('.toast button')).toHaveText(['arrendadora', 'arrendatario']);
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
  await expect(page.locator('.toast')).not.toContainText('¿Firmas');
  expect(await signatureLeft(page)).toBeLessThan(50);
});

test('with the details filled on the tenant\'s side, Firmar por mí signs there without asking', async ({ page }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(page.locator('.toast button', { hasText: 'arrendadora' })).toHaveCount(0);
  expect(await signatureLeft(page)).toBeGreaterThan(50); // «Fdo. El arrendatario» is the right column
});
