import { test, expect, actions } from '../fixtures/fake-api.js';
import { FORM } from '../fixtures/samples.js';
import { askBox, openApp, openPdf } from '../fixtures/app.js';

test.skip(({ browserName }) => browserName !== 'chromium', 'one browser is enough: the signature window is the same as Firmar por mí');

// #210: without a saved signature, «fírmalo» opens Tu firma (never «no tienes firma»); a drawn signature signs on Firmar.
test('«fírmalo» without a saved signature opens Tu firma, and a drawn signature signs', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, FORM);
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'signature' } }));
  await askBox(page).fill('fírmalo');
  await page.getByRole('button', { name: 'Enviar petición' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await dialog.getByRole('button', { name: 'Dibujar', exact: true }).click(); // after #203 it opens there already
  const pad = await dialog.locator('.pad canvas').boundingBox();
  await page.mouse.move(pad.x + 20, pad.y + 20);
  await page.mouse.down();
  await page.mouse.move(pad.x + 140, pad.y + 60, { steps: 8 });
  await page.mouse.up();
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();

  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  expect(api.callsTo('POST', '/api/ask').at(-1).body.has_signature).toBe(false);
});
