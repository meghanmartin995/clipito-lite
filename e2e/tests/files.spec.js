import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { downloadPdf, openApp, openPdf, readPdf, thumbnails } from '../fixtures/app.js';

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
