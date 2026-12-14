import { test, expect } from '../fixtures/fake-api.js';
import { DETAILS, fillDetails, openApp } from '../fixtures/app.js';

test('Olvidar calls DELETE /api/me with the client id and empties Tus datos', async ({ page, api }) => {
  await openApp(page);
  const dialog = page.getByRole('dialog');

  await page.getByRole('button', { name: 'Tus datos' }).click();
  await expect(dialog.getByText('Aún no hay nada guardado')).toBeVisible();
  await fillDetails(page, { Nombre: DETAILS.Nombre, Correo: DETAILS.Correo });
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.getByText('Datos guardados en este navegador')).toBeVisible();

  await page.getByRole('button', { name: 'Tus datos' }).click();
  await expect(dialog.getByLabel('Nombre', { exact: true })).toHaveValue(DETAILS.Nombre);
  expect(api.callsTo('DELETE', '/api/me')).toHaveLength(0);
  await dialog.getByRole('button', { name: 'Olvidar' }).click();

  await expect(page.getByText('Datos olvidados en este navegador')).toBeVisible();
  const [call] = api.callsTo('DELETE', '/api/me');
  expect(api.callsTo('DELETE', '/api/me')).toHaveLength(1);
  expect(call.headers['x-client-id']).toMatch(/\S/);

  await page.getByRole('button', { name: 'Tus datos' }).click();
  await expect(dialog.getByText('Aún no hay nada guardado')).toBeVisible();
  await expect(dialog.getByLabel('Nombre', { exact: true })).toHaveValue('');
  await expect(dialog.getByLabel('Correo')).toHaveValue('');
});
