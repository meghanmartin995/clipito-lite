import { PDFArray, PDFRawStream, StandardFonts, decodePDFRawStream } from '@cantoo/pdf-lib';
import { join } from 'node:path';
import { test, expect } from '../fixtures/fake-api.js';
import { DETAILS, downloadPdf, fillFirstTime, openApp, openPdf, pressMain, sideQuestion } from '../fixtures/app.js';
import { FORM } from '../fixtures/samples.js';

/* Host documents whose blanks are table cells, a labelled box and titled blocks (#223): fictitious, made by docs/samples/make_tablas.py. */
const SAMPLES = join(FORM, '..');
const BOOKING = join(SAMPLES, 'reserva-corta-ficticia.pdf');
const SEASONAL = join(SAMPLES, 'alquiler-temporada-ficticio.pdf');
const PAGE_H = 841.9;

/* The «Ficha particular» of the booking, in points of its first page (as make_tablas.py draws it): the shaded label column, the white value
   column, and the rows of the details the person keeps. */
const LABEL_COL = { x0: 51.3, x1: 292.25 };
const VALUE_COL = { x0: 292.25, x1: 533.2 };
const ROWS = {
  name: [494.94, 528.94], dni: [460.94, 494.94], address: [415.54, 460.94], email: [392.94, 415.54], phone: [370.24, 392.94],
};
const VALUES = { name: DETAILS.Nombre, dni: DETAILS['DNI / NIE'], address: DETAILS.Domicilio, email: DETAILS.Correo, phone: DETAILS.Teléfono };
/* The details window asks only for what the document needs. */
const { IBAN, ...BOOKING_DETAILS } = DETAILS;
const { IBAN: _iban, Teléfono, ...TENANT_DETAILS } = DETAILS;

/* The texts drawn on a page as pdf-lib draws them (the marks of the app): { text, x, y, size } in points. */
function drawnTexts(pdf, index) {
  const contents = pdf.getPage(index).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map(ref => pdf.context.lookup(ref)) : [contents];
  const out = [];
  for (const stream of streams) {
    if (!(stream instanceof PDFRawStream)) continue;
    const ops = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
    for (const m of ops.matchAll(/\/\S+ (-?[\d.]+) Tf[^]*?(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) Tm\s*<([0-9A-Fa-f]*)> Tj/g)) {
      out.push({ size: Number(m[1]), x: Number(m[6]), y: Number(m[7]), text: Buffer.from(m[8], 'hex').toString('latin1') });
    }
  }
  return out;
}

/* A rect in points of the page ({ x0, x1, y0, y1 }, y from the bottom) as a box on screen over the sheet. */
const onScreen = (sheet, r) => {
  const k = sheet.width / 595.3;
  return { x: sheet.x + r.x0 * k, y: sheet.y + (PAGE_H - r.y1) * k, width: (r.x1 - r.x0) * k, height: (r.y1 - r.y0) * k };
};
const within = (box, cell) => box.x >= cell.x - 0.5 && box.x + box.width <= cell.x + cell.width + 0.5 && box.y >= cell.y - 0.5 && box.y + box.height <= cell.y + cell.height + 0.5;
const meets = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test('Rellenar por mí writes each detail inside the empty white cell of its row, never over the label column', async ({ page }) => {
  await openApp(page);
  await openPdf(page, BOOKING);
  await fillFirstTime(page, BOOKING_DETAILS);
  await expect(page.getByText(/^Rellenado/)).toBeVisible();

  const sheet = page.locator('#pages .sheet').first();
  const sheetBox = await sheet.boundingBox();
  for (const [key, [y0, y1]] of Object.entries(ROWS)) {
    const spot = sheet.locator(`.fillspot[data-k="${key}"]`);
    await expect(spot, key).toHaveText(VALUES[key]);
    await expect(spot).not.toHaveClass(/\bcut\b/);
    const box = await spot.boundingBox();
    expect(within(box, onScreen(sheetBox, { ...VALUE_COL, y0, y1 })), `${key} inside its value cell`).toBe(true);
    expect(meets(box, onScreen(sheetBox, { ...LABEL_COL, y0, y1 })), `${key} off the label cell`).toBe(false);
    // vertically centred in its cell
    const cell = onScreen(sheetBox, { ...VALUE_COL, y0, y1 });
    expect(Math.abs(box.y + box.height / 2 - (cell.y + cell.height / 2))).toBeLessThan(cell.height * 0.2);
  }
  // only the person's own details: the stay, the price and the host's table stay as they are
  await expect(sheet.locator('.fillspot')).toHaveCount(Object.keys(ROWS).length);
  await page.screenshot({ path: test.info().outputPath('reserva-rellenada.png'), fullPage: false });

  const { pdf } = await downloadPdf(page);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const texts = drawnTexts(pdf, 0);
  expect(texts.map(t => t.text).sort()).toEqual(Object.values(VALUES).sort());
  for (const [key, [y0, y1]] of Object.entries(ROWS)) {
    const t = texts.find(d => d.text === VALUES[key]);
    expect(t.x, key).toBeGreaterThan(VALUE_COL.x0);
    expect(t.x + font.widthOfTextAtSize(t.text, t.size), key).toBeLessThan(VALUE_COL.x1);
    expect(t.y - 0.2 * t.size, key).toBeGreaterThan(y0);
    expect(t.y + 0.8 * t.size, key).toBeLessThan(y1);
  }
});

