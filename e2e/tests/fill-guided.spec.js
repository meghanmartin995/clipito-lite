import { join } from 'node:path';
import { test, expect, actions, answer } from '../fixtures/fake-api.js';
import { askBox, fillDetails, openApp, openPdf } from '../fixtures/app.js';
import { FORM } from '../fixtures/samples.js';

/* The guided fill (#224) on the fictitious rental documents of docs/samples (make_tablas.py): the API's field map (faked here) says whose
   each cell, box and block is; the ask box asks for the rest one question at a time, every answer lands in its own cell, the guest is saved
   as a contact, and the next document is filled from the contact. */
const SAMPLES = join(FORM, '..');
const BOOKING = join(SAMPLES, 'reserva-corta-ficticia.pdf');
const SEASONAL = join(SAMPLES, 'alquiler-temporada-ficticio.pdf');

/* What the model would say of each label: [label, owner, field, party, question]. */
const MAP = [
  [/^Huésped principal/, 'other_party', 'name', 'huésped'],
  [/^Documento identificativo/, 'other_party', 'dni', 'huésped'],
  [/^Domicilio habitual y procedencia/, 'other_party', 'address', 'huésped'],
  [/^Correo electrónico/, 'other_party', 'email', 'huésped'],
  [/^Teléfono/, 'other_party', 'phone', 'huésped'],
  [/^Número total de huéspedes/, 'booking', 'count', null, '¿Cuántas personas? (adultos y menores)'],
  [/^Entrada/, 'booking', 'checkin'],
  [/^Salida/, 'booking', 'checkout'],
  [/^Número de noches/, 'booking', 'nights', null, '', 'nights'],
  [/^Precio por noche/, 'booking', 'price', null, '¿Precio por noche?'],
  [/^Precio total/, 'booking', 'total', null, '', 'total'],
  [/^Fecha límite/, 'booking', 'date', null, '¿Fecha límite para el pago?'],
  [/^Depósito/, 'booking', 'deposit', null, '¿Depósito de daños?'],
  [/^ARRENDATARIO\/A: Nombre/, 'other_party', 'name', 'arrendatario'],
  [/^DNI\/NIE/, 'other_party', 'dni', 'arrendatario'],
  [/^Domicilio habitual$/, 'other_party', 'address', 'arrendatario'],
  [/^Email/, 'other_party', 'email', 'arrendatario'],
  [/^Domicilio habitual de cada/, 'other_party', 'address', 'arrendatario'],
  [/^Causa concreta/, 'booking', 'text', null, '¿Causa del desplazamiento?'],
  [/^Documentos acreditativos/, 'skip', 'text'],
];
const fakeMap = (me, parties) => body => ({
  parties: parties.map(([role, printed]) => ({ role, printed })),
  me,
  spots: body.spots.map(s => {
    const [, owner, field, party = null, question = '', formula = null] = MAP.find(([re]) => re.test(s.label)) ?? [null, 'skip', 'text'];
    return { id: s.id, owner, party, field, question, formula, confidence: 0.95 };
  }),
});

const question = page => page.locator('#askOut .guide .anstext');
async function reply(page, text) {
  await askBox(page).fill(text);
  await page.getByRole('button', { name: 'Enviar petición' }).click();
}

/* The fill shown in the value cell of the row whose label starts with label: right of the label, spanning its middle, in the white half of
   the table. The host's own table has labels like the guest's («Correo electrónico»): only the label with a value on its row counts. */
async function valueOf(sheet, label) {
  const sheetBox = await sheet.boundingBox();
  const spots = [];
  for (const spot of await sheet.locator('.fillspot').all()) {
    const text = (await spot.textContent()).trim();
    if (text) spots.push({ text, box: await spot.boundingBox() });
  }
  const rows = [];
  for (const span of await sheet.locator('.pdftext span', { hasText: new RegExp(`^${label}`) }).all()) {
    const l = await span.boundingBox();
    const middle = l.y + l.height / 2;
    const found = spots.filter(({ box }) => middle > box.y - 4 && middle < box.y + box.height + 4 && box.x >= l.x + l.width - 1);
    if (found.length) rows.push(found);
  }
  expect(rows, `one row of «${label}» with a value`).toHaveLength(1);
  expect(rows[0], `one value on the row of «${label}»`).toHaveLength(1);
  // never over the label column: the value starts in the white half of the table
  expect(rows[0][0].box.x, label).toBeGreaterThan(sheetBox.x + sheetBox.width * 0.48);
  return rows[0][0].text;
}

