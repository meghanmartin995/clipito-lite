import { readFileSync } from 'node:fs';
import { PDFDocument } from '@cantoo/pdf-lib';
import { expect } from './fake-api.js';

/* What the details window asks for, by its labels. The DNI is none the samples print: 12345678Z is the other party's in two of them, and a DNI
   printed for a party makes the person that party. */
export const DETAILS = {
  Nombre: 'Laura Martín Ruiz',
  'DNI / NIE': '00000000T',
  Domicilio: 'Calle del Pez 14, 28004 Madrid',
  Correo: 'laura@correo.es',
  Teléfono: '600 000 000',
  IBAN: 'ES00 0000 0000 0000 0000 0000',
};

export const askBox = page => page.getByRole('textbox', { name: 'Di lo que necesitas' });

/* Sends a request to the ask box once it takes one: after a step that opens the signature window, the request before
   finishes only when the window has closed and the signature is placed (#182), and a request sent before that is ignored. */
export async function askWhenFree(page, api, request) {
  const before = api.callsTo('POST', '/api/ask').length;
  const sent = () => api.callsTo('POST', '/api/ask').length > before;
  await expect(async () => {
    if (sent()) return; // the request went: the window it opens covers the box now
    await askBox(page).fill(request, { timeout: 1000 });
    await page.getByRole('button', { name: 'Enviar petición' }).click({ timeout: 1000 });
    await expect.poll(sent, { timeout: 1000 }).toBe(true);
  }).toPass({ intervals: [100], timeout: 8000 });
}
export const thumbnails = page => page.locator('#rail').getByLabel(/^Página \d+$/);

/* Opens a PDF from the home screen of the app and waits until the document view shows its pages. The app keeps a document on its first
   page for 4 s unless the person scrolls, and a scroll made by the test is not a person's: a turn of the wheel says the view is theirs. */
export async function openPdf(page, path) {
  const { pageCount } = await readPdf(path);
  await page.locator('#fileIn').setInputFiles(path);
  await expect(thumbnails(page)).toHaveCount(pageCount);
  await expect(page.locator('#pages .sheet')).toHaveCount(pageCount);
  await page.evaluate(() => { window.dispatchEvent(new Event('wheel')); });
}

export async function openApp(page) {
  await page.goto('/app/');
  await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
}

export async function readPdf(path) {
  const pdf = await PDFDocument.load(readFileSync(path));
  return { pageCount: pdf.getPageCount(), pdf };
}

/* The app ignores a second press of its main button within 450 ms, so a press made right after another one
   is repeated until the state the person expects shows up. The click gives up soon: right after signing, the small
   Enviar hides as the main button takes its name, and a click that had found the small one waits for it in vain. */
export async function pressMain(page, name, reached) {
  await expect(async () => {
    await page.getByRole('button', { name, exact: true }).first().click({ timeout: 3000 }); // the page button comes before the chat's own
    await reached();
  }).toPass({ timeout: 15_000 });
}

export async function fillDetails(page, details = DETAILS) {
  const dialog = page.getByRole('dialog');
  for (const [label, value] of Object.entries(details)) await dialog.getByLabel(label, { exact: true }).fill(value);
  for (const [label, value] of Object.entries(details)) await expect(dialog.getByLabel(label, { exact: true })).toHaveValue(value);
}

/* The question «¿Firmas como…?» or «¿Rellenas como…?» of a document that names two or more parties, inside the conversation of the box. */
export const sideQuestion = (page, verb = 'Firmas|Rellenas') => page.locator('.convo-ask').filter({ hasText: new RegExp(`¿(${verb}) como`) });

/* The question of the box that asks for one of the person's details (no window): «¿Tu nombre y apellidos?» with none
   saved, «¿Cuál es tu teléfono?» when others are, «Voy a usar …. ¿Vale?» with the saved ones, the list «Para rellenarlo
   necesito: …» for four or more (answered with Uno a uno here) and «¿Lo guardo para la próxima vez?» at the end (Guardar). */
const QUESTION_OF = {
  Nombre: ['¿Tu nombre y apellidos?', '¿Cuál es tu nombre completo?'],
  'DNI / NIE': ['¿Tu DNI o NIE?', '¿Cuál es tu DNI o NIE?'],
  Domicilio: ['¿Tu dirección?', '¿Cuál es tu dirección?'],
  Correo: ['¿Tu correo electrónico?', '¿Cuál es tu correo?'],
  Teléfono: ['¿Tu teléfono?', '¿Cuál es tu teléfono?'],
  IBAN: ['¿Tu IBAN?', '¿Cuál es tu IBAN?'],
};
const QUESTIONS = Object.values(QUESTION_OF).flat().sort((a, b) => b.length - a.length);
const LABEL_OF = Object.fromEntries(Object.entries(QUESTION_OF).flatMap(([label, questions]) => questions.map(q => [q, label])));
const SAVE_QUESTION = '¿Lo guardo para la próxima vez?';
const DATE_QUESTION = '¿Pongo la fecha de hoy?';
const bare = t => QUESTIONS.find(q => t.startsWith(q)) ?? t;
const isList = t => /^(Para rellenarlo necesito:|Me falta )/.test(t);
export const detailAsk = page => page.locator('#askOut .guide');

