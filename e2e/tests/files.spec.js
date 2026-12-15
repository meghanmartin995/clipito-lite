import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { downloadPdf, openApp, openPdf, readPdf, thumbnails } from '../fixtures/app.js';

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
