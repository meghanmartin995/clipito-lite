import AxeBuilder from '@axe-core/playwright';
import { test, expect, actions } from '../fixtures/fake-api.js';
import { CONTRACT } from '../fixtures/samples.js';
import { askBox, openApp, openPdf, sideQuestion } from '../fixtures/app.js';
// A self-signed test .p12: nothing here is a real certificate.
import { makeTestCertificate } from '../../web/src/test-support/test-certificate.js';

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

/* #237: the notices are written in live regions that are there from the start; a question takes the focus and gives it back. */
test('the side question takes the focus on its first button and gives it back on Esc', async ({ page, api }) => {
  await openApp(page);
  await expect(page.locator('#toastLive')).toHaveAttribute('aria-live', 'polite');
  await openPdf(page, CONTRACT);
  await expect(page.locator('#toastSlot')).toHaveAttribute('aria-live', 'polite');
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'certificate' } }));
  await askBox(page).fill('Fírmalo con mi certificado');
  await askBox(page).press('Enter');
  const question = sideQuestion(page); // in the conversation above the box since #257
  await expect(question).toContainText('¿Firmas como cliente o como profesional?');
  await expect(question.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(question).toBeHidden();
  await expect(askBox(page)).toBeFocused();
});

/* #236: the certificate window keeps the focus, also after a revoked certificate, and its note has 4.5:1. */
test('the certificate window keeps the focus inside and goes back to the password on an error', async ({ page, api }) => {
  const made = makeTestCertificate({ cn: 'PRUEBA ADA - 00000000T', chain: 3 });
  api.replyCertStatus({ status: 'revoked', revokedAt: '2026-06-05T10:00:00Z', reason: 'superseded', notAfter: '2099-01-01T00:00:00Z' });
  await openApp(page);
  await openPdf(page, CONTRACT);
  api.replyAsk(actions({ name: 'ask_user', input: { window: 'certificate' } }));
  await askBox(page).fill('Fírmalo con mi certificado');
  await page.getByRole('button', { name: 'Enviar petición' }).click();
  await sideQuestion(page).getByRole('button', { name: 'profesional', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect.poll(() => dialog.evaluate(d => d.contains(document.activeElement))).toBe(true);
  for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    expect(await dialog.evaluate(d => d.contains(document.activeElement))).toBe(true);
  }

  await dialog.locator('#p12').setInputFiles({ name: 'prueba.p12', mimeType: 'application/x-pkcs12', buffer: Buffer.from(made.bytes) });
  const password = dialog.getByLabel('Contraseña del certificado');
  await expect(password).toBeFocused();
  const { violations } = await new AxeBuilder({ page }).include('[role=dialog]').withRules(['color-contrast']).analyze();
  expect(violations).toEqual([]);

  await password.fill(made.password);
  await dialog.getByRole('button', { name: 'Firmar', exact: true }).click();
  await expect(dialog.locator('.certerr')).toContainText('revocado');
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute('aria-invalid', 'true');
  await expect(password).toHaveAttribute('aria-describedby', 'p12err');
  await expect(dialog.locator('#p12err')).toHaveClass(/certerr/);
  await page.locator('body').evaluate(b => document.activeElement.blur());
  await page.keyboard.press('Tab');
  expect(await dialog.evaluate(d => d.contains(document.activeElement))).toBe(true);
});
