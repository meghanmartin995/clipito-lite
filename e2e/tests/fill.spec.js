import { test, expect } from '../fixtures/fake-api.js';
import { FORM } from '../fixtures/samples.js';
import { DETAILS, downloadPdf, fillFirstTime, openApp, openPdf, pressMain } from '../fixtures/app.js';

const fieldsOf = pdf => Object.fromEntries(pdf.getForm().getFields().map(field => [field.getName(), field.getText?.() ?? '']));

test('Rellenar por mí asks for the details the first time and fills the second time', async ({ page }) => {
  await openApp(page);
  await openPdf(page, FORM);
  const dialog = page.getByRole('dialog');
  const pages = page.locator('#pages');

  // First time: nothing is saved, so the app asks before it fills.
  await pressMain(page, 'Rellenar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await expect(dialog.getByRole('heading')).toHaveText('Este documento pide 6 datos');
  await expect(pages.getByText(DETAILS.Nombre)).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await fillFirstTime(page);
  await expect(pages.getByText(DETAILS.Nombre)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Firmar por mí' })).toBeVisible();

  // Second time: a new document is filled with the saved details, without a window.
  await page.reload();
  await openPdf(page, FORM);
  await pressMain(page, 'Rellenar por mí', () => expect(pages.getByText(DETAILS.Nombre)).toBeVisible({ timeout: 2000 }));
  await expect(dialog).toHaveCount(0);
  for (const value of Object.values(DETAILS)) await expect(pages.getByText(value)).toBeVisible();

  // "Nombre del alumno" is not one of the saved details: it stays empty in the downloaded PDF.
  const { pdf } = await downloadPdf(page);
  expect(fieldsOf(pdf)).toMatchObject({
    nombre: DETAILS.Nombre, dni: DETAILS['DNI / NIE'], domicilio: DETAILS.Domicilio,
    correo: DETAILS.Correo, telefono: DETAILS.Teléfono, iban: DETAILS.IBAN, alumno: '',
  });
});
