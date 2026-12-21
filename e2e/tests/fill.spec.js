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

/* After the fill, the next step is a message of the chat with its chips (the first step has none: the main button «Rellenar por mí» is it). */
test('after Rellenar por mí the chat asks the next step with Firmar and Enviar, and nothing went to the API', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  await expect(page.locator('#askIn')).toHaveAttribute('placeholder', 'Pregunta o pide algo sobre el documento');
  await expect(page.locator('#nextStep button')).toHaveCount(0);
  await fillFirstTime(page);
  await expect(page.locator('#pages').getByText(DETAILS.Nombre)).toBeVisible();
  const chat = page.locator('.ask');
  await expect(page.getByText('¿Lo firmas tú o se lo envías a alguien?').first()).toBeVisible();
  await expect(chat.getByRole('button', { name: 'Firmar', exact: true })).toBeVisible();
  await expect(chat.getByRole('button', { name: 'Enviar', exact: true })).toBeVisible();
  expect(api.callsTo('POST', '/api/ask')).toHaveLength(0); // the fill runs in the browser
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

/* How far the baseline the browser drew for a value is from its line, in CSS pixels: 0 when its letters stand on it. The line is .2 em
   above the bottom of the value's box before any move: its label's baseline, where the downloaded PDF writes it. The baseline is
   measured on a copy laid out the same, with a zero-size mark at the end of its text: the mark's bottom edge is the baseline. */
const baselineGap = (page, key, n = 0) => page.locator(`#pages .fillspot[data-k="${key}"]`).nth(n).evaluate(el => {
  const copy = el.cloneNode(false);
  copy.removeAttribute('contenteditable');
  copy.style.visibility = 'hidden';
  const text = document.createElement('span');
  text.style.font = 'inherit';
  text.textContent = el.textContent;
  const mark = document.createElement('i');
  mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline;';
  text.append(mark);
  copy.append(text);
  el.after(copy);
  const base = mark.getBoundingClientRect().bottom;
  copy.style.translate = '';
  const line = copy.getBoundingClientRect().bottom - 0.2 * parseFloat(getComputedStyle(copy).fontSize);
  copy.remove();
  return base - line;
});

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

/* The baseline itself, in every browser (Safari drew values below the line, 21 Dec): the value's letters stand on its label's
   baseline, to half a pixel, before and after it is typed in, and the short blanks of the date line too («a 21 de diciembre»).
   (The page's own text layer is no measure of it: pdf.js lays it out by box, 1.5 px off the drawn baseline in Chrome too.) */
test('the baseline of a value is its label\'s baseline, in WebKit too', async ({ page }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page, DETAILS, { side: 'arrendatario' });
  const check = (key, n = 0, why = key) => expect.poll(async () => Math.abs(await baselineGap(page, key, n)), why).toBeLessThan(0.5);
  for (const key of ['name', 'dni', 'address', 'date']) await check(key);
  await check('date', 1, 'month');
  const spot = page.locator('#pages .fillspot[data-k="dni"]');
  await spot.click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('12345678Z');
  await page.keyboard.press('Enter');
  await expect(spot).toHaveText('12345678Z');
  await check('dni', 0, 'typed');
});

/* A filled value is dragged like a placed item, and downloads where it was dropped; a short one («21» in «a __ de») is grabbed
   a little outside its letters too, as it has at least 24 px to grab it by. A press that does not move still types in it. */
test('a filled value can be dragged, also a short one by the space around it, and the PDF writes it where it was dropped', async ({ page }) => {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page, DETAILS, { side: 'arrendatario' });
  const dayPage = await page.locator('#pages .fillspot[data-k="date"]').first().evaluate(el => [...document.querySelectorAll('#pages .sheet')].indexOf(el.closest('.sheet')));
  const first = (await downloadPdf(page)).pdf;
  const before = [...drawnTexts(first, 0), ...(dayPage ? drawnTexts(first, dayPage) : [])];
  const at = text => before.find(t => t.text === text);
  const sheet = await page.locator('#pages .sheet').first().boundingBox();
  const k = 595 / sheet.width;

  const dni = page.locator('#pages .fillspot[data-k="dni"]');
  await dni.scrollIntoViewIfNeeded();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const a = await dni.boundingBox();
  await expect.poll(() => page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.dataset.k, { x: a.x + a.width / 2, y: a.y + a.height / 2 })).toBe('dni');
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 20, a.y + a.height / 2 + 3, { steps: 4 });
  await page.mouse.move(a.x + a.width / 2 + 40, a.y + a.height / 2 + 6, { steps: 4 });
  await page.mouse.up();
  const b = await dni.boundingBox();
  expect(b.x - a.x).toBeCloseTo(40, 0);
  expect(b.y - a.y).toBeCloseTo(6, 0);
  await expect(dni).not.toBeFocused();
  expect(Math.abs(await baselineGap(page, 'dni'))).toBeLessThan(0.5);

  const day = page.locator('#pages .fillspot[data-k="date"]').first();
  await day.scrollIntoViewIfNeeded();
  const c = await day.boundingBox();
  expect(c.height).toBeLessThan(20);
  const grab = { x: c.x + c.width / 2, y: c.y + c.height / 2 - 10 }; // above its letters, inside its 24 px
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.className, grab)).toBe('fillgrip');
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 15, grab.y, { steps: 3 });
  await page.mouse.move(grab.x + 30, grab.y, { steps: 3 });
  await page.mouse.up();
  expect((await day.boundingBox()).x - c.x).toBeCloseTo(30, 0);

  const last = (await downloadPdf(page)).pdf;
  const after = [...drawnTexts(last, 0), ...(dayPage ? drawnTexts(last, dayPage) : [])];
  const moved = text => after.find(t => t.text === text);
  expect(moved('00000000T').x - at('00000000T').x).toBeCloseTo(40 * k, 0);
  expect(moved('00000000T').y - at('00000000T').y).toBeCloseTo(-6 * k, 0);
  const dayText = (await day.textContent()).trim();
  expect(moved(dayText).x - at(dayText).x).toBeCloseTo(30 * k, 0);

  // a press that does not move puts the caret in the value, and undo takes the drag back
  const box = await dni.boundingBox();
  await dni.click({ position: { x: box.width - 4, y: box.height / 2 } }); // after its last letter
  await expect(dni).toBeFocused();
  await page.keyboard.type('!');
  await expect(dni).toHaveText('00000000T!');
  await page.keyboard.press('Enter');
  for (const step of ['the «!»', 'the drag of the day', 'the drag of the DNI']) {
    await page.keyboard.press('ControlOrMeta+z');
    await expect(page.locator('.toast'), step).toContainText('Deshecho');
  }
  await expect(dni).toHaveText('00000000T');
  await expect.poll(async () => Math.round((await dni.boundingBox()).x - a.x)).toBe(0);
});
