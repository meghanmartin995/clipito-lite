import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { askBox, openApp, openPdf } from '../fixtures/app.js';

/* Each row of the + menu has a letter (issue #166). The letter does what choosing the row does,
   only with the menu open or the focus on + (WCAG 2.1.4, #240), and never fires while the person types.
   T works anywhere on the document: it starts a text as Texto does. */
const ROWS = [
  { name: 'Firma', key: 'f', dialog: 'Tu firma' },
  { name: 'Iniciales', key: 'i', dialog: 'Tus iniciales' },
  { name: 'Firma digital', key: 'd', placing: 'la firma digital' },
  { name: 'Sello de empresa', key: 'e', dialog: 'Sello de empresa' },
  { name: 'Texto', key: 't', placing: 'el texto' },
  { name: 'Fecha', key: 'h', placing: 'la fecha', status: 'Fecha' },
  { name: 'Marca', key: 'm', placing: 'la marca', status: 'Marca' },
  { name: 'Dibujar', key: 'p', placing: 'el dibujo', status: 'Dibujar' },
  { name: 'Resaltar', key: 's', placing: 'el resaltado', status: 'Resaltar' },
  { name: 'Tapar', key: 'b', placing: 'lo tapado', status: 'Tapar' },
  { name: 'Tachar', key: 'x', placing: 'lo tachado', status: 'Tachar' },
];

/* what the person sees after choosing: place mode and its hint, the dialog, the menu */
const state = page => page.evaluate(() => ({
  placing: document.body.classList.contains('placing'),
  hint: document.body.classList.contains('placing') ? document.querySelector('.toast span')?.textContent ?? null : null,
  dialog: document.querySelector('#layer .modal h2')?.textContent ?? null,
  menu: !document.getElementById('addMenu').hidden,
}));
const settled = async page => { await expect.poll(async () => { const s = await state(page); return s.placing || Boolean(s.dialog); }).toBe(true); return state(page); };
async function reset(page) {
  await page.keyboard.press('Escape');
  await expect.poll(() => state(page)).toEqual({ placing: false, hint: null, dialog: null, menu: false });
  await page.evaluate(() => document.activeElement?.blur?.()); // the focus back on the page
}
const nothing = { placing: false, hint: null, dialog: null, menu: false };
const plus = page => page.getByRole('button', { name: 'Añadir a la página' });

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(isMobile, 'letters need a keyboard; on a phone nothing changes');
  await openApp(page);
  await openPdf(page, CONTRACT);
});

test('each row of the + menu shows its letter and announces it', async ({ page }) => {
  await page.getByRole('button', { name: 'Añadir a la página' }).click();
  const items = page.getByRole('menu').getByRole('menuitem');
  await expect(items).toHaveCount(ROWS.length);
  for (const [n, row] of ROWS.entries()) {
    const item = items.nth(n);
    await expect(item).toHaveAccessibleName(row.name);
    await expect(item).toHaveAttribute('aria-keyshortcuts', row.key.toUpperCase());
    await expect(item.locator('kbd')).toHaveText(row.key.toUpperCase());
    await expect(item.locator('kbd')).toBeVisible();
  }
});

for (const row of ROWS) {
  test(`${row.key.toUpperCase()} does what ${row.name} does in the + menu, with + focused or the menu open`, async ({ page }) => {
    await page.getByRole('button', { name: 'Añadir a la página' }).click();
    await page.getByRole('menuitem', { name: row.name, exact: true }).click();
    const clicked = await settled(page);
    expect(clicked.menu).toBe(false);
    if (row.placing) {
      expect(clicked.placing).toBe(true);
      expect(clicked.hint).toMatch(row.status ? `${row.status} · Esc para terminar` : new RegExp(`donde va ${row.placing}$`)); // a row that stays on says so (#213)
    } else expect(clicked.dialog).toBe(row.dialog);
    await reset(page);

    await page.keyboard.press(row.key); // anywhere else on the page the letter does nothing, but T, which starts a text anywhere
    if (row.key === 't') {
      await expect.poll(() => state(page)).toEqual(clicked);
      await reset(page);
    } else expect(await state(page)).toEqual(nothing);
    await plus(page).focus();
    await page.keyboard.press(row.key);
    await expect.poll(() => state(page)).toEqual(clicked);
    await reset(page);

    await page.getByRole('button', { name: 'Añadir a la página' }).click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press(row.key);
    await expect.poll(() => state(page)).toEqual(clicked);
  });
}

test('typing in the ask box triggers nothing', async ({ page }) => {
  await askBox(page).click();
  await page.keyboard.type('fidethm');
  await expect(askBox(page)).toHaveValue('fidethm');
  expect(await state(page)).toEqual(nothing);
});

test('typing in a text item triggers nothing', async ({ page }) => {
  await plus(page).focus();
  await page.keyboard.press('t');
  await expect.poll(() => state(page).then(s => s.placing)).toBe(true);
  const sheet = page.locator('#pages .sheet').first();
  const box = await sheet.boundingBox();
  await sheet.click({ position: { x: box.width * 0.3, y: box.height * 0.5 } });
  const text = page.locator('#pages .pltext');
  await expect(text).toBeFocused();
  await page.keyboard.type('fidethm');
  await expect(text).toHaveText('fidethm');
  expect(await state(page)).toEqual(nothing);
});

test('a letter does nothing with a dialog open or a modifier held', async ({ page }) => {
  await plus(page).focus();
  await page.keyboard.press('e');
  await expect.poll(() => state(page).then(s => s.dialog)).toBe('Sello de empresa');
  await page.getByRole('dialog').getByRole('button').last().focus();
  await page.keyboard.press('f');
  expect((await state(page)).dialog).toBe('Sello de empresa');
  await reset(page);
  await plus(page).focus();
  for (const mod of ['Alt', 'Shift', 'Control']) await page.keyboard.press(`${mod}+h`);
  expect(await state(page)).toEqual(nothing);
});

test('with no document open the letters do nothing', async ({ page }) => {
  await openApp(page);
  await page.keyboard.press('f');
  await page.keyboard.press('t');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => document.body.classList.contains('placing'))).toBe(false);
});

test('a letter does nothing with the focus on a page thumbnail', async ({ page }) => {
  const thumb = page.locator('#rail .thumb').first();
  await thumb.focus();
  await expect(thumb).toBeFocused();
  await page.keyboard.press('h');
  expect(await state(page)).toEqual(nothing);
});

test('Esc in the menu, choosing a row and ending a tool give the focus back to +', async ({ page }) => {
  await plus(page).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toBeHidden();
  await expect(plus(page)).toBeFocused();

  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Fecha', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => state(page).then(s => s.placing)).toBe(true);
  await expect(plus(page)).toBeFocused();
  await page.keyboard.press('Escape');
  expect(await state(page)).toEqual(nothing);
  await expect(plus(page)).toBeFocused();
});
