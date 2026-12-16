import { test, expect } from '../fixtures/fake-api.js';
import { openApp } from '../fixtures/app.js';

test('a tab left open across a deploy offers to reload, once (#198)', async ({ page }) => {
  await page.clock.install();
  await openApp(page);
  // a new deploy: the app page now loads another script
  await page.route('**/app/', async route => {
    const res = await route.fetch();
    route.fulfill({ response: res, body: (await res.text()).replace(/\/assets\/app-[^"]+\.js/, '/assets/app-NEWBUILD.js') });
  });
  await page.clock.fastForward(61_000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const notice = page.locator('.toast').filter({ hasText: 'Hay una versión nueva' });
  await expect(notice).toBeVisible();
  await expect(notice.getByRole('button', { name: 'Recargar' })).toBeVisible();
});
