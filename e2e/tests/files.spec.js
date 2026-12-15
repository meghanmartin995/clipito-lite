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
