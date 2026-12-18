import { test, expect } from '../fixtures/fake-api.js';
import { FUNNY } from '../fixtures/samples.js';
import { fillFirstTime, openApp, openPdf, pressMain, drawSignature, detailAsk } from '../fixtures/app.js';

/* After the details the fill asks «¿Pongo la fecha de hoy?» for the date blank; Sí puts today's date and finishes the fill. */
async function todayDate(page) {
  const ask = detailAsk(page).filter({ hasText: '¿Pongo la fecha de hoy?' });
  // answerInChat may have answered it already
  const yes = ask.getByRole('button', { name: 'Sí', exact: true });
  if (await yes.isVisible().catch(() => false)) await yes.click();
  await expect(ask).toHaveCount(0);
}

/* Issue #164: Copiar enlace with an API that takes seconds to answer (asleep). The browser only lets a page write to the clipboard
   right after a click; the copy must start in the click and still put the link there once the request answers. */

const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));
const SLOW_MS = 6000;

test.beforeEach(async ({ context }, testInfo) => {
  test.skip(!['chromium', 'webkit'].includes(testInfo.project.name), 'The clipboard is tried in Chrome and Safari on a computer');
  // only reading is granted: a granted clipboard-write would let Chromium write with no click, which hides the bug
  try {
    await context.grantPermissions(['clipboard-read']);
  } catch {
    // a browser without this permission name copies without asking
  }
});

/* What the clipboard holds, pasted into a field of the page as a person would. */
async function pasted(page) {
  await page.evaluate(() => {
    const box = document.createElement('textarea');
    box.id = 'pasteHere';
    document.body.appendChild(box);
    box.focus();
  });
  await page.keyboard.press('ControlOrMeta+V');
  const text = await page.locator('#pasteHere').inputValue();
  await page.evaluate(() => document.querySelector('#pasteHere').remove());
  return text;
}

/* Puts other text in the clipboard as a person would: selected in a field and copied with the keyboard. */
async function copiedByHand(page, text) {
  await page.evaluate(value => {
    const box = document.createElement('textarea');
    box.id = 'copyFrom';
    box.value = value;
    document.body.appendChild(box);
    box.select();
  }, text);
  await page.keyboard.press('ControlOrMeta+C');
  await page.evaluate(() => document.querySelector('#copyFrom').remove());
}

test('Copiar enlace puts the link in the clipboard even when the send takes 6 s', async ({ page, api }) => {
  test.setTimeout(60_000);
  await openApp(page);
  await openPdf(page, STORAGE);
  await fillFirstTime(page);
  await todayDate(page);
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();

  // the API is asleep: the send answers after 6 s, past the few seconds a click lets a page write to the clipboard
  await page.route(url => url.pathname === '/api/sign-requests', async route => {
    if (route.request().method() === 'POST') await new Promise(resolve => setTimeout(resolve, SLOW_MS));
    await route.fallback();
  });

  await pressMain(page, 'Enviar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByLabel('Quién firma').fill('Laura');
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  const field = dialog.getByLabel('Enlace para firmar');
  await expect(field).toHaveValue(/\/firmar\/#SIGNER-1$/, { timeout: SLOW_MS + 5000 });
  const link = await field.inputValue();
  expect(api.callsTo('POST', '/api/sign-requests')).toHaveLength(1);

  // never asks to copy it by hand on the first try
  await expect(dialog.getByText('No se ha podido copiar. Cópialo a mano.')).toBeHidden();
  const again = dialog.getByRole('button', { name: 'Copiar enlace' });
  if (await again.isVisible()) {
    // a browser that cannot wait for the link in the clipboard: the link exists now, so the second click copies it at once
    await again.click();
  }
  await expect(dialog.getByText('Enlace copiado. Mándaselo a quien firma.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Listo' })).toBeVisible();
  expect(await pasted(page)).toBe(link);
  expect(api.callsTo('POST', '/api/sign-requests')).toHaveLength(1);

  // while it waits the nav button stays «Enviar» (cdd819e) and copies the same link again
  await dialog.getByRole('button', { name: 'Listo' }).click();
  await expect(dialog).toBeHidden();
  await copiedByHand(page, 'otra cosa');
  expect(await pasted(page)).toBe('otra cosa');
  await pressMain(page, 'Enviar', () => expect(page.getByText('Enlace copiado', { exact: true })).toBeVisible({ timeout: 2000 }));
  expect(await pasted(page)).toBe(link);
  expect(api.callsTo('POST', '/api/sign-requests')).toHaveLength(1);
});
