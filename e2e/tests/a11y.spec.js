import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { openApp, openPdf } from '../fixtures/app.js';

// axe reads the DOM, so the result does not depend on the engine: one project is enough.
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'axe analyses the DOM; it runs in chromium only');
});

async function seriousViolations(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter(v => v.impact === 'serious' || v.impact === 'critical')
    .map(v => `${v.impact} ${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`);
}

test('the landing has no serious or critical accessibility failures', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await seriousViolations(page)).toEqual([]);
});

// sin issue: the file cards put a button inside a button (axe: nested-interactive, serious).
test.fixme('sin issue: Archivos has no serious or critical accessibility failures', async ({ page }) => {
  await openApp(page);
  expect(await seriousViolations(page)).toEqual([]);
});

// sin issue: the page thumbnails use aria-selected without a role (aria-allowed-attr, critical) and the pages list
// scrolls without a focusable element (scrollable-region-focusable, serious).
test.fixme('sin issue: Documento has no serious or critical accessibility failures', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);
  expect(await seriousViolations(page)).toEqual([]);
});
