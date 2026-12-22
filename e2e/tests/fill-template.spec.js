import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { test, expect } from '../fixtures/fake-api.js';
import { openApp, openPdf, answerInChat, detailAsk, DETAILS } from '../fixtures/app.js';

/* A template with its blanks in brackets, as the Billeo services contract (22 Dec): the client's name, a blank the field map gives to the
   person without its key, was drawn twice (its value, and again inside the rest of the line drawn after it). */
async function template() {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage([595, 842]);
  const lines = [
    'CONTRATO DE SERVICIOS PROFESIONALES',
    'De una parte, [nombre del profesional], con domicilio en Madrid. De otra,',
    '[nombre o razon social del cliente], NIF [ ], domicilio [ ]. Ambas partes',
    'manifiestan capacidad suficiente para contratar.',
  ];
  lines.forEach((text, i) => page.drawText(text, { x: 54, y: 760 - i * 15, size: 10, font }));
  const path = join(mkdtempSync(join(tmpdir(), 'plantilla-')), 'plantilla.pdf');
  writeFileSync(path, await pdf.save());
  return path;
}

test('a template blank of the person is drawn once, and the rest of its line after it', async ({ page, api }) => {
  api.replyFieldMap(body => ({
    parties: [{ role: 'cliente', printed: 'De otra' }, { role: 'profesional', printed: 'De una parte' }],
    me: null,
    spots: body.spots.map(s => (/cliente/.test(s.label)
      ? { id: s.id, owner: 'me', party: 'cliente', field: 'name', question: '', formula: null, confidence: 0.95 }
      : /profesional/.test(s.label)
        ? { id: s.id, owner: 'other_party', party: 'profesional', field: 'name', question: '¿Quién es el profesional?', formula: null, confidence: 0.95 }
        : { id: s.id, owner: 'skip', party: null, field: 'text', question: '', formula: null, confidence: 0.95 })),
  }));
  await openApp(page);
  await openPdf(page, await template());
  // the map has a question for the other party: the guide starts by itself with her side, then her name, then the other party
  await expect(detailAsk(page).locator('.anstext')).toHaveText('¿Eres el profesional o el cliente?', { timeout: 15_000 });
  await detailAsk(page).getByRole('button', { name: 'Cliente', exact: true }).click();
  await answerInChat(page, { Nombre: DETAILS.Nombre }, { date: false });
  await expect(detailAsk(page).locator('.anstext')).toHaveText('¿Quién es el profesional?');
  await page.locator('#askIn').fill('Andrés Soto Vidal');
  await page.locator('#askIn').press('Enter');
  const sheet = page.locator('#pages .sheet').first();
  await expect(sheet.locator('.fillspot', { hasText: DETAILS.Nombre })).toHaveCount(1);
  await expect(sheet.locator('.fillspot', { hasText: DETAILS.Nombre })).toBeVisible();
  // the rest of the line is drawn again after the name, without the name in it
  const relaid = sheet.locator('.filllayer .relaid');
  await expect(relaid.filter({ hasText: ', NIF [ ], domicilio [ ]. Ambas partes' })).toHaveCount(1);
  await expect(relaid.filter({ hasText: DETAILS.Nombre })).toHaveCount(0);
  const name = await sheet.locator('.fillspot', { hasText: DETAILS.Nombre }).boundingBox();
  const rest = await relaid.filter({ hasText: ', NIF' }).boundingBox();
  expect(rest.x).toBeGreaterThanOrEqual(name.x + name.width - 4);
});
