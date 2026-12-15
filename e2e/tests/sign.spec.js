import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { DETAILS, fillFirstTime, openApp, openPdf, pressMain } from '../fixtures/app.js';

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
  await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(
    ['Firma', 'Iniciales', 'Firma digital', 'Sello de empresa', 'Texto', 'Fecha', 'Marca']);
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
