import { test, expect } from '../fixtures/fake-api.js';
import { DEMO } from '../fixtures/samples.js';
import { DETAILS, fillFirstTime, openApp, openPdf } from '../fixtures/app.js';

const ROOM = DEMO.find(path => path.endsWith('01-contrato-alquiler-habitacion.pdf'));

test('Rellenar por mí writes each value on the line of its label, over the underscores (demo contract)', async ({ page }, info) => {
  await openApp(page);
  await openPdf(page, ROOM);
  const { Nombre, 'DNI / NIE': dni, Domicilio } = DETAILS;
  await fillFirstTime(page, { Nombre, 'DNI / NIE': dni, Domicilio });
  await expect(page.getByText('Rellenado con tus datos')).toBeVisible();
  const sheet = page.locator('#pages .sheet').first();
  for (const [key, label] of [['name', /^Nombre:/], ['dni', /^DNI\/NIE:/], ['address', /^Domicilio:/]]) {
    const spot = sheet.locator(`.fillspot[data-k="${key}"]`);
    const line = sheet.locator('.pdftext span', { hasText: label }).first();
    const [box, text] = [await spot.boundingBox(), await line.boundingBox()];
    const mid = box.y + box.height / 2;
    expect(mid, key).toBeGreaterThan(text.y);
    expect(mid, key).toBeLessThan(text.y + text.height);
    // no second, grey line under the underscores of the page
    expect(await spot.evaluate(el => getComputedStyle(el).borderBottomWidth), key).toBe('0px');
  }
  await sheet.screenshot({ path: info.outputPath('demo-contract-filled.png') });
});
