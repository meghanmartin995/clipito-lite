import { test, expect } from '../fixtures/fake-api.js';
import { FORM } from '../fixtures/samples.js';
import { askBox, openApp, openPdf } from '../fixtures/app.js';

/* The alpha of a computed colour: 1 for rgb(), the fourth value for rgba(). */
const alphaOf = color => {
  const parts = color.match(/[\d.]+/g)?.map(Number) ?? [];
  return parts.length > 3 ? parts[3] : 1;
};

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await openPdf(page, FORM);
});

test('the ask box shows its focus on the pill, without a square ring on its field', async ({ page }) => {
  await page.keyboard.press('/'); // the shortcut puts the keyboard focus in the box
  const input = askBox(page);
  await expect(input).toBeFocused();
  expect(await input.evaluate(el => el.matches(':focus-visible'))).toBe(true);
  await expect(input).toHaveCSS('box-shadow', 'none');
  const pill = page.locator('#askForm');
  expect(await pill.evaluate(el => getComputedStyle(el).boxShadow)).toContain('0px 0px 0px 4px');
});

test('a dialog or a sheet covers the ask bar: it is opaque and on top', async ({ page }) => {
  const dialog = page.getByRole('dialog');
  // Rellenar por mí asks in the box now; the download window is a dialog over the bar
  await expect(async () => {
    await page.getByRole('button', { name: 'Descargar', exact: true }).first().click();
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 10_000 });
  expect(alphaOf(await dialog.evaluate(el => getComputedStyle(el).backgroundColor))).toBe(1);
  // whatever of the ask bar is under the dialog is hidden by it
  const covered = await page.evaluate(() => {
    const modal = document.querySelector('.modal').getBoundingClientRect();
    const bar = document.querySelector('#askForm').getBoundingClientRect();
    const x = bar.left + bar.width / 2;
    const y = Math.max(bar.top, modal.top) + 4;
    return !document.elementFromPoint(x, Math.min(y, bar.bottom - 1))?.closest('#askForm');
  });
  expect(covered).toBe(true);
});
