import { test, expect, actions } from '../fixtures/fake-api.js';
import { FORM } from '../fixtures/samples.js';
import { DETAILS, askBox, detailAsk, fillFirstTime, openApp, openPdf, drawSignature } from '../fixtures/app.js';

const ask = async (page, text) => {
  await askBox(page).fill(text);
  await page.getByRole('button', { name: 'Enviar petición' }).click();
};

test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough: the question is the same toast as the side question');

// #182: a saved detail never changes without a yes that names the field and the value.
test('set_detail asks «¿Cambiar tu DNI a 4471?»: Cancelar keeps the DNI, Cambiar saves it', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  await fillFirstTime(page, DETAILS, { date: false }); // this test answers the date itself
  // the form has a date: the fill asks for it after the details, and a request typed meanwhile would be read as the date
  await expect(detailAsk(page)).toContainText('¿Pongo la fecha de hoy?');
  await detailAsk(page).getByRole('button', { name: 'Sí', exact: true }).click();
  await expect(detailAsk(page).filter({ hasText: '¿Pongo la fecha de hoy?' })).toHaveCount(0);
  const sheets = page.locator('#pages');
  await expect(sheets).toContainText(DETAILS['DNI / NIE']);

  const change = actions({ name: 'set_detail', input: { key: 'id', value: '4471' } });
  api.replyAsk(change);
  await ask(page, 'cambia mi dni a 4471');
  const toast = page.locator('.toast');
  await expect(toast).toContainText('¿Cambiar tu DNI a 4471?');
  await expect(toast.getByRole('button')).toHaveText(['Cancelar', 'Cambiar']);
  await toast.getByRole('button', { name: 'Cancelar' }).click();
  await expect(toast).toBeHidden();
  await expect(sheets).toContainText(DETAILS['DNI / NIE']);
  await expect(sheets).not.toContainText('4471');

  api.replyAsk(change);
  await ask(page, 'cambia mi dni a 4471');
  await page.locator('.toast').getByRole('button', { name: 'Cambiar' }).click();
  await expect(sheets).toContainText('4471');
  await expect(sheets).not.toContainText(DETAILS['DNI / NIE']);
});

// #182: «rellénalo, fírmalo y mándaselo a Lucía» without a saved signature: the signature window, then Enviar with Lucía.
test('after the signature window saves, the request goes on with its next steps', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'signature' } }, { name: 'send', input: { signer: 'Lucía' } }));
  await ask(page, 'fírmalo y mándaselo a Lucía para que firme');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(page.getByRole('dialog').getByLabel('Quién firma')).toHaveValue('Lucía');
});

test('closing the signature window without saving stops the request there', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'signature' } }, { name: 'send', input: { signer: 'Lucía' } }));
  await ask(page, 'fírmalo y mándaselo a Lucía para que firme');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.locator('.agent', { hasText: 'cancelado' })).toHaveCount(1);
  await expect(page.getByRole('dialog')).toBeHidden();
});
