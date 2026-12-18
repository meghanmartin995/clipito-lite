import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { DETAILS, downloadPdf, fillFirstTime, openApp, openPdf, readPdf, thumbnails } from '../fixtures/app.js';

const OWNER_ONLY = resolve(dirname(fileURLToPath(import.meta.url)), '../../web/src/pdf/__fixtures__/solo-propietario.pdf');

/* Page dictionaries stored in the file, reachable or not. */
const pageObjects = async bytes => (await PDFDocument.load(bytes)).context.enumerateIndirectObjects()
  .filter(([, obj]) => obj instanceof PDFDict && obj.get(PDFName.of('Type')) === PDFName.of('Page'));

const order = page => page.locator('#rail').getByLabel(/^Página \d+$/).evaluateAll(items => items.map(item => item.dataset.id));

test('reorders the pages and downloads the PDF with the same number of pages', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'Dragging a thumbnail needs a mouse; there is no touch gesture for it');
  const { pageCount } = await readPdf(CONTRACT);
  await openApp(page);
  await openPdf(page, CONTRACT);

  const before = await order(page);
  expect(before).toHaveLength(pageCount);
  await thumbnails(page).nth(0).dragTo(thumbnails(page).nth(pageCount - 1));
  await expect(page.getByText('Página 1 movida a 3')).toBeVisible();
  expect(await order(page)).toEqual([before[1], before[2], before[0]]);

  const { name, pdf } = await downloadPdf(page);
  expect(name).toBe('contrato-servicios.pdf');
  expect(pdf.getPageCount()).toBe(pageCount);
});

test('moves a page with Bajar and Subir, also on a phone', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
  const before = await order(page);
  // On a phone the tools show on the chosen thumbnail only, so page 1 is chosen first
  await thumbnails(page).nth(0).click();
  await thumbnails(page).nth(0).hover();
  await expect(page.getByRole('button', { name: 'Subir página 1' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Bajar página 1' }).click();
  await expect(page.getByText('Página 1 movida a 2')).toBeVisible();
  expect(await order(page)).toEqual([before[1], before[0], before[2]]);

  await thumbnails(page).nth(1).hover();
  await page.getByRole('button', { name: 'Subir página 2' }).click();
  await expect(page.getByText('Página 2 movida a 1')).toBeVisible();
  expect(await order(page)).toEqual(before);
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect.poll(() => order(page)).toEqual([before[1], before[0], before[2]]);
});

test('moves a page with Alt and the arrow keys', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'mobile', 'A phone has no keyboard; Subir and Bajar do it there');
  await openApp(page);
  await openPdf(page, CONTRACT);
  const before = await order(page);
  await thumbnails(page).nth(0).focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.getByText('Página 1 movida a 2')).toBeVisible();
  expect(await order(page)).toEqual([before[1], before[0], before[2]]);
  // the focus follows the page, so the next press moves it again
  await expect(thumbnails(page).nth(1)).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  expect(await order(page)).toEqual([before[1], before[2], before[0]]);
  await page.keyboard.press('Alt+ArrowDown'); // already last: nothing changes
  expect(await order(page)).toEqual([before[1], before[2], before[0]]);
  await page.keyboard.press('Alt+ArrowUp');
  expect(await order(page)).toEqual([before[1], before[0], before[2]]);
});

test('rotates a page with its button and undoes it', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
  const first = page.locator('#pages .sheet').first();
  await expect(first).toHaveCSS('aspect-ratio', '595 / 842');
  await thumbnails(page).first().hover();
  await page.getByRole('button', { name: 'Girar página 1' }).click();
  await expect(first).toHaveCSS('aspect-ratio', '842 / 595');
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(first).toHaveCSS('aspect-ratio', '595 / 842');
});

