import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { test, expect, actions } from '../fixtures/fake-api.js';
import { answerInChat, askWhenFree, openApp, openPdf } from '../fixtures/app.js';

const LINE = 'En Zaragoza, a ____ de ______________ de 2026.';
const FIRST = 'En Móstoles, a 17 de Diciembre de 2026';
const SECOND = 'En Móstoles, el 20 de diciembre de 2026';

/* The y on screen of the baseline of an element's text: a marker set on its baseline. */
const baselineOf = locator => locator.evaluate(el => {
  const mark = document.createElement('span');
  mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
  el.append(mark);
  const y = mark.getBoundingClientRect().bottom;
  mark.remove();
  return y;
});

test('an edited line hides the old one and its filled blanks, sits on its baseline in its kind of font, and can be edited again', async ({ page, api }) => {
  await openApp(page);
  await openPdf(page, resolve('fixtures/docs/autorizacion-recoger.pdf'));
  const sheet = page.locator('#pages .sheet').first();

  // filled first: today's date goes in the blanks of the line
  await page.getByRole('button', { name: 'Rellenar por mí', exact: true }).first().click();
  await page.getByRole('button', { name: 'Persona que autoriza', exact: true }).last().click();
  await answerInChat(page);
  const dateSpots = sheet.locator('.filllayer .fillspot[data-k="date"]');
  await expect(dateSpots.first()).not.toBeEmpty();

  api.replyAsk(actions({ name: 'replace_text', input: { find: LINE, replace: FIRST } }));
  await askWhenFree(page, api, 'Cambia la fecha por En Móstoles, a 17 de Diciembre de 2026');
  const edited = sheet.locator('.filllayer .edited');
  await expect(edited).toHaveText(FIRST);
  await edited.scrollIntoViewIfNeeded();
  await sheet.screenshot({ path: test.info().outputPath('editado.png') });

  // nothing of the old line is drawn over it: its date blanks went with it
  await expect(dateSpots).toHaveCount(0);
  // the font of the document's kind (sans-serif here), on the original baseline: the cover goes from 0.26 size under it to 1 size over it
  expect(await edited.evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/^Helvetica/);
  const cover = await sheet.locator('.filllayer .cover').boundingBox();
  const size = cover.height / 1.26;
  // within a pixel on a computer; on a phone the page is drawn at about 6.7 px, where font rounding moves it up to 0.3 of that size
  expect(Math.abs(await baselineOf(edited) - (cover.y + cover.height - 0.26 * size))).toBeLessThan(Math.max(1, 0.3 * size));

  // the chat reads the line as it is now, and a second change finds it
  api.replyAsk(actions({ name: 'replace_text', input: { find: FIRST, replace: SECOND } }));
  await askWhenFree(page, api, 'Cambia la frase a En Mostoles el 20 de diciembre de 2026');
  expect(api.callsTo('POST', '/api/ask').at(-1).body.pages[0].text).toContain(FIRST);
  await expect(edited).toHaveText(SECOND);

  // a text that is not there: the chat says so
  api.replyAsk(actions({ name: 'replace_text', input: { find: 'En Getafe', replace: 'En Leganés' } }));
  await askWhenFree(page, api, 'Cambia En Getafe por En Leganés');
  await expect(page.locator('#askOut, .convo').getByText('No encuentro ese texto. No he cambiado nada.').first()).toBeVisible();
  await expect(edited).toHaveText(SECOND);
  // nothing was signed: the chat never says it was
  await expect(page.getByText(/^Firmado\./)).toHaveCount(0);
});

test('a line in a serif document is edited in a serif font, on its baseline', async ({ page, api }) => {
  const path = test.info().outputPath('serifa.pdf');
  const doc = await PDFDocument.create();
  const sheetPage = doc.addPage([595, 842]);
  sheetPage.drawText('AUTORIZACIÓN', { x: 220, y: 760, size: 16, font: await doc.embedFont(StandardFonts.TimesRomanBold) });
  sheetPage.drawText('En Móstoles, a ____ de ______________ de 20___.', { x: 72, y: 730, size: 12, font: await doc.embedFont(StandardFonts.TimesRoman) });
  writeFileSync(path, await doc.save());
  await openApp(page);
  await openPdf(page, path);
  api.replyAsk(actions({ name: 'replace_text', input: { find: 'En Móstoles, a ____ de ______________ de 20___.', replace: FIRST } }));
  await askWhenFree(page, api, 'Cambia la fecha');
  const edited = page.locator('#pages .filllayer .edited');
  await expect(edited).toHaveText(FIRST);
  expect(await edited.evaluate(el => getComputedStyle(el).fontFamily)).toMatch(/^"?Times New Roman"?(,|$)/);
  const cover = await page.locator('#pages .filllayer .cover').boundingBox();
  expect(Math.abs(await baselineOf(edited) - (cover.y + cover.height - 0.26 * (cover.height / 1.26)))).toBeLessThan(1);
});
