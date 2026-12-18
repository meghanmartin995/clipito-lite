import { test, expect, actions } from '../fixtures/fake-api.js';
import { FUNNY } from '../fixtures/samples.js';
import { DETAILS, openPdf, askBox, askWhenFree, downloadPdf, drawSignature, answerInChat, fillFirstTime, openApp, pressMain, sideQuestion, thumbnails } from '../fixtures/app.js';

/* The three documents of «Ejemplos» (web/public/ejemplos/), each through the path the live demo takes (#231).
   The ask box answers are faked here; the live run checks the real ones. */
test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'the demo runs on a computer in Chrome');

/* With SHOTS=<folder>, a screenshot of each step to look at (the pages draw a moment after they scroll into view). */
async function shot(page, name, target) {
  if (!process.env.SHOTS) return;
  if (target) await target.scrollIntoViewIfNeeded();
  await page.waitForTimeout(700);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}

const example = (page, name) => page.locator('.excard').filter({ hasText: name });

async function openExample(page, name, pageCount) {
  await example(page, name).click();
  await expect(thumbnails(page)).toHaveCount(pageCount);
  await expect(page.locator('#pages .sheet')).toHaveCount(pageCount);
  await expect(page.locator('#fname')).toHaveText(name);
}

/* The vertical middle of a box, and whether b sits on the line of a (a's text line, with half a line of room). */
const onLine = (value, label) => {
  const middle = value.y + value.height / 2;
  return middle > label.y - label.height / 2 && middle < label.y + 1.5 * label.height && value.x > label.x;
};

async function expectOnLines(page, lines) {
  const pages = page.locator('#pages');
  for (const [label, value] of lines) {
    const spot = pages.locator('.fillspot').getByText(value, { exact: true });
    await expect(spot).toBeVisible();
    const line = pages.locator('.pdftext span').filter({ hasText: new RegExp(`^${label}`) }).first();
    const [v, l] = [await spot.boundingBox(), await line.boundingBox()];
    expect(onLine(v, l), `${value} on the line of «${label}»`).toBe(true);
  }
  await shot(page, `${(await page.locator('#fname').innerText()).replace(/\W+/g, '-')}-relleno`);
}

test('the start screen shows three examples, and each click opens a fresh copy', async ({ page }) => {
  await openApp(page);
  await expect(page.locator('.examples h3')).toHaveText('Ejemplos');
  await expect(page.locator('.excard')).toHaveText(['Contrato del trastero', 'Excursión del jamón', 'Web de la churrería']);
  await shot(page, 'inicio');
  for (const img of await page.locator('.excard img').all()) await expect.poll(() => img.evaluate(i => i.complete && i.naturalWidth)).toBeGreaterThan(0);

  await openExample(page, 'Contrato del trastero', 3);
  await page.getByRole('button', { name: 'Archivos', exact: true }).click();
  await openExample(page, 'Contrato del trastero', 3);
  await page.getByRole('button', { name: 'Archivos', exact: true }).click();
  await expect(page.locator('.fgrid [data-open]:visible')).toHaveCount(1);
});

test('Ejemplos go once a document of your own is in Archivos', async ({ page }) => {
  await openApp(page);
  await openExample(page, 'Contrato del trastero', 3);
  await page.getByRole('button', { name: 'Archivos', exact: true }).click();
  await expect(page.locator('.examples')).toBeVisible();
  await openPdf(page, FUNNY.find(p => p.endsWith('licencia-pasear-gato.pdf')));
  await page.getByRole('button', { name: 'Archivos', exact: true }).click();
  await expect(page.locator('.examples')).toBeHidden();
});

