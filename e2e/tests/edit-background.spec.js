import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PDFDocument, StandardFonts, rgb } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { downloadPdf, openApp, openPdf } from '../fixtures/app.js';

/* The cell and its text, in points on an A4 page. */
const CELL = { x: 60, y: 600, w: 300, h: 40 };
const GREY = [0.85, 0.85, 0.85];
const ORIGINAL = 'Importe total pendiente';

/* A page with a light grey table cell and a text inside it. */
async function cellPdf(path) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawRectangle({ x: CELL.x, y: CELL.y, width: CELL.w, height: CELL.h, color: rgb(...GREY), borderColor: rgb(0.3, 0.3, 0.3), borderWidth: 1 });
  page.drawText(ORIGINAL, { x: CELL.x + 10, y: CELL.y + 15, size: 14, font, color: rgb(0, 0, 0) });
  writeFileSync(path, await doc.save());
}

/* The colour [r, g, b] of the drawn page at (x, y) in points from its lower left corner. */
const pixelAt = (page, x, y) => page.evaluate(([px, py]) => {
  const canvas = document.querySelector('#pages .sheet canvas');
  const k = canvas.width / 595;
  return [...canvas.getContext('2d').getImageData(Math.round(px * k), Math.round((842 - py) * k), 1, 1).data.slice(0, 3)];
}, [x, y]);

const near = (actual, expected, tolerance = 8) => actual.every((v, i) => Math.abs(v - expected[i]) <= tolerance);

test('editing a text in a grey cell covers it with the grey of the cell, on screen and in the PDF', async ({ page }) => {
  const path = test.info().outputPath('celda-gris.pdf');
  await cellPdf(path);
  await openApp(page);
  await openPdf(page, path);
  const sheet = page.locator('#pages .sheet').first();
  const text = sheet.locator('.pdftext span', { hasText: ORIGINAL });
  await expect(text).toHaveCount(1);
  await sheet.screenshot({ path: test.info().outputPath('antes.png') });

  await text.click();
  await expect(text).toHaveAttribute('contenteditable', 'plaintext-only');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Pagado');
  await page.keyboard.press('Enter');
  const cover = sheet.locator('.filllayer .cover');
  await expect(cover).toHaveCount(1);
  await expect(sheet.locator('.filllayer .edited')).toHaveText('Pagado');
  await sheet.screenshot({ path: test.info().outputPath('despues.png') });

  // on screen: the cover has the colour of the cell, not white
  const shown = await cover.evaluate(el => getComputedStyle(el).backgroundColor.match(/\d+/g).slice(0, 3).map(Number));
  expect(near(shown, GREY.map(v => Math.round(v * 255))), `cover on screen ${shown}`).toBe(true);

  // in the PDF: where the old text was and the new one is not, the page is the grey of the cell
  const { bytes } = await downloadPdf(page);
  const out = test.info().outputPath('descargado.pdf');
  writeFileSync(out, bytes);
  await openApp(page);
  await openPdf(page, out);
  await expect(page.locator('#pages .sheet canvas').first()).toBeVisible();
  for (const x of [CELL.x + 80, CELL.x + 120, CELL.x + 160]) {
    const drawn = await pixelAt(page, x, CELL.y + 19);
    expect(near(drawn, GREY.map(v => Math.round(v * 255))), `page at ${x} is ${drawn}`).toBe(true);
  }
});

test('editing a label in a tight shaded table cell takes the cell colour, with no white left from the page above it', async ({ page }) => {
  // the label sits right under the cell's top border, so the ring around it reads the border and the white page above
  await openApp(page);
  await openPdf(page, resolve('../docs/samples/reserva-corta-ficticia.pdf'));
  const sheet = page.locator('#pages .sheet').first();
  const text = sheet.locator('.pdftext span', { hasText: 'Huésped principal' }).first();
  await text.scrollIntoViewIfNeeded();
  await text.click();
  await expect(text).toHaveAttribute('contenteditable', 'plaintext-only');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Editado');
  await page.keyboard.press('Enter');
  const cover = sheet.locator('.filllayer .cover');
  await expect(cover).toHaveCount(1);
  const { color, image } = await cover.evaluate(el => ({ color: getComputedStyle(el).backgroundColor.match(/\d+/g).slice(0, 3).map(Number), image: el.style.backgroundImage }));
  // one flat colour, the light blue of the cell: no patch blended with the white above the cell
  expect(image).toBe('');
  expect(near(color, [220, 232, 245], 12), `cover ${color}`).toBe(true);
});
