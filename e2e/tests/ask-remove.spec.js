import { test, expect, actions } from '../fixtures/fake-api.js';
import { FORM } from '../fixtures/samples.js';
import { DETAILS, askBox, askWhenFree, openApp, openPdf } from '../fixtures/app.js';

const ask = async (page, text) => {
  await askBox(page).fill(text);
  await page.getByRole('button', { name: 'Enviar petición' }).click();
};

test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough: the step runs the same removal as Borrar');

test('«quita mi firma» sends what was added and removes the signature in one undo step', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  const signatures = page.locator('#pages .pl-sig');

  api.replyAsk(actions({ name: 'sign', input: {} }));
  await ask(page, 'fírmalo');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await dialog.getByLabel('Tu nombre').fill(DETAILS.Nombre);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(signatures).toHaveCount(1);

  api.replyAsk(actions({ name: 'remove_items', input: { type: 'signature', which: 'all' } }));
  await askWhenFree(page, api, 'quita mi firma');
  await expect(signatures).toHaveCount(0);
  const sent = api.callsTo('POST', '/api/ask').at(-1).body;
  expect(sent.items).toEqual([{ type: 'signature', page: 1, id: expect.stringMatching(/^[0-9a-z]+$/) }]);
  // The same toast as Borrar; its one Deshacer brings it back.
  await expect(page.locator('.toast')).toContainText('Quitado');
  await page.locator('.toast').getByRole('button', { name: 'Deshacer' }).click();
  await expect(signatures).toHaveCount(1);
});

test('with nothing of that kind added, the box says so and changes nothing', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  api.replyAsk(actions({ name: 'remove_items', input: { type: 'date', which: 'all' } }));
  await ask(page, 'quita la fecha');
  await expect(page.locator('#askOut')).toContainText('No hay ninguna fecha añadida.');
  expect(api.callsTo('POST', '/api/ask')[0].body.items).toEqual([]);
});