test('the box of the seasonal let takes the tenant\'s details after each «Label:», after the side question', async ({ page }) => {
  await openApp(page);
  await openPdf(page, SEASONAL);
  const question = sideQuestion(page, 'Rellenas');
  await fillFirstTime(page, TENANT_DETAILS, { side: 'arrendatario' });
  await expect(question).toHaveCount(0);
  const sheet = page.locator('#pages .sheet').first();
  for (const key of ['name', 'dni', 'address', 'email']) await expect(sheet.locator(`.fillspot[data-k="${key}"]`), key).toHaveText(VALUES[key]);
  await expect(sheet.locator('.fillspot')).toHaveCount(4);

  // each value starts after its label and stays inside the box, on the label's line
  const label = text => sheet.locator('.pdftext span', { hasText: new RegExp(`^${text}`) }).first().boundingBox();
  const name = await sheet.locator('.fillspot[data-k="name"]').boundingBox();
  const dniLabel = await label('DNI/NIE/pasaporte:');
  const nameLabel = await label('ARRENDATARIO/A: Nombre y apellidos:');
  expect(name.x).toBeGreaterThanOrEqual(nameLabel.x + nameLabel.width - 0.5);
  expect(name.x + name.width).toBeLessThanOrEqual(dniLabel.x);
  expect(Math.abs(name.y + name.height / 2 - (nameLabel.y + nameLabel.height / 2))).toBeLessThan(nameLabel.height);
  const sheetBox = await sheet.boundingBox();
  const box = onScreen(sheetBox, { x0: 51.3, x1: 533.2, y0: 615.94, y1: 644.34 });
  for (const key of ['name', 'dni', 'address', 'email']) expect(within(await sheet.locator(`.fillspot[data-k="${key}"]`).boundingBox(), box), key).toBe(true);
  await page.screenshot({ path: test.info().outputPath('temporada-rellenada.png'), fullPage: false });
});

test('as the landlord, the tenant\'s box stays empty and no details are asked', async ({ page }) => {
  await openApp(page);
  await openPdf(page, SEASONAL);
  const question = sideQuestion(page, 'Rellenas');
  await pressMain(page, 'Rellenar por mí', () => expect(question).toBeVisible({ timeout: 2000 }));
  await expect(question).toContainText(/arrendador.*arrendatario/i);
  await question.getByRole('button').filter({ hasText: /^arrendador$/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const sheet = page.locator('#pages .sheet').first();
  for (const value of Object.values(VALUES)) await expect(sheet.getByText(value, { exact: true })).toHaveCount(0);
  const { pdf } = await downloadPdf(page);
  expect(drawnTexts(pdf, 0)).toEqual([]);
});
