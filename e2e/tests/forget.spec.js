import { test, expect } from '../fixtures/fake-api.js';
import { FORM } from '../fixtures/samples.js';
import { DETAILS, fillFirstTime, openApp, openPdf, thumbnails } from '../fixtures/app.js';

/* Olvidar asks first, in the same window: «Borrar» confirms. */
async function forget(dialog) {
  await dialog.getByRole('button', { name: 'Olvidar' }).click();
  await dialog.getByRole('button', { name: 'Borrar', exact: true }).click();
}

test('Olvidar calls DELETE /api/me with the client id, empties Tus datos and Archivos', async ({ page, api }) => {
  await openApp(page);
  const dialog = page.getByRole('dialog');

  // Nothing saved yet: Tus datos and Tus archivos are not shown.
  await expect(page.getByRole('button', { name: 'Tus datos' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Tus archivos' })).toBeHidden();

  await openPdf(page, FORM);
  await fillFirstTime(page);
  await page.getByRole('button', { name: 'Archivos' }).first().click();
  await expect(page.getByRole('heading', { name: 'Tus archivos' })).toBeVisible();
  await expect(page.locator('[data-open]:visible')).toHaveCount(1);

  await page.getByRole('button', { name: 'Tus datos' }).click();
  await expect(dialog.getByLabel('Nombre', { exact: true })).toHaveValue(DETAILS.Nombre);
  expect(api.callsTo('DELETE', '/api/me')).toHaveLength(0);
  await forget(dialog);

  await expect(page.getByText('Datos olvidados en este navegador')).toBeVisible();
  const [call] = api.callsTo('DELETE', '/api/me');
  expect(api.callsTo('DELETE', '/api/me')).toHaveLength(1);
  expect(call.headers['x-client-id']).toMatch(/\S/);

  // Everything is gone from the browser and the home hides both sections again.
  await expect(page.getByRole('button', { name: 'Tus datos' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Tus archivos' })).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tus archivos' })).toBeHidden();
  await expect(page.locator('[data-open]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tus datos' })).toBeHidden();
});

test('with only a file saved, Tus datos shows Olvidar and it removes the file', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  await page.getByRole('button', { name: 'Archivos' }).first().click();
  await expect(page.locator('[data-open]:visible')).toHaveCount(1);

  // no details, signature or certificate: the saved file alone is something to forget
  await page.getByRole('button', { name: 'Tus datos' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Nombre', { exact: true })).toHaveValue('');
  await forget(dialog);
  await expect(page.getByText('Datos olvidados en este navegador')).toBeVisible();
  expect(api.callsTo('DELETE', '/api/me')).toHaveLength(1);
  await expect(page.locator('[data-open]:visible')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Tus datos' })).toBeHidden();
  await page.reload();
  await expect(page.locator('[data-open]')).toHaveCount(0);
});

test('Olvidar asks first in the same window; Cancelar keeps everything', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  await fillFirstTime(page);
  await page.getByRole('button', { name: 'Archivos' }).first().click();
  await page.getByRole('button', { name: 'Tus datos' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Olvidar' }).click();

  const question = dialog.getByRole('group');
  await expect(question).toContainText('¿Borrar tus datos, archivos y envíos de este navegador y del servidor?');
  await expect(question.getByRole('button')).toHaveText(['Cancelar', 'Borrar']);
  await expect(dialog.getByRole('button', { name: 'Guardar' })).toBeHidden();
  for (const button of await question.getByRole('button').all()) await expect(button).toHaveCSS('text-decoration-line', 'none');
  await page.screenshot({ path: test.info().outputPath('olvidar.png') });

  await question.getByRole('button', { name: 'Cancelar' }).click();
  await expect(question).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Guardar' })).toBeVisible();
  await expect(dialog.getByLabel('Nombre', { exact: true })).toHaveValue(DETAILS.Nombre);
  expect(api.callsTo('DELETE', '/api/me')).toHaveLength(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-open]:visible')).toHaveCount(1);
});

test('after Olvidar the same PDF opens again at once, without reloading', async ({ page }) => {
  await openApp(page);
  await openPdf(page, FORM);
  await page.getByRole('button', { name: 'Archivos' }).first().click();
  await page.getByRole('button', { name: 'Tus datos' }).click();
  await forget(page.getByRole('dialog'));
  await expect(page.getByText('Datos olvidados en este navegador')).toBeVisible();
  // the forgotten card is gone from the list, not only hidden
  await expect(page.locator('[data-open]')).toHaveCount(0);

  // the same file again, straight into the input, as a script or a second choice of the same file does
  await page.locator('#fileIn').setInputFiles(FORM);
  await expect(page.locator('#doc')).toHaveClass(/\bon\b/);
  await expect(thumbnails(page)).toHaveCount(1);
  await expect(page.locator('#pages .sheet')).toHaveCount(1);
});
