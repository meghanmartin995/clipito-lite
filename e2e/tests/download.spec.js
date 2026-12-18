import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib';
import { devices } from '@playwright/test';
import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT, FUNNY, corpus } from '../fixtures/samples.js';
import { fillFirstTime, openApp, openPdf, pressMain, thumbnails, drawSignature, detailAsk } from '../fixtures/app.js';
import { readZip } from '../fixtures/zip.js';

/* After the details the fill asks «¿Pongo la fecha de hoy?» for the date blank; Sí puts today's date and finishes the fill. */
async function todayDate(page) {
  const ask = detailAsk(page).filter({ hasText: '¿Pongo la fecha de hoy?' });
  // answerInChat may have answered it already
  const yes = ask.getByRole('button', { name: 'Sí', exact: true });
  if (await yes.isVisible().catch(() => false)) await yes.click();
  await expect(ask).toHaveCount(0);
}

/* Más opciones: the rarer settings of Descargar, closed until asked for. */
const openMore = async d => { const more = d.locator('.dl-more'); if (!(await more.evaluate(e => e.open))) await more.locator('summary').click(); };

/* The download window: formats, pages, compression, the PDF options and the signature record, in Chromium and WebKit (Safari). */
test.beforeEach(({}, testInfo) => {
  test.skip(!['chromium', 'webkit'].includes(testInfo.project.name), 'The download options are tried in Chromium and WebKit');
});

const PHOTO = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures', 'formulario-foto.jpg');
const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));

/* A two-page PDF with the phone photo of a form on each page, as a scanner app writes it (the JPEG as it is). */
async function photoPdf(testInfo) {
  const doc = await PDFDocument.create();
  const jpg = await doc.embedJpg(readFileSync(PHOTO));
  for (let i = 0; i < 2; i++) doc.addPage([595, 842]).drawImage(jpg, { x: 0, y: 0, width: 595, height: 842 });
  const path = testInfo.outputPath('fotos.pdf');
  writeFileSync(path, await doc.save());
  return path;
}

const dialog = page => page.getByRole('dialog');
const openWindow = async page => {
  await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
  await expect(dialog(page).getByRole('heading', { name: 'Descargar' })).toBeVisible();
};

/* Presses Descargar in the window; returns the name and bytes of the file. WebKit on Linux writes the spaces of a name as _. */
async function downloadFromWindow(page) {
  const download = page.waitForEvent('download');
  await dialog(page).getByRole('button', { name: 'Descargar', exact: true }).click();
  const file = await download;
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
}

/* Opens a file and makes Descargar the main button's neighbour: the toolbar always has it. */
async function open(page, path) {
  await openApp(page);
  await openPdf(page, path);
}

const level = (page, name) => dialog(page).getByRole('radio', { name: new RegExp(`^${name}`) });
const sizeOf = (page, l) => dialog(page).locator(`small[data-size="${l}"]`);

for (const [label, sample] of [['the photo PDF', 'photos'], ['the scan', corpus('escaneado.pdf')]]) {
  test(`Comprimir of ${label} shows each level's real size, the close-up, and downloads a smaller PDF that opens`, async ({ page }, testInfo) => {
    const path = sample === 'photos' ? await photoPdf(testInfo) : sample;
    await open(page, path);
    await openWindow(page);
    await expect(sizeOf(page, '')).toHaveText(/^\d+(,\d)? (KB|MB)$/, { timeout: 20_000 });
    await expect(sizeOf(page, 'high')).toHaveText(/^\d+(,\d)? (KB|MB) · −\d+ %$/, { timeout: 30_000 });
    const shown = await sizeOf(page, 'medium').textContent();
    await level(page, 'Recomendada').click();
    await expect(dialog(page).locator('.dl-compare')).toBeVisible({ timeout: 20_000 });
    await expect(dialog(page).locator('.dl-after-label')).toHaveText('Comprimido');
    const { name, bytes } = await downloadFromWindow(page);
    expect(name).toMatch(/[ _]\(reducido\)\.pdf$/);
    const original = readFileSync(path);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe((await PDFDocument.load(original)).getPageCount());
    expect(bytes.length).toBeLessThan(original.length * 0.95);
    console.log(`[size] ${testInfo.project.name} ${label}: file ${original.length} B, window ${shown}, downloaded ${bytes.length} B`);
    // the smaller copy opens in the app again
    await page.locator('#fileIn').setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
    await expect(thumbnails(page)).toHaveCount(doc.getPageCount());
  });
}