test('the ask box asks for the guest and the stay, fills each cell, saves the contact and fills the next document from it', async ({ page, api }) => {
  test.setTimeout(60_000);
  api.replyFieldMap(fakeMap('titular', [['titular', true], ['huésped', false]]));
  await openApp(page);
  await openPdf(page, BOOKING);

  // the map is read once the pages are scanned
  await expect(question(page)).toHaveText('¿Quién es el huésped? (nombre y DNI)', { timeout: 15_000 });
  // the map reads the page text, its blanks and a low-resolution image of the page
  const [mapCall] = api.callsTo('POST', '/api/fields/map');
  expect(mapCall.body.spots.map(s => s.kind)).toEqual(Array(13).fill('cell'));
  expect(mapCall.body.images.map(i => [i.page, i.media_type])).toEqual([[1, 'image/jpeg']]);
  expect(mapCall.body.images[0].data.length).toBeLessThan(400_000);
  await reply(page, 'Ana López, 12345678Z');
  await expect(question(page)).toHaveText('¿Domicilio, correo y teléfono del huésped?');
  await reply(page, 'Calle Mayor 10, 28013 Madrid, ana@example.com, 600 111 222');
  await expect(question(page)).toHaveText('¿Cuántas personas? (adultos y menores)');
  await reply(page, '2 adultos y 1 niño');
  await expect(question(page)).toHaveText('¿Fechas de entrada y salida?');
  await reply(page, 'del 23 al 27 de diciembre');
  await expect(question(page)).toHaveText('¿Precio por noche?');
  // «Saltar» leaves a question for later; here the price is answered after skipping nothing
  await reply(page, '90 € la noche');
  await expect(question(page)).toHaveText('¿Fecha límite para el pago?');
  await page.locator('#askOut .guide').getByRole('button', { name: 'Saltar' }).click();
  await expect(question(page)).toHaveText('¿Depósito?');
  await reply(page, '200');
  await expect(page.locator('#askOut')).toContainText('Listo. Revisa los huecos. Ana López queda en Contactos.');

  const sheet = page.locator('#pages .sheet').first();
  const expected = {
    'Huésped principal': 'Ana López', 'Documento identificativo': '12345678Z', 'Domicilio habitual': 'Calle Mayor 10, 28013 Madrid',
    'Correo electrónico': 'ana@example.com', 'Teléfono': '600 111 222', 'Número total de huéspedes': '2A + 1M = 3T',
    'Número de noches': '4', 'Precio por noche': '90,00', 'Precio total': '360,00', 'Depósito': '200,00',
  };
  for (const [label, value] of Object.entries(expected)) expect(await valueOf(sheet, label), label).toBe(value);
  expect(await valueOf(sheet, 'Entrada')).toMatch(/^23\/12\/\d{4}$/);
  expect(await valueOf(sheet, 'Salida')).toMatch(/^27\/12\/\d{4}$/);
  // the skipped date and the host's own table stay empty
  await expect(sheet.locator('.fillspot').filter({ hasText: /\S/ })).toHaveCount(12);
  await page.screenshot({ path: test.info().outputPath('reserva-guiada.png') });

  // the next document: the tenant's box is filled from the contact
  api.replyFieldMap(fakeMap('arrendador', [['arrendador', true], ['arrendatario', false]]));
  await openPdf(page, SEASONAL);
  await expect(question(page)).toHaveText('¿Es para Ana López?', { timeout: 15_000 });
  await page.locator('#askOut .guide').getByRole('button', { name: 'Sí', exact: true }).click();
  await expect(question(page)).toHaveText('¿Causa del desplazamiento?');
  await reply(page, 'trabajo de temporada en la estación de esquí');
  await expect(page.locator('#askOut')).toContainText('Listo.');
  const lease = page.locator('#pages .sheet').first();
  for (const value of ['Ana López', '12345678Z', 'ana@example.com', 'Trabajo de temporada en la estación de esquí']) {
    await expect(lease.locator('.fillspot').filter({ hasText: value }).first(), value).toBeVisible();
  }
  // the name goes after its label inside the box, before the DNI label
  const name = await lease.locator('.fillspot').filter({ hasText: 'Ana López' }).first().boundingBox();
  const nameLabel = await lease.locator('.pdftext span', { hasText: /^ARRENDATARIO\/A: Nombre y apellidos/ }).first().boundingBox();
  const dniLabel = await lease.locator('.pdftext span', { hasText: /^DNI\/NIE\/pasaporte/ }).first().boundingBox();
  expect(name.x).toBeGreaterThanOrEqual(nameLabel.x + nameLabel.width - 1);
  expect(name.x + name.width).toBeLessThanOrEqual(dniLabel.x + 1);
  await page.screenshot({ path: test.info().outputPath('temporada-desde-contacto.png') });
  expect(api.callsTo('POST', '/api/ask')).toHaveLength(0);

  // the guest is a contact inside «Tus datos», kept in this browser after a reload
  await openApp(page);
  await page.locator('#myData').click();
  await expect(page.getByRole('dialog').locator('.contacts li')).toHaveText([/Ana López/]);
});