test('reloading with a pdf open shows the files, not the sample contract', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
  await expect(page).toHaveURL(/\/app\/#doc$/);
  // the open file is saved in this browser before the page goes away
  await expect(async () => {
    const saved = await page.evaluate(() => new Promise(done => {
      const open = indexedDB.open('clipito');
      open.onerror = () => done(0);
      open.onsuccess = () => {
        const db = open.result;
        if (!db.objectStoreNames.contains('files')) { db.close(); return done(0); }
        const count = db.transaction('files').objectStore('files').count();
        count.onsuccess = () => { db.close(); done(count.result); };
        count.onerror = () => { db.close(); done(0); };
      };
    }));
    expect(saved).toBe(1);
  }).toPass();

  await page.reload();
  await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tus archivos' })).toBeVisible();
  await expect(page.locator('[data-open]:visible')).toHaveCount(1);
  await expect(page.locator('#start')).toHaveClass(/on/);
  await expect(page.locator('#doc')).not.toHaveClass(/on/);
  await expect(page.locator('#fname:visible, .doc-title:visible').filter({ hasText: 'Contrato prestación servicios' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/app\/#start$/);
});

test('opening /app/#doc or /app/#signer without a document ends at the home, never in the sample contract', async ({ page }) => {
  for (const hash of ['#doc', '#signer']) {
    await page.goto(`/app/${hash}`);
    await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
    await expect(page.locator('#start')).toHaveClass(/on/);
    await expect(page.locator('#doc')).not.toHaveClass(/on/);
    await expect(page.locator('#pages .sheet')).toHaveCount(0);
    await expect(page.locator('#fname:visible, .doc-title:visible').filter({ hasText: 'Contrato prestación servicios' })).toHaveCount(0);
    await expect(page).toHaveURL(/\/app\/#start$/);
  }
});

test('downloads a PDF that only has an owner password', async ({ page }) => {
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(OWNER_ONLY);
  await expect(thumbnails(page)).toHaveCount(2);
  await expect(page.getByRole('dialog')).toBeHidden();
  const { name, bytes, pdf } = await downloadPdf(page);
  expect(name).toBe('solo-propietario.pdf');
  expect(pdf.getPageCount()).toBe(2);
  expect(Buffer.from(bytes).toString('latin1')).not.toContain('/Encrypt');
});

test('a deleted page is not inside the downloaded PDF', async ({ page }) => {
  const { pageCount } = await readPdf(CONTRACT);
  await openApp(page);
  await openPdf(page, CONTRACT);
  // On a phone the tools show on the chosen thumbnail only, so page 2 is chosen first
  await thumbnails(page).nth(1).click();
  await thumbnails(page).nth(1).hover();
  await page.getByRole('button', { name: 'Borrar página 2' }).click();
  await expect(thumbnails(page)).toHaveCount(pageCount - 1);
  const { bytes, pdf } = await downloadPdf(page);
  expect(pdf.getPageCount()).toBe(pageCount - 1);
  expect(await pageObjects(bytes)).toHaveLength(pageCount - 1);
});

test('a PDF with a password asks for it again after a reload, with a lock on its card, and keeps what was filled', async ({ page }) => {
  const LOCKED = resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/samples/demo/08-acta-tortilla-con-contrasena.pdf');
  const dialog = page.getByRole('dialog');
  const typePassword = async () => {
    await expect(dialog.getByRole('heading')).toHaveText('Este PDF tiene contraseña');
    await dialog.getByLabel('Contraseña', { exact: true }).fill('tortilla2026');
    await dialog.getByLabel('Contraseña', { exact: true }).press('Enter'); // Enter opens it
    await expect(dialog).toBeHidden();
  };
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(LOCKED);
  await typePassword();
  await expect(page.locator('#pages .sheet').first()).toBeVisible();
  await fillFirstTime(page, { Nombre: DETAILS.Nombre, 'DNI / NIE': DETAILS['DNI / NIE'] }); // the acta asks for 2
  const filled = page.locator('#pages .fillspot:not(.missing)');
  await expect(filled.first()).toBeVisible();
  const values = await filled.allTextContents();
  expect(values).toContain(DETAILS.Nombre);
  await page.waitForTimeout(1200); // the save waits a moment after the last change

  await page.reload();
  const card = page.locator('.fcard').first();
  await expect(card.locator('.mini.locked')).toHaveCount(1);
  await card.click();
  await expect(dialog.getByText('Por seguridad, la contraseña no se guarda.')).toBeVisible();
  await typePassword();
  await expect(filled).toHaveText(values);
});