test('the browser back from a document returns to Archivos, inside the app', async ({ page }) => {
  await openApp(page);
  await openExample(page, 'Contrato del trastero', 3);
  await page.goBack();
  await expect(page).toHaveURL(/\/app\/#start$/);
  await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
  await page.goForward();
  await expect(page.locator('#fname')).toHaveText('Contrato del trastero');
  await page.getByRole('button', { name: 'Archivos', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
  await expect(page).toHaveURL(/\/app\/#start$/);
});

test('in English the row is «Examples»', async ({ page }) => {
  await page.goto('/app/?lang=en');
  await expect(page.locator('.examples h3')).toHaveText('Examples');
  await expect(page.locator('.excard')).toHaveText(['Storage unit contract', 'Ham school trip', 'Churro shop website']);
});

test('trastero: the side question, the details on their lines, the signature on «Fdo. El arrendatario», the phone signs, the record, the download', async ({ page, browser, api }) => {
  await openApp(page);
  await openExample(page, 'Contrato del trastero', 3);

  const dialog = page.getByRole('dialog');
  const question = sideQuestion(page, 'Rellenas');
  await pressMain(page, 'Rellenar por mí', () => expect(question).toBeVisible({ timeout: 2000 }));
  await expect(question).toContainText('¿Rellenas como arrendadora o como arrendatario?');
  await shot(page, 'trastero-pregunta-lado');
  await question.getByRole('button', { name: 'arrendatario', exact: true }).click();
  // no window: once the side is known the box asks for each detail, and nothing is written before
  await expect(page.locator('#askOut .guide')).toContainText('Para rellenarlo necesito:');
  await expect(page.locator('#pages .fillspot', { hasText: DETAILS.Nombre })).toHaveCount(0);
  expect(await answerInChat(page)).toEqual(['Nombre', 'DNI / NIE', 'Domicilio', 'Correo', 'Teléfono', 'IBAN']);
  await expectOnLines(page, [['Nombre:', DETAILS.Nombre], ['DNI/NIE:', DETAILS['DNI / NIE']], ['Domicilio:', DETAILS.Domicilio],
    ['Correo:', DETAILS.Correo], ['Teléfono:', DETAILS.Teléfono], ['IBAN:', DETAILS.IBAN]]);

  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(sideQuestion(page)).toBeHidden();
  const third = page.locator('#pages .sheet').nth(2);
  await expect(third.locator('.pl-sig')).toHaveCount(1);
  const [sig, sheet] = [await third.locator('.pl-sig').boundingBox(), await third.boundingBox()];
  await shot(page, 'trastero-firma', third.locator('.pl-sig'));
  expect(sig.x, 'the signature is in the right column, the arrendatario\'s').toBeGreaterThan(sheet.x + sheet.width * 0.4);

  // Enviar: Para que firme → Remedios signs on her phone → «ha firmado» → the record page → download
  await pressMain(page, 'Enviar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByLabel('Quién firma').fill('Remedios Ordóñez Gil');
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(dialog.getByLabel('Enlace para firmar')).toHaveValue(/\/firmar\/#SIGNER-\d+$/);
  const link = await dialog.getByLabel('Enlace para firmar').inputValue();
  await dialog.getByRole('button', { name: /Cancelar|Cerrar|Listo/ }).first().click();
  await expect(page.getByRole('dialog')).toBeHidden(); // the nav button stays «Enviar» while the link waits (cdd819e)

  // a phone (touch, no fine pointer): on a computer the link opens the app instead (#250)
  const phoneContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'es-ES', reducedMotion: 'reduce' });
  const phone = await phoneContext.newPage();
  await api.serve(phone);
  await phone.goto(link);
  await expect(phone.getByText('te pide que firmes')).toBeVisible();
  const pad = await phone.locator('#sgPad canvas').boundingBox();
  await phone.mouse.move(pad.x + 20, pad.y + 20);
  await phone.mouse.down();
  await phone.mouse.move(pad.x + 120, pad.y + 60, { steps: 6 });
  await phone.mouse.move(pad.x + 60, pad.y + 30, { steps: 6 });
  await phone.mouse.up();
  await phone.getByRole('checkbox', { name: 'Acepto firmar este documento de forma electrónica' }).check();
  await phone.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(phone.getByText('¡Firmado!')).toBeVisible();
  await shot(phone, 'movil-firmado');
  await phoneContext.close();

  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Remedios Ordóñez Gil ha firmado. Ya están las dos firmas.')).toBeVisible();
  await expect(thumbnails(page)).toHaveCount(3); // the record is kept apart from the signed copy (Descargar → Registro de firma)
  await shot(page, 'trastero-ha-firmado');
  await page.getByRole('button', { name: 'Enviar', exact: true }).first().click(); // once signed, Enviar opens the record
  await expect(dialog.getByText('Registro de firma')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  const file = await downloadPdf(page);
  expect(file.pdf.getPageCount()).toBe(3);
  expect(file.name).toMatch(/^Contrato del trastero/);
});

test('excursión: «rellénalo, fírmalo y pon la fecha» does the three steps, and a question answers with its quote', async ({ page, api }) => {
  await openApp(page);
  await openExample(page, 'Excursión del jamón', 1);
  api.replyAsk(actions({ name: 'fill', input: {} }, { name: 'sign', input: {} }, { name: 'add_item', input: { type: 'date' } }));
  await askBox(page).fill('rellénalo, fírmalo y pon la fecha');
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  const dialog = page.getByRole('dialog');
  const { IBAN, ...five } = DETAILS;
  expect(await answerInChat(page, five)).toEqual(['Nombre', 'DNI / NIE', 'Domicilio', 'Correo', 'Teléfono']);
  await expect(dialog.getByRole('heading')).toHaveText('Tu firma');
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('.agent .did')).toHaveText(['✓Rellenar los huecos', '✓Firmar', '✓Poner la fecha']);
  await expectOnLines(page, [['Nombre:', DETAILS.Nombre], ['DNI/NIE:', DETAILS['DNI / NIE']], ['Domicilio:', DETAILS.Domicilio], ['Correo:', DETAILS.Correo], ['Teléfono:', DETAILS.Teléfono]]);
  await expect(page.locator('#pages .pl-sig')).toHaveCount(1);
  await expect(page.locator('#pages .fillspot[data-k="date"]')).toHaveCount(2);
  await shot(page, 'excursion-pasos');

  api.replyAsk(actions({ name: 'answer', input: { text: 'Como mucho, tres tipos de jamón.', evidence: [{ quote: 'probar, como mucho, tres tipos de jamón', page: 1 }] } }));
  await askWhenFree(page, api, '¿Cuánto jamón puede probar Lucas?');
  await expect(page.locator('#askOut')).toContainText('tres tipos');
  await expect(page.locator('#askOut .quotes button').first()).toContainText('tres tipos de jamón');
  await shot(page, 'excursion-respuesta');
});

test('churrería: fill as the professional, sign, a question with its quote, and «quita mi firma»', async ({ page, api }) => {
  await openApp(page);
  await openExample(page, 'Web de la churrería', 2);
  await fillFirstTime(page, DETAILS, { side: 'profesional' });
  await expectOnLines(page, [['Nombre:', DETAILS.Nombre], ['IBAN:', DETAILS.IBAN]]);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  const second = page.locator('#pages .sheet').nth(1);
  await expect(second.locator('.pl-sig')).toHaveCount(1);
  const [sig, sheet] = [await second.locator('.pl-sig').boundingBox(), await second.boundingBox()];
  await shot(page, 'churreria-firma', second.locator('.pl-sig'));
  expect(sig.x, 'the signature is in the right column, the profesional\'s').toBeGreaterThan(sheet.x + sheet.width * 0.4);

  api.replyAsk(actions({ name: 'answer', input: { text: 'Al firmar cobras 720 € más IVA: el 30 % de 2.400 €.', evidence: [{ quote: 'Total: 2.400 € más IVA, en tres pagos: 30 % a la firma', page: 2 }] } }));
  await askWhenFree(page, api, '¿Cuánto cobro al firmar?');
  await expect(page.locator('#askOut')).toContainText('720 €');
  await expect(page.locator('#askOut .quotes button').first()).toContainText('30 % a la firma');
  await shot(page, 'churreria-respuesta');

  api.replyAsk(actions({ name: 'remove_items', input: { type: 'signature', which: 'all' } }));
  await askWhenFree(page, api, 'quita mi firma');
  await expect(page.locator('#pages .pl-sig')).toHaveCount(0);
  await expect(page.locator('.toast')).toContainText('Quitado');
  await shot(page, 'churreria-quitada');
});
