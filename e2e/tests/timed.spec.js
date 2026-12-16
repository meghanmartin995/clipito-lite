import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { DETAILS, drawSignature, fillFirstTime, openApp, openPdf, pressMain } from '../fixtures/app.js';

/* PRD success measure: fill and sign in under 60 seconds. The clock runs from choosing the file to the signature on the page,
   with the details window of the first time included; the time goes to the report as an annotation and an attachment. */
const LIMIT_MS = 60_000;

test('open, fill and sign a real form in under 60 seconds', async ({ page }, testInfo) => {
  await openApp(page);
  const started = Date.now();

  await openPdf(page, CONTRACT);
  await fillFirstTime(page);
  await expect(page.locator('#pages .fillspot').getByText(DETAILS.Nombre, { exact: true }).first()).toBeVisible();
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(page.locator('#pages .pl-sig img')).toBeVisible();

  const ms = Date.now() - started;
  const line = `abrir, rellenar y firmar: ${(ms / 1000).toFixed(1)} s (${testInfo.project.name})`;
  testInfo.annotations.push({ type: 'tiempo', description: line });
  await testInfo.attach('tiempo', { body: line, contentType: 'text/plain' });
  console.log(line);
  expect(ms).toBeLessThan(LIMIT_MS);
});