/* The guide's state, as the file saved in this browser keeps it: '' before it starts, then asking, done or stopped. */
const savedGuide = page => page.evaluate(() => new Promise(done => {
  const open = indexedDB.open('clipito');
  open.onerror = () => done(null);
  open.onsuccess = () => {
    const db = open.result;
    const all = db.transaction('files').objectStore('files').getAll();
    all.onsuccess = () => { db.close(); done(all.result.map(r => r.guide ?? '')); };
    all.onerror = () => { db.close(); done(null); };
  };
}));

test('a question while the guide asks goes to the box; after Parar a reload leaves the box free, and «rellénalo» starts it again', async ({ page, api }) => {
  test.setTimeout(60_000);
  api.replyFieldMap(fakeMap('titular', [['titular', true], ['huésped', false]]));
  await openApp(page);
  await openPdf(page, BOOKING);
  await expect(question(page)).toHaveText('¿Quién es el huésped? (nombre y DNI)', { timeout: 15_000 });

  // a question of the person is answered by the box, and the guide's question comes back once, under the answer
  api.replyAsk(answer('Son el titular y el huésped.'));
  await reply(page, '¿Y quiénes son las partes?');
  await expect(page.locator('#askOut')).toContainText('Son el titular y el huésped.');
  await expect(question(page)).toHaveText('¿Quién es el huésped? (nombre y DNI)');
  await expect(page.locator('#askOut')).not.toContainText('No lo he entendido');
  expect(api.callsTo('POST', '/api/ask')).toHaveLength(1);

  await reply(page, 'Parar');
  await expect(page.locator('#askOut')).toContainText('Vale, lo dejo aquí.');
  await expect.poll(() => savedGuide(page)).toEqual(['stopped']);

  // after a reload the guide does not start again: every message goes to the box
  await page.reload();
  await page.locator('[data-open]:visible').first().click();
  await expect(page.locator('#pages .sheet')).toHaveCount(2);
  await page.waitForTimeout(1500);
  await expect(question(page)).toHaveCount(0);
  api.replyAsk(answer('Es una ficha de reserva.'));
  await reply(page, '¿De qué va?');
  await expect(page.locator('#askOut')).toContainText('Es una ficha de reserva.');
  await expect(question(page)).toHaveCount(0);

  // «rellénalo» starts the questions again, from the start
  api.replyAsk(actions({ name: 'fill', input: {} }));
  await reply(page, 'rellénalo');
  const dialog = page.getByRole('dialog');
  if (await dialog.isVisible().catch(() => false)) {
    await fillDetails(page);
    await dialog.getByRole('button', { name: 'Rellenar', exact: true }).click();
  }
  await expect(question(page)).toHaveText('¿Quién es el huésped? (nombre y DNI)', { timeout: 10_000 });
});
