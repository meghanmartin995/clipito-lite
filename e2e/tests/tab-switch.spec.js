import { test, expect, actions } from '../fixtures/fake-api.js';
import { FUNNY } from '../fixtures/samples.js';
import { askWhenFree, drawSignature, fillFirstTime, openApp, openPdf, pressMain } from '../fixtures/app.js';

/* #220: an open window stays open when the person goes to another tab or app and comes back, with what she typed in it.
   Coming back can mean a click on the page to bring it to the front: that click lands on the dark backdrop and must not close the window. */

const STORAGE = FUNNY.find(path => path.endsWith('alquiler-trastero-gnomos.pdf'));

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'The windows are the same on every browser; the tab switch is tried on Chromium');
});

/* The tab is hidden and shown again (as when switching tabs), the window loses and gets back the focus, and the first click on coming back lands on the backdrop. */
async function awayAndBack(page) {
  await page.waitForTimeout(500); // the window has been open a moment (a click in its first 400 ms never closes it)
  await page.evaluate(() => {
    const set = state => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => state === 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    window.dispatchEvent(new Event('blur'));
    set('hidden');
    set('visible');
    window.dispatchEvent(new Event('focus'));
  });
  await page.mouse.click(4, 4); // a corner of the page: the backdrop, outside the window
  await page.waitForTimeout(600); // what a check on coming back would do happens now
}

/* Signed by me and sent to Laura: a send waits, so coming back to the tab asks for its answer. */
async function sentToLaura(page) {
  const dialog = page.getByRole('dialog');
  await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await drawSignature(page); // Tu firma opens on Dibujar (#196)
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog).toBeHidden();
  await pressMain(page, 'Enviar', () => expect(dialog).toBeVisible({ timeout: 2000 }));
  await dialog.getByLabel('Quién firma').fill('Laura');
  await dialog.getByRole('button', { name: 'Copiar enlace' }).click();
  await expect(dialog.getByLabel('Enlace para firmar')).toHaveValue(/\/firmar\/#\S+/);
  await dialog.getByRole('button', { name: /Cancelar|Cerrar|Listo/ }).first().click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('dialog')).toBeHidden(); // the nav button stays «Enviar» while the link waits (cdd819e)
  await expect(page.locator('#tb-send, [title^="Enviar"]').first()).toBeVisible();
}

const addMenu = async (page, item) => {
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  await page.locator(`#addMenu [data-add="${item}"]`).click();
};

/* Each window: how it opens, and the field typed in (none in Descargar). */
const WINDOWS = {
  'Tu firma': {
    open: async (page, api) => {
      api.replyAsk(actions({ name: 'ask_user', input: { window: 'signature' } }));
      await askWhenFree(page, api, 'cambia mi firma');
      await page.getByRole('dialog').getByRole('button', { name: 'Escribir', exact: true }).click(); // it opens on Dibujar (#196)
    },
    field: 'Tu nombre',
  },
  'Tus datos': {
    open: async page => {
      await page.getByRole('button', { name: 'Archivos', exact: true }).click();
      await page.getByRole('button', { name: 'Tus datos' }).click();
    },
    field: 'Nombre',
  },
  Enviar: { open: page => pressMain(page, 'Enviar', () => expect(page.getByRole('dialog')).toBeVisible({ timeout: 2000 })), field: 'Quién firma', alone: true },
  Descargar: { open: page => page.keyboard.press('ControlOrMeta+s') },
  Certificado: {
    open: async (page, api, pending) => {
      await addMenu(page, 'cert');
      if (pending) await page.getByRole('button', { name: 'Firmar igual' }).click(); // with a send waiting it asks first
      await page.locator('#pages .sheet').first().click({ position: { x: 200, y: 300 } });
    },
    field: 'Contraseña del certificado',
  },
};

for (const pending of [false, true]) {
  for (const [name, { open, field, alone }] of Object.entries(WINDOWS)) {
    if (pending && alone) continue; // with a send waiting, its button copies the link again instead
    test(`${name} stays open with what was typed after switching tabs${pending ? ', with a send waiting' : ''}`, async ({ page, api }) => {
      await openApp(page);
      await openPdf(page, STORAGE);
      await fillFirstTime(page);
      if (pending) await sentToLaura(page);
      else if (name === 'Enviar') { // Enviar is offered once I have signed
        const dialog = page.getByRole('dialog');
        await pressMain(page, 'Firmar por mí', () => expect(dialog).toBeVisible({ timeout: 2000 }));
        await drawSignature(page);
        await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
        await expect(dialog).toBeHidden();
      }
      const dialog = page.getByRole('dialog');
      await open(page, api, pending);
      await expect(dialog).toBeVisible();
      const input = field ? dialog.getByLabel(field) : null;
      if (input) await input.fill('Escrito antes');

      await awayAndBack(page);

      await expect(dialog).toBeVisible();
      if (input) await expect(input).toHaveValue('Escrito antes');
      // a click on the backdrop once she is back still closes it, as before
      await page.mouse.click(4, 4);
      await expect(dialog).toBeHidden();
    });
  }
}