test('Comprimir of a text PDF shows no gain and downloads the normal one', async ({ page }) => {
  await open(page, CONTRACT);
  await openWindow(page);
  await level(page, 'Máxima').click();
  await expect(sizeOf(page, 'high')).toHaveText(/^\d+ KB$/, { timeout: 20_000 });
  await expect(dialog(page).locator('.dl-after-label')).toHaveText('Comprimido (no es más pequeño)', { timeout: 20_000 });
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toBe('contrato-servicios.pdf'); // no space, the same in every browser
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
});

test('Bloqueado writes the filled form into the pages, encrypts it read-only and still opens', async ({ page }) => {
  await open(page, corpus('formulario-acroform.pdf'));
  await openWindow(page);
  await openMore(dialog(page));
  await dialog(page).getByRole('switch', { name: 'Bloqueado' }).check();
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toMatch(/[ _]\(bloqueado\)\.pdf$/);
  const raw = await PDFDocument.load(bytes, { ignoreEncryption: true });
  expect(raw.isEncrypted).toBe(true);
  const p = raw.context.lookup(raw.context.trailerInfo.Encrypt).get(raw.context.obj('P')).asNumber();
  expect(p & (1 << 2)).not.toBe(0); // print
  expect(p & (1 << 3)).toBe(0); // modify
  expect(p & (1 << 8)).toBe(0); // fill in forms
  const doc = await PDFDocument.load(bytes, { password: '' });
  expect(doc.getForm().getFields()).toHaveLength(0);
  // it opens without asking for a password
  await page.locator('#fileIn').setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
  await expect(thumbnails(page)).toHaveCount(doc.getPageCount());
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('page numbers, a watermark and a password: the PDF asks for the password and shows both', async ({ page }) => {
  await open(page, CONTRACT);
  await openWindow(page);
  await openMore(dialog(page));
  await dialog(page).getByLabel('Números de página').selectOption('es');
  await openMore(dialog(page));
  await dialog(page).getByLabel('Marca de agua').fill('COPIA');
  await openMore(dialog(page));
  await dialog(page).getByRole('textbox', { name: /^Contraseña/ }).fill('trastero 4');
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toBe('contrato-servicios.pdf');
  await expect(PDFDocument.load(bytes)).rejects.toThrow();
  const doc = await PDFDocument.load(bytes, { password: 'trastero 4' });
  expect(doc.getPageCount()).toBe(3);
  // the app asks for it when the file is opened again, and opens it with it
  await page.locator('#fileIn').setInputFiles({ name: 'con-clave.pdf', mimeType: 'application/pdf', buffer: bytes });
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').locator('input[type="password"]').fill('trastero 4');
  await page.getByRole('dialog').locator('input[type="password"]').press('Enter');
  await expect(thumbnails(page)).toHaveCount(3);
});

test('a range split into parts downloads a zip with one PDF per part', async ({ page }) => {
  await open(page, CONTRACT);
  await openWindow(page);
  await dialog(page).getByRole('textbox', { name: 'Intervalo' }).fill('1-3');
  await openMore(dialog(page));
  await dialog(page).getByLabel('Dividir').selectOption('ranges');
  await dialog(page).getByRole('textbox', { name: 'Intervalos' }).fill('1, 2-3');
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toMatch(/^contrato-servicios[ _]\(partes\)\.zip$/);
  const files = readZip(bytes);
  expect(Object.keys(files)).toEqual(['contrato-servicios-1.pdf', 'contrato-servicios-2-3.pdf']);
  expect((await PDFDocument.load(files['contrato-servicios-1.pdf'])).getPageCount()).toBe(1);
  expect((await PDFDocument.load(files['contrato-servicios-2-3.pdf'])).getPageCount()).toBe(2);
});

test('a wrong range keeps the window open and says how to write it', async ({ page }) => {
  await open(page, CONTRACT);
  await openWindow(page);
  await dialog(page).getByRole('textbox', { name: 'Intervalo' }).fill('2-9');
  await dialog(page).getByRole('button', { name: 'Descargar', exact: true }).click();
  await expect(dialog(page).locator('.dl-note')).toHaveText('Escribe un intervalo de páginas válido, como 1-3, 5');
});

test('JPG at 300 dpi of one page is one image of that size', async ({ page }) => {
  await open(page, CONTRACT);
  await openWindow(page);
  await dialog(page).getByRole('radio', { name: 'JPG' }).click();
  await dialog(page).getByRole('radio', { name: '300 dpi' }).click();
  await dialog(page).getByRole('textbox', { name: 'Intervalo' }).fill('2');
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toMatch(/^contrato-servicios[ _]p2\.jpg$/);
  expect([bytes[0], bytes[1]]).toEqual([0xff, 0xd8]);
  // the size of the frame: an A4 page at 300 dpi is about 2480 pixels wide
  let i = 2;
  while (i < bytes.length && !(bytes[i] === 0xff && bytes[i + 1] >= 0xc0 && bytes[i + 1] <= 0xc2)) i += 2 + bytes.readUInt16BE(i + 2);
  const width = bytes.readUInt16BE(i + 7);
  expect(width).toBeGreaterThan(2400);
  expect(width).toBeLessThan(2600);
});

test('Word, Excel, EPUB, Markdown, HTML and Text carry the text of the PDF', async ({ page }) => {
  await open(page, CONTRACT);
  const first = 'CONTRATO DE PRESTACIÓN DE SERVICIOS'; // the title of the sample
  const part = { docx: 'word/document.xml', xlsx: 'xl/worksheets/sheet1.xml', epub: 'OEBPS/page-1.xhtml' };
  for (const [format, ext] of [['Word', 'docx'], ['Excel', 'xlsx'], ['EPUB', 'epub'], ['Markdown', 'md'], ['HTML', 'html'], ['Texto', 'txt']]) {
    await openWindow(page);
    await dialog(page).getByRole('radio', { name: format, exact: true }).click();
    const { name, bytes } = await downloadFromWindow(page);
    expect(name).toBe(`contrato-servicios.${ext}`);
    const files = part[ext] ? readZip(bytes) : null;
    const text = files ? new TextDecoder().decode(files[part[ext]]) : bytes.toString('utf8');
    expect(text, format).toContain(first);
    if (ext === 'docx') expect(text).toContain('<w:p>');
    if (ext === 'xlsx') expect(Object.keys(files).filter(n => n.startsWith('xl/worksheets/'))).toHaveLength(3);
    if (ext === 'epub') expect(Object.keys(files)[0]).toBe('mimetype');
    if (ext === 'html') expect(text).toMatch(/^<!doctype html>/);
  }
});

test('PowerPoint has one slide per page with the page as a picture; HEIC is not offered', async ({ page }) => {
  await open(page, CONTRACT);
  await openWindow(page);
  await expect(dialog(page).getByRole('radio', { name: 'HEIC' })).toHaveCount(0);
  await dialog(page).getByRole('radio', { name: 'PowerPoint' }).click();
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toBe('contrato-servicios.pptx');
  const files = readZip(bytes);
  expect(Object.keys(files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))).toHaveLength(3);
  const picture = files['ppt/media/image1.jpeg'];
  expect([picture[0], picture[1]]).toEqual([0xff, 0xd8]);
  expect(picture.length).toBeGreaterThan(20_000);
});

test('the close button closes the window', async ({ page }) => {
  await open(page, CONTRACT);
  await openWindow(page);
  await dialog(page).getByRole('button', { name: 'Cerrar' }).click();
  await expect(dialog(page)).toBeHidden();
});

test('Hacer buscables writes an invisible text layer on the scan', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, corpus('escaneado.pdf'));
  await openWindow(page);
  await openMore(dialog(page));
  await dialog(page).getByText('Hacer buscables las páginas escaneadas').click();
  const { bytes } = await downloadFromWindow(page);
  const doc = await PDFDocument.load(bytes);
  const content = doc.context.enumerateIndirectObjects().map(([, obj]) => obj).filter(obj => obj instanceof PDFRawStream)
    .map(obj => { try { return Buffer.from(decodePDFRawStream(obj).decode()).toString('latin1'); } catch { return ''; } }).join('\n');
  expect(content).toMatch(/3 Tr[\s\S]*Tj/);
});

