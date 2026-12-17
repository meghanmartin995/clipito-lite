import { test, expect } from '../fixtures/fake-api.js';
import { openApp, fillFirstTime } from '../fixtures/app.js';

test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'Chromium only');

/* Placing Iniciales from + on a filled document draws the pages again: the view stays on the page where they went. */
test('Iniciales on page 2 of a filled document keep the view on page 2', async ({ page }) => {
  test.setTimeout(60_000);
  await openApp(page);
  await page.locator('#fileIn').setInputFiles('../docs/samples/funny/alquiler-trastero-gnomos.pdf');
  await expect(page.locator('#pages .sheet').first()).toBeVisible({ timeout: 15_000 });
  await fillFirstTime(page);
  const yes = page.locator('#askOut').getByRole('button', { name: 'Sí', exact: true });
  if (await yes.isVisible().catch(() => false)) await yes.click();
  await page.waitForTimeout(1500);
  const sheet = page.locator('#pages .sheet').nth(1);
  await sheet.scrollIntoViewIfNeeded();
  await page.locator('#pages').evaluate(el => { el.scrollTop += 150; });
  const before = await page.locator('#pages').evaluate(el => el.scrollTop);
  expect(before).toBeGreaterThan(300);
  await page.locator('#fab').click();
  await page.locator('#addMenu [data-add="ini"]').click();
  const box = await sheet.boundingBox();
  await page.mouse.click(box.x + box.width * 0.85, Math.max(box.y, 80) + 150);
  await expect(page.locator('#pages .pl-ini')).toHaveCount(1);
  await page.waitForTimeout(800);
  expect(Math.abs(await page.locator('#pages').evaluate(el => el.scrollTop) - before)).toBeLessThan(5);
});
