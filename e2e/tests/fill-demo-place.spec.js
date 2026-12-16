import { test, expect } from '../fixtures/fake-api.js';
import { DEMO } from '../fixtures/samples.js';
import { DETAILS, fillFirstTime, openApp, openPdf, pressMain, sideQuestion } from '../fixtures/app.js';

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

/* The fills saved in this browser, changed by fn(fill) (as an older build might have saved them); resolves how many it changed. */
const editSavedFills = (page, shift) => page.evaluate(shift => new Promise((done, fail) => {
  const open = indexedDB.open('clipito');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const tx = db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    let changed = 0;
    store.openCursor().onsuccess = e => {
      const cursor = e.target.result;
      if (!cursor) return;
      const record = cursor.value;
      for (const list of Object.values(record.fills ?? {})) {
        for (const fill of list) {
          if (fill.kind !== 'gap') continue;
          Object.assign(fill, { id: `old:${fill.id}`, y: fill.y - shift, base: fill.base - shift, x: fill.x - 40 });
          delete fill.label; delete fill.room;
          changed++;
        }
      }
      cursor.update(record);
      cursor.continue();
    };
    tx.oncomplete = () => { db.close(); done(changed); };
    tx.onerror = () => fail(tx.error);
  };
}), shift);

test('a document reopened from Archivos shows its values on their lines, also when an older build saved them a line low', async ({ page }) => {
  await openApp(page);
  await openPdf(page, ROOM);
  const { Nombre, 'DNI / NIE': dni, Domicilio } = DETAILS;
  await fillFirstTime(page, { Nombre, 'DNI / NIE': dni, Domicilio });
  await expect(page.getByText('Rellenado con tus datos')).toBeVisible();
  // the fill is saved in this browser; then it is moved one line down, as a value placed below its label
  await expect.poll(() => editSavedFills(page, 0)).toBeGreaterThanOrEqual(3);
  await page.reload();
  await expect(page.locator('[data-open]:visible')).toHaveCount(1);
  expect(await editSavedFills(page, 1.6 * 11)).toBeGreaterThanOrEqual(3);
  await page.reload();
  await page.locator('[data-open]:visible').first().click();
  const sheet = page.locator('#pages .sheet').first();
  for (const [key, label, value] of [['name', /^Nombre:/, Nombre], ['dni', /^DNI\/NIE:/, dni], ['address', /^Domicilio:/, Domicilio]]) {
    const spot = sheet.locator(`.fillspot[data-k="${key}"]`);
    await expect(spot).toHaveText(value);
    const line = sheet.locator('.pdftext span', { hasText: label }).first();
    await expect(async () => {
      const [box, text] = [await spot.boundingBox(), await line.boundingBox()];
      const mid = box.y + box.height / 2;
      expect(mid, key).toBeGreaterThan(text.y);
      expect(mid, key).toBeLessThan(text.y + text.height);
      expect(box.x, key).toBeGreaterThan(text.x + 20);
    }).toPass({ timeout: 5000 });
  }
});

test('the same file uploaded again after a fill saved a line low starts clean and fills on the lines', async ({ page }) => {
  await openApp(page);
  await openPdf(page, ROOM);
  const { Nombre, 'DNI / NIE': dni, Domicilio } = DETAILS;
  await fillFirstTime(page, { Nombre, 'DNI / NIE': dni, Domicilio });
  await expect.poll(() => editSavedFills(page, 0)).toBeGreaterThanOrEqual(3);
  await page.reload();
  expect(await editSavedFills(page, 1.6 * 11)).toBeGreaterThanOrEqual(3);
  await page.reload();
  await openPdf(page, ROOM);
  const sheet = page.locator('#pages .sheet').first();
  await expect(sheet.locator('.fillspot')).toHaveCount(0);
  const question = sideQuestion(page, 'Rellenas');
  await pressMain(page, 'Rellenar por mí', () => expect(question.or(sheet.locator('.fillspot[data-k="name"]'))).toBeVisible({ timeout: 3000 }));
  if (await question.isVisible()) await question.getByRole('button', { name: 'arrendatario', exact: true }).click();
  await expect(sheet.locator('.fillspot[data-k="name"]')).toHaveText(Nombre);
  for (const [key, label] of [['name', /^Nombre:/], ['dni', /^DNI\/NIE:/], ['address', /^Domicilio:/]]) {
    const [box, text] = [await sheet.locator(`.fillspot[data-k="${key}"]`).boundingBox(), await sheet.locator('.pdftext span', { hasText: label }).first().boundingBox()];
    const mid = box.y + box.height / 2;
    expect(mid, key).toBeGreaterThan(text.y);
    expect(mid, key).toBeLessThan(text.y + text.height);
  }
});
