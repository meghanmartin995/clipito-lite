import { PDFArray, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { FORM, FUNNY } from '../fixtures/samples.js';
import { DETAILS, answerInChat, downloadPdf, fillFirstTime, openApp, openPdf, pressMain } from '../fixtures/app.js';

const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));
const LONG_ADDRESS = 'Calle de la Reina Mercedes de las Nieves y del Valle de los Gnomos Encantados número 123, bloque 4, escalera B, piso 5º puerta C, 47008 Valladolid';

/* The texts drawn on a page as pdf-lib draws them (the samples and the marks of the app): { text, x, y, size } in points. */
function drawnTexts(pdf, index) {
  const contents = pdf.getPage(index).node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map(ref => pdf.context.lookup(ref)) : [contents];
  const out = [];
  for (const stream of streams) {
    if (!(stream instanceof PDFRawStream)) continue;
    const ops = new TextDecoder('latin1').decode(decodePDFRawStream(stream).decode());
    for (const m of ops.matchAll(/\/\S+ (-?[\d.]+) Tf[^]*?(-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) (-?[\d.]+) Tm\s*<([0-9A-Fa-f]*)> Tj/g)) {
      // WinAnsi is Latin-1 but for a few codes, among them 0x85 for «…»
      out.push({ size: Number(m[1]), x: Number(m[6]), y: Number(m[7]), text: Buffer.from(m[8], 'hex').toString('latin1').replace(/\x85/g, '\u2026') });
    }
  }
  return out;
}

const fieldsOf = pdf => Object.fromEntries(pdf.getForm().getFields().map(field => [field.getName(), field.getText?.() ?? '']));

/* The first step after opening: the box names it, and «Rellenar» in the box fills through the same conversation as typing. */
test('the box shows the first step and its Rellenar chip fills, kept as a turn of the conversation', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  const box = page.locator('#askIn');
  await expect(box).toHaveAttribute('placeholder', 'Escribe «rellénalo» o pregunta lo que quieras');
  const chips = page.locator('#nextStep button');
  await expect(chips).toHaveText(['Rellenar', 'Firmar']);
  await chips.first().click();
  await answerInChat(page);
  await expect(page.locator('#pages').getByText(DETAILS.Nombre)).toBeVisible();
  await expect(box).toHaveAttribute('placeholder', '¿Lo firmas o lo envías?');
  await expect(chips).toHaveText(['Firmar', 'Enviar']);
  // the fill ran in the expanded chat, which folds at «Listo»; Ampliar shows it again, kept as a turn
  await expect(page.locator('#askOut')).toContainText('Listo. Revisa los huecos.');
  await expect(page.locator('.ask')).not.toHaveClass(/convo-wide/);
  await page.getByRole('button', { name: 'Ampliar' }).click();
  await expect(page.getByRole('region', { name: 'Conversación con el asistente sobre este documento' }).locator('.convo-req')).toHaveText(['Rellénalo']);
  expect(api.callsTo('POST', '/api/ask')).toHaveLength(0); // the API plans «Rellénalo» by rules into this same step: it runs here
});

