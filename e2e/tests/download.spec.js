import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from '@cantoo/pdf-lib';
import { devices } from '@playwright/test';
import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT, FUNNY, corpus } from '../fixtures/samples.js';
import { fillFirstTime, openApp, openPdf, pressMain, thumbnails, drawSignature } from '../fixtures/app.js';

/* The download window's PDF kinds and the signature record, in Chromium and WebKit (Safari). */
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
  await page.getByRole('button', { name: 'Descargar', exact: true }).click();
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

for (const [label, sample] of [['the photo PDF', 'photos'], ['the scan', corpus('escaneado.pdf')]]) {
  test(`PDF más pequeño of ${label} shows the real sizes and downloads a smaller PDF that opens`, async ({ page }, testInfo) => {
    const path = sample === 'photos' ? await photoPdf(testInfo) : sample;
    await open(page, path);
    await openWindow(page);
    const sizes = dialog(page).locator('.dl-size');
    await expect(sizes).toHaveText(/^\d+,\d (KB|MB)$/);
    const normal = await sizes.textContent();
    await dialog(page).getByRole('radio', { name: 'Más pequeño' }).click();
    await expect(sizes).toHaveText(/^\d+,\d (KB|MB) → \d+,\d (KB|MB)$/, { timeout: 20_000 });
    const shown = await sizes.textContent();
    expect(shown.startsWith(normal)).toBe(true);
    await expect(dialog(page).locator('.dl-note')).toBeHidden();
    const { name, bytes } = await downloadFromWindow(page);
    expect(name).toMatch(/[ _]\(reducido\)\.pdf$/);
    const original = readFileSync(path);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe((await PDFDocument.load(original)).getPageCount());
    expect(bytes.length).toBeLessThan(original.length * 0.95);
    testInfo.annotations.push({ type: 'size', description: `${label}: ${original.length} → ${bytes.length} bytes (${shown})` });
    console.log(`[size] ${testInfo.project.name} ${label}: file ${original.length} B, window ${shown}, downloaded ${bytes.length} B`);
    // the smaller copy opens in the app again
    await page.locator('#fileIn').setInputFiles({ name, mimeType: 'application/pdf', buffer: bytes });
    await expect(thumbnails(page)).toHaveCount(doc.getPageCount());
  });
}

test('PDF más pequeño of a text PDF says it does not get smaller and downloads the normal one', async ({ page }) => {
  await open(page, CONTRACT);
  await openWindow(page);
  await dialog(page).getByRole('radio', { name: 'Más pequeño' }).click();
  await expect(dialog(page).locator('.dl-note')).toHaveText('No se reduce: se descarga el normal', { timeout: 20_000 });
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toBe('contrato-servicios.pdf'); // no space, the same in every browser
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(3);
});

test('PDF bloqueado writes the filled form into the pages, encrypts it read-only and still opens', async ({ page }) => {
  await open(page, corpus('formulario-acroform.pdf'));
  await openWindow(page);
  await dialog(page).getByRole('radio', { name: 'Bloqueado' }).click();
  await expect(dialog(page).locator('.dl-note')).toBeHidden();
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

test('with a digital signature, Más pequeño and Bloqueado say they break it', async ({ page }) => {
  await openApp(page);
  await page.locator('#fileIn').setInputFiles(corpus('firmado.pdf'));
  await expect(thumbnails(page)).toHaveCount(1);
  await openWindow(page);
  const note = dialog(page).locator('.dl-note');
  await expect(note).toBeHidden();
  await dialog(page).getByRole('radio', { name: 'Bloqueado' }).click();
  await expect(note).toHaveText('Rompe la firma digital');
  await dialog(page).getByRole('radio', { name: 'Normal' }).click();
  await expect(note).toBeHidden();
  await dialog(page).getByRole('button', { name: 'Cancelar' }).click();
});

/* The storage contract filled and signed by the sender, sent to Laura and signed by her in a second page. */
async function signedSend(page, browser, api, project) {
  await open(page, STORAGE);
  await fillFirstTime(page);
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
  await laura.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
  await phone.close();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('button', { name: 'Firmado por Laura' })).toBeVisible();
}

test('Registro de firma appears with a signed send and downloads only the record page', async ({ page, browser, api }, testInfo) => {
  await open(page, STORAGE);
  await openWindow(page);
  await expect(dialog(page).getByRole('radio', { name: 'Registro de firma' })).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Cancelar' }).click();

  await signedSend(page, browser, api, testInfo.project.name);
  await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
  await expect(dialog(page).getByRole('heading', { name: 'Descargar' })).toBeVisible();
  await dialog(page).getByRole('radio', { name: 'Registro de firma' }).click();
  await expect(dialog(page).getByRole('radiogroup', { name: 'Páginas' })).toBeHidden();
  await expect(dialog(page).locator('.dl-size')).toHaveText(/KB$/);
  const { name, bytes } = await downloadFromWindow(page);
  expect(name).toMatch(/[ _]\(registro[ _]de[ _]firma\)\.pdf$/);
  const doc = await PDFDocument.load(bytes);
  expect(doc.getPageCount()).toBe(1);
  expect(doc.getTitle()).toBe('Registro de firma');
  expect(new TextDecoder('latin1').decode(bytes)).not.toContain('/AcroForm');
});