test('Para la administración gives a plain name and no password', async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, corpus('escaneado.pdf'));
  await openWindow(page);
  await openMore(dialog(page));
  await dialog(page).getByLabel('Para la administración').selectOption('2');
  await expect(dialog(page).getByRole('textbox', { name: /^Contraseña/ })).toBeDisabled();
  await expect(dialog(page).locator('.dl-gov-note')).toBeVisible();
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toBe('escaneado.pdf');
  expect(bytes.length).toBeLessThan(2_000_000);
  expect((await PDFDocument.load(bytes, { ignoreEncryption: true })).isEncrypted).toBe(false);
});

test('with a digital signature, a choice that writes the PDF says it breaks it', async ({ page }) => {
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(corpus('firmado.pdf'));
  await expect(thumbnails(page)).toHaveCount(1);
  await openWindow(page);
  const note = dialog(page).locator('.dl-note');
  await expect(note).toBeHidden();
  await openMore(dialog(page));
  await dialog(page).getByRole('switch', { name: 'Bloqueado' }).check();
  await expect(note).toHaveText('Rompe la firma digital');
  await openMore(dialog(page));
  await dialog(page).getByRole('switch', { name: 'Bloqueado' }).uncheck();
  await expect(note).toBeHidden();
  await openMore(dialog(page));
  await dialog(page).getByLabel('Marca de agua').fill('COPIA');
  await expect(note).toHaveText('Rompe la firma digital');
  await dialog(page).getByRole('button', { name: 'Cancelar' }).click();
});

