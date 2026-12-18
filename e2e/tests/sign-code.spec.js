import { test, expect } from '../fixtures/fake-api.js';
import { FUNNY } from '../fixtures/samples.js';
import { drawSignature, fillFirstTime, openApp, openPdf, pressMain, signBackInApp, detailAsk } from '../fixtures/app.js';

/* After the details the fill asks «¿Pongo la fecha de hoy?» for the date blank; Sí puts today's date and finishes the fill. */
async function todayDate(page) {
  const ask = detailAsk(page).filter({ hasText: '¿Pongo la fecha de hoy?' });
  // answerInChat may have answered it already
  const yes = ask.getByRole('button', { name: 'Sí', exact: true });
  if (await yes.isVisible().catch(() => false)) await yes.click();
  await expect(ask).toHaveCount(0);
}

/* The code to sign: who sends asks for a code to Laura's mobile; Laura types it before she sees the document. */
const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'The code to sign is tried in Chromium; the window and the page are the same code elsewhere');
});

/* The storage contract signed by the sender; the main button is then Enviar. */
async function signedByMe(page) {
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page);
  await todayDate(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();
}

const lookAtTheSend = page => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('without keys for SMS or email, the code row shows but no code is asked for', async ({ page, api }) => {
  await signedByMe(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Enviar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByLabel('Quién firma').fill('Laura');
  // the option always shows and can be ticked; without a provider switched on the link goes without a code
  const ask = dialog.getByLabel('Pedir un código para firmar');
  await expect(ask).not.toBeChecked();
  await ask.check();
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(dialog.getByLabel('Enlace para firmar')).toHaveValue(/\/firmar\/#\S+/);
  expect(api.callsTo('POST', '/api/sign-requests/sender/code')).toHaveLength(0);
});

test('the sender asks for a code by SMS and Laura types it before signing', async ({ page, context, api }) => {
  api.signRequests.codeChannels = ['sms', 'email'];
  await signedByMe(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Enviar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByLabel('Quién firma').fill('Laura');

  // one row, off by default; the (i) says when it is needed
  const ask = dialog.getByLabel('Pedir un código para firmar');
  await expect(ask).not.toBeChecked();
  await expect(dialog.getByLabel('Móvil o correo')).toBeHidden();
  await dialog.getByRole('button', { name: 'Cuándo usarlo' }).hover();
  await expect(dialog.getByRole('tooltip')).toHaveText(/contratos o documentos importantes/);
  await ask.check();
  await dialog.getByLabel('Móvil o correo').fill('612 345 678');
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  const field = dialog.getByLabel('Enlace para firmar');
  await expect(field).toHaveValue(/\/firmar\/#\S+/);
  const link = await field.inputValue();
  await dialog.getByRole('button', { name: /Cancelar|Cerrar|Listo/ }).first().click();
  expect(api.callsTo('POST', '/api/sign-requests/sender/code').map(call => call.body)).toEqual([{ channel: 'sms', to: '+34612345678' }]);

  // Laura: the code first, the document only after it
  const laura = await context.newPage();
  await api.serve(laura);
  await laura.goto(link);
  await expect(laura.getByText('Te hemos enviado un código a ···678')).toBeVisible({ timeout: 15_000 });
  expect(api.callsTo('GET', '/api/sign-requests/signer/document')).toHaveLength(0);
  const code = laura.getByLabel('Te hemos enviado un código a ···678');
  await expect(code).toHaveAttribute('autocomplete', 'one-time-code');
  await expect(code).toHaveAttribute('inputmode', 'numeric');
  await expect(laura.getByRole('button', { name: /Reenviar/ })).toBeDisabled();

  await code.fill('111111');
  await expect(laura.getByRole('alert')).toHaveText('El código no es correcto. Te quedan 4 intentos.');
  await code.fill(api.signRequests.code);
  // on a computer the document opens in the app once the code is right
  await expect(laura.locator('#doc')).toBeVisible({ timeout: 15_000 });
  await signBackInApp(laura);
  await expect.poll(() => api.callsTo('POST', '/api/sign-requests/signer/sign').length).toBe(1);
  await laura.close();

  // the record has the code: sent and verified, by SMS to ···678
  await lookAtTheSend(page);
  await expect(page.getByText('Laura lo ha firmado', { exact: false }).first()).toBeVisible(); // the nav button goes back to «Enviar» and the chat says who signed (a422af5)
  await page.getByRole('button', { name: 'Enviar', exact: true }).first().click(); // once signed, Enviar opens the record
  const record = page.getByRole('dialog');
  await expect(record.getByText('Código enviado')).toBeVisible();
  await expect(record.getByText('Código verificado')).toBeVisible();
  await expect(record.getByText('SMS a ···678').first()).toBeVisible();
});