/* Answers in the box every detail it asks for, one at a time, with details by label; one not given is skipped with Saltar,
   «Voy a usar …» is answered with Usar and «¿Lo guardo…?» with Guardar. With date, «¿Pongo la fecha de hoy?» (asked after the
   details on a document with a date blank of hers) is answered with Sí; without it that question is left open. Returns the labels asked, in order. */
export async function answerInChat(page, details = DETAILS, { date = true } = {}) {
  const asked = [];
  const text = () => detailAsk(page).locator('.anstext').textContent({ timeout: 1000 }).catch(() => '');
  const chip = name => detailAsk(page).getByRole('button', { name, exact: true });
  const isDate = t => date && t.startsWith(DATE_QUESTION);
  const isStep = t => Boolean(LABEL_OF[bare(t)]) || t.startsWith('Voy a usar') || t === SAVE_QUESTION || isList(t) || isDate(t);
  await expect.poll(async () => isStep(await text()), { timeout: 8000 }).toBe(true);
  for (let step = 0; step < 20; step++) {
    const now = await text();
    if (!isStep(now)) break;
    if (isList(now)) await chip('Uno a uno').click();
    else if (now.startsWith('Voy a usar')) await chip('Usar').click();
    else if (now === SAVE_QUESTION) await chip('Guardar').click();
    else if (isDate(now)) await chip('Sí').click();
    else {
      const label = LABEL_OF[bare(now)];
      asked.push(label);
      if (details[label]) {
        await page.locator('#askIn').fill(details[label]);
        await page.locator('#askIn').press('Enter');
      } else await chip('Saltar').click();
    }
    await expect.poll(text, { timeout: 8000 }).not.toBe(now);
  }
  return asked;
}

/* Rellenar por mí the first time: on a document with two parties it first answers «¿Rellenas como…?» with side, or with the last party
   (in the samples, the one whose blanks are open); then the box asks for each detail and they are typed there (date: see answerInChat). */
export async function fillFirstTime(page, details = DETAILS, { side, date } = {}) {
  const question = sideQuestion(page, 'Rellenas');
  await pressMain(page, 'Rellenar por mí', () => expect(detailAsk(page).or(question)).toBeVisible({ timeout: 2000 }));
  if (await question.isVisible()) {
    const buttons = question.getByRole('button');
    await (side ? buttons.filter({ hasText: new RegExp(`^${side}$`) }) : buttons.last()).click();
  }
  await answerInChat(page, details, { date });
}

/* Downloads the open document as PDF through the download window; returns the parsed file. */
export async function downloadPdf(page) {
  await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
  const dialog = page.getByRole('dialog');
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Descargar', exact: true }).click();
  const file = await download;
  const bytes = readFileSync(await file.path());
  return { name: file.suggestedFilename(), bytes, pdf: await PDFDocument.load(bytes) };
}

/* Who signs from a link on a computer: the link opens the app with Firmar y devolver as the main button. Draws with the mouse in Tu firma
   (it opens on Dibujar when there is no saved signature) and gives the document back; with a saved signature it goes back at once. */
export async function signBackInApp(laura, { type } = {}) {
  await expect(laura.locator('#doc')).toBeVisible();
  const dialog = laura.getByRole('dialog');
  const pad = dialog.getByRole('heading', { name: 'Tu firma' });
  const consent = dialog.getByRole('checkbox', { name: CONSENT });
  await pressMain(laura, 'Firmar y devolver', () => expect(pad.or(consent)).toBeVisible({ timeout: 4000 }));
  if (await pad.isVisible()) {
    if (type) {
      await dialog.getByRole('button', { name: 'Escribir', exact: true }).click();
      await dialog.getByLabel('Tu nombre', { exact: true }).fill(type);
    } else {
      await drawSignature(laura);
    }
    await dialog.getByRole('button', { name: 'Firmar y devolver', exact: true }).click();
  }
  await agreeAndReturn(laura);
}

/* The line she ticks before her signature goes back, on /firmar/ and in the app. */
export const CONSENT = 'Acepto firmar este documento de forma electrónica';

/* In the app: ticks that she agrees to sign electronically and presses Firmar y devolver; the sender gets it. */
export async function agreeAndReturn(laura) {
  const dialog = laura.getByRole('dialog');
  const go = dialog.getByRole('button', { name: 'Firmar y devolver', exact: true });
  await dialog.getByRole('checkbox', { name: CONSENT }).check();
  await expect(go).toBeEnabled();
  await go.click();
  await expect(laura.getByText('¡Firmado!')).toBeVisible();
}

/* «Tu firma» opens on Dibujar (#196): draws one stroke on its pad, so its main button (Firmar or Guardar) can save it. With press, presses it too. */
export async function drawSignature(page, { press = false } = {}) {
  const dialog = page.getByRole('dialog');
  const canvas = dialog.locator('#mp canvas');
  await expect(canvas).toBeVisible();
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height * 0.6);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.3, { steps: 6 });
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.55, { steps: 6 });
  await page.mouse.up();
  await expect(dialog.locator('#ps')).toBeEnabled();
  if (press) await dialog.locator('#ps').click();
}
