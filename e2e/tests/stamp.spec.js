import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { openApp, openPdf } from '../fixtures/app.js';

/* Sello de empresa, as the Mac app makes it: rectangular, round or oval, four inks, one picture the page and the download share. */
test.beforeEach(async ({ page }, testInfo) => {
  test.skip(!['chromium', 'webkit'].includes(testInfo.project.name), 'The stamp is tried in Chromium and WebKit');
  await openApp(page);
  await openPdf(page, CONTRACT);
});

const dialog = page => page.getByRole('dialog');
const preview = page => dialog(page).locator('.stprev img');
async function openStamp(page) {
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.locator('#addMenu [data-add="stamp"]').click();
  await expect(dialog(page).getByRole('heading', { name: 'Sello de empresa' })).toBeVisible();
}

test('the window shows the stamp as it is typed, in its shape and ink, and places it only with a name', async ({ page }) => {
  await openStamp(page);
  const place = dialog(page).getByRole('button', { name: 'Colocar sello' });
  await expect(place).toBeDisabled();
  await expect(preview(page)).toHaveClass(/empty/);
  await expect(dialog(page).getByRole('radio', { name: 'Rectangular' })).toHaveAttribute('aria-checked', 'true');
  await expect(dialog(page).getByRole('radio', { name: 'Azul' })).toHaveAttribute('aria-checked', 'true');

  await dialog(page).getByLabel('Nombre de la empresa').fill('Estudio López, S.L.');
  await expect(preview(page)).not.toHaveClass(/empty/);
  await expect(place).toBeEnabled();
  const rect = await preview(page).getAttribute('src');
  await dialog(page).getByRole('radio', { name: 'Redondo' }).click();
  await expect(dialog(page).getByRole('radio', { name: 'Redondo' })).toHaveAttribute('aria-checked', 'true');
  await expect.poll(() => preview(page).getAttribute('src')).not.toBe(rect);
  const round = await preview(page).getAttribute('src');
  await dialog(page).getByRole('radio', { name: 'Rojo' }).click();
  await expect.poll(() => preview(page).getAttribute('src')).not.toBe(round);
});

test('the placed stamp is the same picture, at the same size, in the downloaded PDF; the next stamp remembers it', async ({ page }) => {
  await openStamp(page);
  await dialog(page).getByLabel('Nombre de la empresa').fill('Estudio López, S.L.');
  await dialog(page).getByLabel('CIF / NIF').fill('B12345678');
  await dialog(page).getByLabel('Código postal y ciudad').fill('28004 Madrid');
  await dialog(page).getByRole('radio', { name: 'Ovalado' }).click();
  await dialog(page).getByRole('button', { name: 'Colocar sello' }).click();
  await expect(page.locator('body')).toHaveClass(/placing/);
  await expect(dialog(page)).toHaveCount(0);
  const sheet = page.locator('#pages .sheet').first();
  const box = await sheet.boundingBox();
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.6);
  await page.keyboard.press('Escape');
  const img = page.locator('#pages .pl-stamp img');
  await expect(img).toHaveCount(1);
  const screen = await img.evaluate(el => ({ w: el.naturalWidth, h: el.naturalHeight, frac: el.getBoundingClientRect().width / el.closest('.sheet .content').getBoundingClientRect().width }));

  await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
  const download = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: 'Descargar', exact: true }).click();
  const doc = await PDFDocument.load(readFileSync(await (await download).path()));
  const images = [...doc.context.enumerateIndirectObjects()].map(([, o]) => o).filter(o => o.dict?.get(PDFName.of('Subtype')) === PDFName.of('Image') && o.dict.get(PDFName.of('SMask')));
  expect(images.map(o => [o.dict.get(PDFName.of('Width')).asNumber(), o.dict.get(PDFName.of('Height')).asNumber()])).toContainEqual([screen.w, screen.h]);
  // the width it is drawn at, over the page's width, as on screen
  const first = doc.getPage(0);
  const streams = [first.node.Contents()].flatMap(c => (c?.asArray ? c.asArray() : [c])).map(r => doc.context.lookup(r)).filter(s => s instanceof PDFRawStream);
  const ops = streams.map(s => new TextDecoder().decode(decodePDFRawStream(s).decode())).join('\n');
  const drawn = [...ops.matchAll(/([\d.]+) 0 0 [\d.]+ 0 0 cm\s*(?:1 0 0 1 0 0 cm\s*)?\/\S+ Do/g)].map(m => +m[1] / first.getWidth());
  expect(drawn.some(f => Math.abs(f - screen.frac) < 0.01)).toBe(true);

  await openStamp(page);
  await expect(dialog(page).getByLabel('Nombre de la empresa')).toHaveValue('Estudio López, S.L.');
  await expect(dialog(page).getByRole('radio', { name: 'Ovalado' })).toHaveAttribute('aria-checked', 'true');
});