test('Rellenar por mí asks for the details the first time and fills the second time', async ({ page }) => {
  await openApp(page);
  await openPdf(page, FORM);
  const dialog = page.getByRole('dialog');
  const pages = page.locator('#pages');

  // First time: nothing is saved, so the box asks before it fills, one detail at a time; no window opens.
  await pressMain(page, 'Rellenar por mí', () => expect(page.locator('#askOut .guide')).toContainText('Para rellenarlo necesito:', { timeout: 2000 }));
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#askIn')).toHaveAttribute('placeholder', 'Pega o escribe tus datos');
  await expect(pages.getByText(DETAILS.Nombre)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#askOut .guide')).toHaveCount(0);
  await fillFirstTime(page);
  await expect(pages.getByText(DETAILS.Nombre)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Firmar por mí' })).toBeVisible();

  // Second time: the box shows the saved details it will use; nothing is written before Usar, and no window opens.
  await page.reload();
  await openPdf(page, FORM);
  const ask = page.locator('#askOut .guide');
  await pressMain(page, 'Rellenar por mí', () => expect(ask).toContainText(`Voy a usar ${DETAILS.Nombre}`, { timeout: 2000 }));
  await expect(dialog).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.locator('#pages .fillspot')).toHaveCount(0);
  await ask.getByRole('button', { name: 'Usar', exact: true }).click();
  await expect(pages.getByText(DETAILS.Nombre)).toBeVisible();
  for (const value of Object.values(DETAILS)) await expect(pages.getByText(value)).toBeVisible();

  // "Nombre del alumno" is not one of the saved details: it stays empty in the downloaded PDF.
  const { pdf } = await downloadPdf(page);
  expect(fieldsOf(pdf)).toMatchObject({
    nombre: DETAILS.Nombre, dni: DETAILS['DNI / NIE'], domicilio: DETAILS.Domicilio,
    correo: DETAILS.Correo, telefono: DETAILS.Teléfono, iban: DETAILS.IBAN, alumno: '',
  });
  // The values went into the fields: nothing was drawn as loose text over the form page (#198).
  const drawn = drawnTexts(pdf, 0).map(t => t.text);
  for (const value of Object.values(DETAILS)) expect(drawn).not.toContain(value);
});

test('a long address fits whole and never covers the next line, on screen and in the PDF', async ({ page }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page, { ...DETAILS, Domicilio: LONG_ADDRESS }, { side: 'arrendatario' });
  await expect(page.getByText('Rellenado con tus datos')).toBeVisible();

  // On screen: the address box stays between the line of «DNI/NIE» and the line of «Correo», whole.
  const sheet = page.locator('#pages .sheet').first();
  const address = sheet.locator('.fillspot[data-k="address"]');
  await expect(address).not.toHaveClass(/\bcut\b/);
  await expect(address).toHaveClass(/\bmulti\b/);
  expect(await address.evaluate(el => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  const box = await address.boundingBox();
  const above = await sheet.locator('.pdftext span', { hasText: /^DNI\/NIE:/ }).boundingBox();
  const below = await sheet.locator('.pdftext span', { hasText: /^Correo:/ }).boundingBox();
  expect(box.y).toBeGreaterThanOrEqual(above.y + above.height - 0.5);
  expect(box.y + box.height).toBeLessThanOrEqual(below.y + 0.5);

  // In the PDF: the lines of the address, whole and at 5 pt or more, never reach the text of those lines.
  const { pdf } = await downloadPdf(page);
  const texts = drawnTexts(pdf, 0);
  const dni = texts.find(t => t.text.startsWith('DNI/NIE:'));
  const correo = texts.find(t => t.text.startsWith('Correo:'));
  const lines = texts.filter(t => t.x > 100 && t.y < dni.y && t.y > correo.y);
  expect(lines.length).toBeGreaterThan(0);
  expect(lines.map(line => line.text.trim()).join(' ')).toBe(LONG_ADDRESS);
  for (const line of lines) {
    expect(line.size).toBeGreaterThanOrEqual(5);
    expect(line.y + line.size).toBeLessThanOrEqual(dni.y - 0.2 * dni.size + 0.01);
    expect(line.y - 0.2 * line.size).toBeGreaterThanOrEqual(correo.y + correo.size - 0.01);
  }
});

test('a long address in a form field shows whole, in a smaller size, in the PDF', async ({ page }) => {
  const SIESTA = FUNNY.find(path => path.endsWith('domiciliacion-banco-siesta.pdf'));
  const medium = 'Calle de la Reina Mercedes 123, bloque 4, escalera B, 47008 Valladolid';
  await openApp(page);
  await openPdf(page, SIESTA);
  await pressMain(page, 'Rellenar por mí', () => expect(page.locator('#askOut .guide')).toBeVisible({ timeout: 2000 }));
  await answerInChat(page, { ...DETAILS, Domicilio: medium });
  const { pdf } = await downloadPdf(page);
  const field = pdf.getForm().getTextField('domicilio');
  expect(field.getText()).toBe(medium);
  const widget = field.acroField.getWidgets()[0];
  const size = Number(/(\d*\.?\d+)\s+Tf/.exec(widget.getDefaultAppearance() ?? field.acroField.getDefaultAppearance())[1]);
  const { width } = widget.getRectangle();
  const font = await pdf.embedFont('Helvetica');
  expect(size).toBeLessThan(13);
  expect(font.widthOfTextAtSize(medium, size)).toBeLessThanOrEqual(width - 2);
});

/* Where a value sits against the line of its label, in points of the page: 0 when its box ends on the label's baseline row. */
const offsetFromLabel = (page, key, label) => page.evaluate(([key, source]) => {
  const sheet = [...document.querySelectorAll('#pages .sheet')].find(sh => sh.querySelector(`.fillspot[data-k="${key}"]`));
  const spot = sheet.querySelector(`.fillspot[data-k="${key}"]`).getBoundingClientRect();
  const text = [...sheet.querySelectorAll('.pdftext span')].find(s => new RegExp(source).test(s.textContent)).getBoundingClientRect();
  return ((spot.bottom - text.bottom) / sheet.getBoundingClientRect().height) * 842;
}, [key, label.source]);

test('the values of a contract sit on the lines of their labels, not a row below (#198)', async ({ page }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page, DETAILS, { side: 'arrendatario' });
  for (const [key, label] of [['name', /^Nombre/], ['dni', /^DNI\/NIE/]]) {
    expect(Math.abs(await offsetFromLabel(page, key, label)), key).toBeLessThan(3);
  }
});

/* How far the bottom of a value's letters sits below the bottom of its label's letters, in CSS pixels: 0 when both stand on one baseline. */
const textBelowLabel = (page, key, label) => page.evaluate(([key, source]) => {
  const sheet = [...document.querySelectorAll('#pages .sheet')].find(sh => sh.querySelector(`.fillspot[data-k="${key}"]`));
  const range = document.createRange();
  range.selectNodeContents(sheet.querySelector(`.fillspot[data-k="${key}"]`));
  const value = [...range.getClientRects()].filter(r => r.width > 0);
  const text = [...sheet.querySelectorAll('.pdftext span')].find(s => new RegExp(source).test(s.textContent)).getBoundingClientRect();
  return Math.max(...value.map(r => r.bottom)) - text.bottom;
}, [key, label.source]);

test('a value stands on its label\'s line, also after typing in it and with the <br> Safari adds to an edited spot', async ({ page }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page, DETAILS, { side: 'arrendatario' });
  const fields = [['name', /^Nombre/], ['dni', /^DNI\/NIE/]];
  for (const [key, label] of fields) expect(Math.abs(await textBelowLabel(page, key, label)), key).toBeLessThan(2);
  const spot = page.locator('#pages .fillspot[data-k="name"]');
  await spot.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Meghan Martin');
  await expect(spot).toHaveText('Meghan Martin');
  expect(Math.abs(await textBelowLabel(page, 'name', /^Nombre/)), 'typed').toBeLessThan(2);
  // the <br> stays while it is drawn (Safari puts one there) and goes on the next input, the caret at the end
  await spot.evaluate(el => el.append(document.createElement('br')));
  expect(Math.abs(await textBelowLabel(page, 'name', /^Nombre/)), 'with a <br>').toBeLessThan(2);
  await page.keyboard.type('!');
  await expect(spot).toHaveText('Meghan Martin!');
  expect(await spot.evaluate(el => el.innerHTML)).toBe('Meghan Martin!');
  expect(Math.abs(await textBelowLabel(page, 'name', /^Nombre/)), 'after the <br> went').toBeLessThan(2);
});
