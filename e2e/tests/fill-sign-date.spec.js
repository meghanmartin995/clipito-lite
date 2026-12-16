import { test, expect, actions } from '../fixtures/fake-api.js';
import { DEMO, FUNNY } from '../fixtures/samples.js';
import { DETAILS, askBox, fillDetails, fillFirstTime, openApp, openPdf, pressMain, drawSignature } from '../fixtures/app.js';

const TRIP = FUNNY.find(path => path.endsWith('autorizacion-excursion-jamon.pdf'));
const boxOf = async locator => locator.boundingBox();

test('«rellénalo, fírmalo y pon la fecha» leaves the details, the signature and today\'s date in their blanks', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, TRIP);
  api.replyAsk(actions(
    { name: 'fill', input: {} },
    { name: 'sign', input: {} },
    { name: 'add_item', input: { type: 'date' } },
  ));
  await askBox(page).fill('rellénalo, fírmalo y pon la fecha');
  await page.getByRole('button', { name: 'Enviar petición' }).click();

  // Step 1 asks once for the five details the form has (not the pupil's name, no IBAN).
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading')).toHaveText('Este documento pide 5 datos');
  const { IBAN, ...five } = DETAILS;
  await fillDetails(page, five);
  await dialog.getByRole('button', { name: 'Rellenar', exact: true }).click();
  // Step 2 asks once for the signature.
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();

  const pages = page.locator('#pages');
  for (const value of Object.values(five)) await expect(pages.locator('.fillspot').getByText(value, { exact: true })).toBeVisible();
  await expect(pages.locator('.pl-sig')).toHaveCount(1);

  // Step 3: today's day and month go on the two blanks of «Fecha: ____ / ____ / 2026», as filled blanks and not as items to place.
  const today = await page.evaluate(() => { const d = new Date(); return [d.getDate(), d.getMonth() + 1].map(n => String(n).padStart(2, '0')); });
  const dates = pages.locator('.fillspot[data-k="date"]');
  await expect(dates).toHaveText(today);
  await expect(pages.locator('.pl-date')).toHaveCount(0);
  const line = pages.locator('.pdftext span').filter({ hasText: /^Fecha: _+ \/ _+ \/ 2026$/ });
  const [day, month, blanks] = [await boxOf(dates.nth(0)), await boxOf(dates.nth(1)), await boxOf(line)];
  for (const box of [day, month]) {
    const middle = box.y + box.height / 2;
    expect(middle).toBeGreaterThan(blanks.y - blanks.height / 2);
    expect(middle).toBeLessThan(blanks.y + 1.5 * blanks.height);
  }
  expect(day.x).toBeGreaterThan(blanks.x);
  expect(day.x + day.width).toBeLessThan(month.x);
  expect(month.x + month.width).toBeLessThan(blanks.x + blanks.width);

  // The finished bar lists the three steps with clear names, and the summary says it put the date.
  const bar = page.locator('.agent');
  await expect(bar.locator('.did')).toHaveText(['✓Rellenar los huecos', '✓Firmar', '✓Poner la fecha']);
  await expect(bar.getByRole('button', { name: 'Deshacer todo' })).toBeVisible();
  await expect(page.locator('#askOut')).toContainText('He hecho: rellenar los huecos, firmar, poner la fecha.');
});

test('with details missing, Firmar por mí stays next to «Faltan N datos» and signs', async ({ page }) => {
  await openApp(page);
  await openPdf(page, TRIP);
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Rellenar por mí', exact: true }).click();
  await expect(dialog).toBeVisible();
  await fillDetails(page, { Nombre: DETAILS.Nombre });
  await dialog.getByRole('button', { name: 'Rellenar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Faltan 4 datos' })).toBeVisible();

  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
});

test('on the demo lease the day and the month sit on «a ____ de ______________ de 2026», not under it (#190)', async ({ page }) => {
  await openApp(page);
  await openPdf(page, DEMO.find(path => path.endsWith('01-contrato-alquiler-habitacion.pdf')));
  await fillFirstTime(page, { Nombre: DETAILS.Nombre, 'DNI / NIE': DETAILS['DNI / NIE'], Domicilio: DETAILS.Domicilio }, { side: 'arrendatario' });
  const dates = page.locator('#pages .fillspot[data-k="date"]');
  await expect(dates).toHaveCount(2);
  await dates.first().scrollIntoViewIfNeeded();
  const line = page.locator('#pages .pdftext span').filter({ hasText: /^En Villasosiego del Río, a _+ de _+ de 2026\.$/ });
  const blanks = await boxOf(line);
  // a few points of the page at most: the sheet is 600 px wide for 595 pt on a computer, about 0.6 px a point on a phone
  const sheet = await boxOf(page.locator('#pages .sheet').nth(1));
  const pt = sheet.width / 595;
  for (const date of [await boxOf(dates.nth(0)), await boxOf(dates.nth(1))]) {
    expect(Math.abs(date.y - blanks.y)).toBeLessThanOrEqual(3 * pt);
    expect(Math.abs(date.y + date.height - (blanks.y + blanks.height))).toBeLessThanOrEqual(3 * pt);
    expect(date.x).toBeGreaterThan(blanks.x);
    expect(date.x + date.width).toBeLessThan(blanks.x + blanks.width);
  }
});
