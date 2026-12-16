import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { drawSignature, openApp, openPdf } from '../fixtures/app.js';

/* #213: a row of the + menu stays on after a click, like a stamp, until Esc, its letter again, the +, another row,
   a click on a placed item, a dialog or another document. Firma digital and Texto still end after one click. */

async function clickOnPage(page, at) {
  const sheet = page.locator('#pages .sheet').first();
  const box = await sheet.boundingBox();
  await sheet.click({ position: { x: box.width * at.x, y: box.height * at.y } });
}
const placing = page => page.evaluate(() => document.body.classList.contains('placing'));
const status = (page, isMobile, label, name) => page.locator('.toast').filter({ hasText: isMobile ? `Toca donde va ${name}` : `${label} · Esc para terminar` });
const SPOTS = [{ x: 0.3, y: 0.3 }, { x: 0.3, y: 0.5 }, { x: 0.3, y: 0.7 }];

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
});

test('one pick of Firma places three signatures with three clicks; each is its own undo step', async ({ page, isMobile }) => {
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.getByRole('menuitem', { name: 'Firma', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await drawSignature(page, { press: true });
  await expect(dialog).toBeHidden();

  await expect(status(page, isMobile, 'Firma', 'tu firma')).toBeVisible();
  for (const [n, at] of SPOTS.entries()) {
    await clickOnPage(page, at);
    await expect(page.locator('#pages .pl-sig')).toHaveCount(n + 1);
  }
  expect(await placing(page)).toBe(true);
  await expect(status(page, isMobile, 'Firma', 'tu firma')).toBeVisible();

  if (isMobile) await page.locator('.toast').getByRole('button', { name: 'Listo' }).click();
  else {
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('#pages .pl-sig')).toHaveCount(2);
    await page.keyboard.press('Escape');
  }
  await expect.poll(() => placing(page)).toBe(false);
  await expect(page.locator('.toast').filter({ hasText: /Esc para terminar|donde va tu firma/ })).toHaveCount(0);
});

test.describe('with a keyboard', () => {
  test.skip(({ isMobile }) => isMobile, 'letters and Esc need a keyboard');
  // the letters work with the + menu open or the focus on + (#240), and while a row stays on (#213)
  test.beforeEach(async ({ page }) => { await page.getByRole('button', { name: 'Añadir a la página' }).focus(); });

  test('the letter of a row turns it on and, pressed again, off', async ({ page }) => {
    await page.keyboard.press('h');
    await expect.poll(() => placing(page)).toBe(true);
    await expect(status(page, false, 'Fecha', 'la fecha')).toBeVisible();
    await clickOnPage(page, SPOTS[0]);
    await clickOnPage(page, SPOTS[1]);
    await expect(page.locator('#pages .pl-date')).toHaveCount(2);
    await page.keyboard.press('h');
    await expect.poll(() => placing(page)).toBe(false);
    await expect(status(page, false, 'Fecha', 'la fecha')).toHaveCount(0);
    await clickOnPage(page, SPOTS[2]);
    await expect(page.locator('#pages .pl-date')).toHaveCount(2);
  });

  test('another row, the + or a click on a placed item ends it', async ({ page }) => {
    await page.keyboard.press('h');
    await clickOnPage(page, SPOTS[0]);
    await page.keyboard.press('m');
    await expect(status(page, false, 'Marca', 'la marca')).toBeVisible();
    await clickOnPage(page, SPOTS[1]);
    await expect(page.locator('#pages .pl-check')).toHaveCount(1);

    await page.getByRole('button', { name: 'Añadir a la página' }).click();
    await expect.poll(() => placing(page)).toBe(false);
    await page.keyboard.press('Escape');

    await page.keyboard.press('m');
    await expect.poll(() => placing(page)).toBe(true);
    await page.locator('#pages .pl-date').click();
    await expect.poll(() => placing(page)).toBe(false);
    await expect(page.locator('#pages .pl-date')).toHaveClass(/sel/);
    await expect(page.locator('#pages .pl')).toHaveCount(2);
  });

  test('Texto still ends after one click', async ({ page }) => {
    await page.keyboard.press('t');
    await clickOnPage(page, SPOTS[0]);
    await expect(page.locator('#pages .pltext')).toBeFocused();
    expect(await placing(page)).toBe(false);
  });
});
