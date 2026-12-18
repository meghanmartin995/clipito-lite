import { readFileSync } from 'node:fs';
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { corpus } from '../fixtures/samples.js';
import { DETAILS, fillFirstTime, openApp, openPdf, pressMain, thumbnails, drawSignature } from '../fixtures/app.js';

/* The corpus of hard cases (docs/samples/corpus) in a real browser: each file opens without errors in the console and takes its path,
   filled and signed or one line that says what is wrong and what to do. web/src/corpus.test.js covers every file one by one;
   here they run in Chromium only, because the other browsers run the same code and the CI has a time limit. */
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'The corpus runs in desktop Chromium');

/* The details a form of the corpus asks for. */
const ASKED = { Nombre: DETAILS.Nombre, 'DNI / NIE': DETAILS['DNI / NIE'], Domicilio: DETAILS.Domicilio, Correo: DETAILS.Correo };

/* What goes wrong in the page: uncaught errors and console errors. The app's ping to the API and the favicon are not about PDFs. */
function watch(page) {
  const problems = [];
  page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    if (/\/healthz|favicon/.test(message.location().url)) return;
    problems.push(`console: ${message.text()}`);
  });
  return problems;
}

const toast = page => page.locator('.toast');

/* After signing, the main button is Descargar; it opens the download window, whose Descargar saves the PDF. Returns the parsed file. */
async function downloadSigned(page) {
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Descargar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Descargar', exact: true }).click();
  const bytes = readFileSync(await (await download).path());
  return PDFDocument.load(bytes);
}

/* The first page is drawn: a canvas in its sheet and no notice that it could not be shown. */
async function expectDrawn(page) {
  await expect(page.locator('#pages .pdfpage canvas').first()).toBeAttached({ timeout: 10_000 });
  await expect(page.locator('#pages .pdffail')).toHaveCount(0);
}

test('AcroForm: Rellenar por mí fills its fields and ticks the DNI box, Firmar por mí signs it, and the download keeps both', async ({ page }) => {
  const problems = watch(page);
  await openApp(page);
  await openPdf(page, corpus('formulario-acroform.pdf'));
  await expectDrawn(page);
  await fillFirstTime(page, ASKED);
  await expect(page.locator('#pages').getByText(DETAILS.Nombre)).toBeVisible();

  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(page.getByText('Firmado', { exact: true })).toBeVisible();

  const pdf = await downloadSigned(page);
  const form = pdf.getForm();
  expect(['nombre', 'dni', 'domicilio', 'correo'].map(name => form.getTextField(name).getText())).toEqual([
    DETAILS.Nombre, DETAILS['DNI / NIE'], DETAILS.Domicilio, DETAILS.Correo,
  ]);
  expect(form.getTextField('fecha').getText()).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  expect(['tipo_dni', 'tipo_nie', 'tipo_pasaporte'].map(name => form.getCheckBox(name).isChecked())).toEqual([true, false, false]);
  expect(pdf.getPage(0).node.Resources().lookup(PDFName.of('XObject')).keys().length).toBeGreaterThan(0); // the signature image
  expect(problems).toEqual([]);
});

test('contraseña: asks for it, says when it is wrong and opens with the right one', async ({ page }) => {
  const problems = watch(page);
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(corpus('con-contrasena.pdf'));
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Este PDF tiene contraseña');
  await dialog.getByLabel('Contraseña', { exact: true }).fill('mal');
  await dialog.getByRole('button', { name: 'Abrir' }).click();
  await expect(dialog.getByText('Contraseña incorrecta. Prueba otra vez')).toBeVisible();
  await dialog.getByLabel('Contraseña', { exact: true }).fill('clipito');
  await dialog.getByRole('button', { name: 'Abrir' }).click();
  await expect(thumbnails(page)).toHaveCount(1);
  await expectDrawn(page);
  expect(problems).toEqual([]);
});

test('dañado: a cut-off PDF opens repaired and says so; one that cannot be read says to ask for another copy', async ({ page }) => {
  const problems = watch(page);
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(corpus('truncado.pdf'));
  await expect(thumbnails(page)).toHaveCount(2);
  await expect(toast(page)).toHaveText('Este PDF estaba dañado. Se ha recuperado lo que se podía leer.');
  await expectDrawn(page);

  await openApp(page);
  await page.locator('#fileIn').setInputFiles(corpus('ilegible.pdf'));
  await expect(toast(page)).toHaveText('Este PDF está dañado y no se puede abrir. Pide otra copia.');
  await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('XFA dinámico: shows its page and says how to get a PDF that can be filled', async ({ page }) => {
  const problems = watch(page);
  await openApp(page);
  await openPdf(page, corpus('xfa-dinamico.pdf'));
  await expectDrawn(page);
  await expect(toast(page)).toHaveText('Este formulario XFA no se rellena aquí. Ábrelo en Adobe Reader e imprímelo como PDF.');
  expect(problems).toEqual([]);
});

test('escaneado: the scan is read with OCR and Rellenar por mí writes in its blanks', async ({ page }) => {
  test.setTimeout(90_000);
  const problems = watch(page);
  await openApp(page);
  await openPdf(page, corpus('escaneado.pdf'));
  await expectDrawn(page);
  await expect(toast(page)).toHaveText('Texto leído. Ya se puede rellenar.', { timeout: 60_000 });
  await fillFirstTime(page, ASKED);
  for (const value of Object.values(ASKED)) await expect(page.locator('#pages').getByText(value)).toBeVisible();
  expect(problems).toEqual([]);
});

test('largo: 150 pages show at once and only the thumbnails in view are drawn', async ({ page }) => {
  const problems = watch(page);
  await openApp(page);
  const start = Date.now();
  await page.locator('#fileIn').setInputFiles(corpus('largo-150.pdf'));
  await expect(thumbnails(page)).toHaveCount(150);
  await expectDrawn(page);
  expect(Date.now() - start).toBeLessThan(3000);
  expect(await page.locator('#rail canvas').count()).toBeLessThan(40);
  expect(problems).toEqual([]);
});

/* Files that only need to open and be shown here; their filling and signing is checked in web/src/corpus.test.js. */
const OPEN_ONLY = [
  ['pdfa.pdf', 1], ['girado-apaisado.pdf', 3], ['no-latino.pdf', 1], ['actualizaciones.pdf', 2], ['xref-roto.pdf', 2],
  ['solo-propietario.pdf', 1], ['xfa-hibrido.pdf', 1], ['foto-papel.jpg', 1], ['firmado.pdf', 1],
];

test('the other files of the corpus open and are drawn without errors; a signed one warns', async ({ page }) => {
  test.setTimeout(60_000);
  const problems = watch(page);
  for (const [name, count] of OPEN_ONLY) {
    await openApp(page);
    await page.locator('#fileIn').setInputFiles(corpus(name));
    await expect(thumbnails(page), name).toHaveCount(count);
    await expectDrawn(page);
    if (name === 'firmado.pdf') await expect(toast(page)).toHaveText('Este PDF tiene firma digital: cambiarlo rompe la firma');
    if (name === 'no-latino.pdf') await expect(page.locator('#pages .pdftext')).toContainText('Заявление');
  }
  expect(problems).toEqual([]);
});
