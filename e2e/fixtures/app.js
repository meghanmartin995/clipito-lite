import { readFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import { expect } from './fake-api.js';

/* What the details window asks for, by its labels. */
export const DETAILS = {
  Nombre: 'Laura Martín Ruiz',
  'DNI / NIE': '12345678Z',
  Domicilio: 'Calle del Pez 14, 28004 Madrid',
  Correo: 'laura@correo.es',
  Teléfono: '600 000 000',
  IBAN: 'ES00 0000 0000 0000 0000 0000',
};

export const askBox = page => page.getByRole('textbox', { name: 'Di lo que necesitas' });
export const thumbnails = page => page.locator('#rail').getByLabel(/^Página \d+$/);

/* Opens a PDF from the home screen of the app and waits until the document view shows its pages. */
export async function openPdf(page, path) {
  const { pageCount } = await readPdf(path);
  await page.locator('#fileIn').setInputFiles(path);
  await expect(thumbnails(page)).toHaveCount(pageCount);
  await expect(page.locator('#pages .sheet')).toHaveCount(pageCount);
}

export async function openApp(page) {
  await page.goto('/app/');
  await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
}

export async function readPdf(path) {
  const pdf = await PDFDocument.load(readFileSync(path));
  return { pageCount: pdf.getPageCount(), pdf };
}

/* The app ignores a second press of its main button within 450 ms, so a press made right after another one
   is repeated until the state the person expects shows up. */
export async function pressMain(page, name, reached) {
  await expect(async () => {
    await page.getByRole('button', { name, exact: true }).click();
    await reached();
  }).toPass({ timeout: 15_000 });
}

export async function fillDetails(page, details = DETAILS) {
  const dialog = page.getByRole('dialog');
  // The window moves the focus to its first field one frame after opening; a field filled before that gets the text of the next one.
  await expect(dialog.locator('input').first()).toBeFocused();
  // The window can redraw while it is being filled on a slow machine, so each value is filled again until it holds.
  for (const [label, value] of Object.entries(details)) {
    const input = dialog.getByLabel(label, { exact: true });
    await expect(async () => {
      await input.fill(value);
      await expect(input).toHaveValue(value, { timeout: 500 });
    }).toPass({ timeout: 10_000 });
  }
  for (const [label, value] of Object.entries(details)) {
    await expect(dialog.getByLabel(label, { exact: true })).toHaveValue(value);
  }
}

/* Fills the details window that Rellenar por mí opens and confirms it. */
export async function fillFirstTime(page, details = DETAILS) {
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Rellenar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await fillDetails(page, details);
  await dialog.getByRole('button', { name: 'Rellenar', exact: true }).click();
  await expect(dialog).toBeHidden();
}

/* Downloads the open document as PDF through the download window; returns the parsed file. */
export async function downloadPdf(page) {
  await page.getByRole('button', { name: 'Descargar', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Descargar', exact: true }).click();
  const file = await download;
  const bytes = readFileSync(await file.path());
  return { name: file.suggestedFilename(), bytes, pdf: await PDFDocument.load(bytes) };
}
