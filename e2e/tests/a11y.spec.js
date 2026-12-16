import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { openApp, openPdf } from '../fixtures/app.js';

// axe reads the DOM, so the result does not depend on the engine: one project is enough.
test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'axe analyses the DOM; it runs in chromium only');
});

/* The text only measures the same everywhere once Inter is in: wait for the fonts the page asked for. */
async function fontsLoaded(page) {
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => page.evaluate(() => [...document.fonts].filter((f) => f.status === 'loaded' && f.family.includes('Inter')).length)).toBeGreaterThan(0);
}

async function seriousViolations(page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  return violations
    .filter(v => v.impact === 'serious' || v.impact === 'critical')
    .map(v => `${v.impact} ${v.id}: ${v.nodes.map(n => n.target.join(' ')).join(', ')}`);
}

test('the landing has no serious or critical accessibility failures', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await fontsLoaded(page);
  expect(await seriousViolations(page)).toEqual([]);
});

test('the landing in English has no serious or critical accessibility failures', async ({ page }) => {
  await page.goto('/?lang=en');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await fontsLoaded(page);
  expect(await seriousViolations(page)).toEqual([]);
});

test.describe('the landing with motion', () => {
  test.use({ reducedMotion: 'no-preference' });

  for (const path of ['/', '/?lang=en']) {
    test(`${path} has no serious or critical failures while the demo plays and after every step`, async ({ page }) => {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await fontsLoaded(page);
      await page.waitForTimeout(1500);
      expect(await seriousViolations(page)).toEqual([]);
      for (const tab of await page.getByRole('tab').all()) {
        await tab.click();
        await page.waitForTimeout(600);
        expect(await seriousViolations(page)).toEqual([]);
      }
      // Each sheet while it rises: axe runs right after the scroll, with the text still entering.
      for (const id of ['features', 'free', 'faq', 'project']) {
        await page.locator(`#${id}`).scrollIntoViewIfNeeded();
        expect(await seriousViolations(page), id).toEqual([]);
      }
      // Every sheet and the open questions, once they have risen.
      await page.locator('.faq details').first().locator('summary').scrollIntoViewIfNeeded();
      await page.locator('.faq details').first().locator('summary').click();
      await page.locator('.leaf-close').scrollIntoViewIfNeeded();
      await page.waitForTimeout(1200);
      expect(await seriousViolations(page)).toEqual([]);
    });
  }
});

test('the landing demo is an image with a label, its steps are tabs and the clips are decorative', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#demo')).toHaveAttribute('role', 'img');
  await expect(page.locator('#demo')).toHaveAttribute('aria-label', /.{20,}/);
  await expect(page.locator('.steps')).toHaveAttribute('role', 'tablist');
  for (const tab of await page.getByRole('tab').all()) await expect(tab).toHaveAttribute('aria-selected', /true|false/);
  const clips = page.locator('svg.clip');
  await expect(clips).toHaveCount(3);
  for (const clip of await clips.all()) {
    await expect(clip).toHaveAttribute('aria-hidden', 'true');
    await expect(clip).not.toHaveAttribute('tabindex', /.*/);
  }
});

test('Archivos has no serious or critical accessibility failures', async ({ page }) => {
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

/* #235: every window is named by its title, passes axe's aria-dialog-name, and gives the focus back to what opened it. */
async function dialogNameViolations(page) {
  const { violations } = await new AxeBuilder({ page }).include('#layer').withRules(['aria-dialog-name']).analyze();
  return violations.map(v => v.id);
}

test('Descargar and Firmar con certificado are named windows that give the focus back when they close', async ({ page }) => {
  await openApp(page);
  await openPdf(page, CONTRACT);

  const download = page.getByRole('button', { name: 'Descargar', exact: true }).first();
  await download.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Descargar' })).toBeVisible();
  expect(await dialogNameViolations(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(download).toBeFocused();

  const plus = page.getByRole('button', { name: 'Añadir a la página' });
  await plus.focus();
  await page.keyboard.press('d');
  await expect.poll(() => page.evaluate(() => document.body.classList.contains('placing'))).toBe(true);
  const sheet = page.locator('#pages .sheet').first();
  const box = await sheet.boundingBox();
  await sheet.click({ position: { x: box.width * 0.5, y: box.height * 0.7 } });
  await expect(page.getByRole('dialog', { name: 'Firmar con certificado' })).toBeVisible();
  expect(await dialogNameViolations(page)).toEqual([]);
});