/* The storage contract filled and signed by the sender, sent to Laura and signed by her in a second page. */
async function signedSend(page, browser, api, project) {
  await open(page, STORAGE);
  await fillFirstTime(page);
  await todayDate(page);
  await pressMain(page, 'Firmar por mí', () => expect(dialog(page)).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog(page).getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog(page)).toBeHidden();
  await pressMain(page, 'Enviar', () => expect(dialog(page)).toBeVisible({ timeout: 2000 }));
  await dialog(page).getByLabel('Quién firma').fill('Laura');
  await dialog(page).getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(dialog(page).getByLabel('Enlace para firmar')).toHaveValue(/\/firmar\/#\S+/);
  const link = await dialog(page).getByLabel('Enlace para firmar').inputValue();
  await dialog(page).getByRole('button', { name: /Cancelar|Cerrar|Listo/ }).first().click();

  // Laura signs on her phone, as the link is meant for
  const phone = await browser.newContext({ ...devices[project === 'webkit' ? 'iPhone 15' : 'Pixel 7'], locale: 'es-ES', reducedMotion: 'reduce' });
  const laura = await phone.newPage();
  await api.serve(laura);
  await laura.goto(link);
  const blanks = laura.locator('.sg-blank');
  for (let i = 0, n = await blanks.count(); i < n; i++) {
    await blanks.nth(i).click();
    await laura.locator('#sgEditIn').fill(`Dato ${i + 1}`);
    await laura.getByRole('button', { name: 'Listo', exact: true }).click();
  }
  const pad = await laura.locator('#sgPad canvas').boundingBox();
  await laura.mouse.move(pad.x + 20, pad.y + 20);
  await laura.mouse.down();
  await laura.mouse.move(pad.x + 120, pad.y + 60, { steps: 6 });
  await laura.mouse.up();
  await laura.getByRole('checkbox', { name: 'Acepto firmar este documento de forma electrónica' }).check();
  await laura.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
  await phone.close();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Laura lo ha firmado', { exact: false }).first()).toBeVisible(); // the nav button goes back to «Enviar» and the chat says who signed (a422af5)
}

test('Registro de firma appears with a signed send and downloads only the record page; the signed PDF has no record page', async ({ page, browser, api }, testInfo) => {
  await open(page, STORAGE);
  await openWindow(page);
  await expect(dialog(page).getByRole('radio', { name: 'Registro de firma' })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Cancelar' }).click();

  await signedSend(page, browser, api, testInfo.project.name);
  await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
  await expect(dialog(page).getByRole('heading', { name: 'Descargar' })).toBeVisible();
  await dialog(page).getByRole('radio', { name: 'Registro de firma' }).click();
  await expect(dialog(page).getByRole('radiogroup', { name: 'Páginas' })).toBeHidden();
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toMatch(/[ _]\(registro[ _]de[ _]firma\)\.pdf$/);
  const doc = await PDFDocument.load(bytes);
  expect(doc.getPageCount()).toBe(1);
  expect(doc.getTitle()).toBe('Registro de firma');
  expect(new TextDecoder('latin1').decode(bytes)).not.toContain('/AcroForm');

  // the signed PDF stays clean: the pages Laura signed, without the record
  const signed = await PDFDocument.load(Buffer.from(api.callsTo('POST', '/api/sign-requests/signer/sign')[0].body.document, 'base64'));
  await expect(thumbnails(page)).toHaveCount(signed.getPageCount());
  await expect(dialog(page)).toBeHidden();
  await expect(async () => {
    await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
    await expect(dialog(page).getByRole('heading', { name: 'Descargar' })).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await dialog(page).getByRole('radio', { name: 'PDF', exact: true }).click();
  const pdf = await downloadFromWindow(page);
  expect(pdf.name).not.toMatch(/registro/);
  const out = await PDFDocument.load(pdf.bytes);
  expect(out.getPageCount()).toBe(signed.getPageCount());
  expect(out.getTitle() ?? '').not.toBe('Registro de firma');
});
