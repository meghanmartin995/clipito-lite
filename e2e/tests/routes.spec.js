import { test, expect } from '../fixtures/fake-api.js';
import { ALL_SAMPLES } from '../fixtures/samples.js';
import { openApp, openPdf, readPdf, thumbnails } from '../fixtures/app.js';

test.describe('landing and app', () => {
  test('the landing at / links to the app', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tu asistente para el papeleo.');
    await expect(page).toHaveTitle('Tu asistente para el papeleo · Clipito Lite');
    await page.locator('#overview').getByRole('link', { name: 'Abrir la app' }).click();
    await expect(page).toHaveURL(/\/app\/$/);
    await expect(page.getByRole('button', { name: 'Abre un documento' })).toBeVisible();
  });

  test('serves the pdf.js cmaps and standard fonts from its own origin', async ({ request }) => {
    for (const path of ['/pdfjs/cmaps/UniJIS-UCS2-H.bcmap', '/pdfjs/standard_fonts/FoxitSerif.pfb', '/pdfjs/standard_fonts/LiberationSans-Regular.ttf']) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(200);
      expect((await response.body()).length, path).toBeGreaterThan(100);
    }
  });

  test('the landing in English links to the app in English', async ({ page }) => {
    await page.goto('/?lang=en');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Your paperwork assistant.');
    await page.locator('#overview').getByRole('link', { name: 'Open the app' }).click();
    await expect(page).toHaveURL(/\/app\/\?lang=en$/);
  });

  for (const route of ['legal', 'privacidad', 'cookies', 'condiciones']) {
    test(`the legal page /${route} loads, shares the landing style and links back`, async ({ page }) => {
      const messages = [];
      page.on('console', (m) => { if (['warning', 'error'].includes(m.type()) && !/fonts|ERR_|Failed to load resource/i.test(m.text())) messages.push(m.text()); });
      page.on('pageerror', (e) => messages.push(String(e)));
      await page.goto(`/${route}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('link[rel="stylesheet"][href*="/assets/"]')).toHaveCount(1);
      const look = () => page.evaluate(() => { const s = getComputedStyle(document.body); return [s.backgroundColor, s.fontFamily.split(',')[0]]; });
      const legal = await look();
      await page.goto('/');
      expect(await look()).toEqual(legal); // el mismo fondo y la misma tipografía que la landing
      await page.goBack();
      await expect(page.locator('.top a.brand')).toBeVisible();
      await page.locator('[data-lang-switch]').click();
      await expect(page).toHaveURL(new RegExp(`/${route}\\?lang=en$`));
      await expect(page.locator('html')).toHaveAttribute('lang', 'en');
      expect(messages).toEqual([]);
    });
  }

  test('the app at /app/ starts in Archivos', async ({ page }) => {
    await openApp(page);
    await expect(page.getByRole('heading', { name: 'Tus archivos' })).toBeHidden();
    await expect(page.getByText('Aquí aparecerán los documentos que abras')).toBeHidden();
    await expect(page.getByRole('button', { name: 'Tus datos' })).toBeHidden();
    await expect(page.locator('#doc')).toBeHidden();
  });
});

test.describe('sample PDFs', () => {
  for (const path of ALL_SAMPLES) {
    const name = path.split('/').pop();
    test(`opens ${name} in Documento without a warning`, async ({ page }) => {
      const { pageCount } = await readPdf(path);
      await openApp(page);
      await openPdf(page, path);
      await expect(page.locator('#doc')).toBeVisible();
      await expect(page.locator('#fname')).toHaveText(name.replace(/\.pdf$/, ''));
      await expect(thumbnails(page)).toHaveCount(pageCount);
      await expect(page.getByText(/No se puede abrir|Algo ha fallado|Este archivo no se puede/)).toHaveCount(0);
    });
  }
});

test.describe('fonts', () => {
  const PAGES = ['/', '/app/', '/firmar/#NO-EXISTE', '/ver/#NO-EXISTE', '/legal', '/privacidad', '/cookies', '/condiciones'];

  test('no page asks google for fonts', async ({ page, api }) => {
    await api.serve(page);
    const hosts = new Set();
    page.on('request', request => { hosts.add(new URL(request.url()).hostname); });
    for (const path of PAGES) {
      await page.goto(path, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
    }
    expect([...hosts].filter(host => /(^|\.)(googleapis|gstatic|google)\.com$/.test(host))).toEqual([]);
  });
});
