import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '../fixtures/fake-api.js';
import { openApp } from '../fixtures/app.js';

const here = dirname(fileURLToPath(import.meta.url));
const HEIC = join(here, '..', 'fixtures', 'foto.heic');
// The CSP of production, read from netlify.toml so the test cannot drift from it
const CSP = readFileSync(join(here, '..', '..', 'netlify.toml'), 'utf8').match(/Content-Security-Policy = "([^"]+)"/)[1];

test.describe('heic', () => {
  test.skip(({ browserName, isMobile }) => browserName !== 'chromium' || isMobile, 'Escenario 5: solo Chromium de escritorio');

  test('una .heic se abre en Chromium con la CSP de producción', async ({ page }) => {
    expect(CSP).not.toContain("'unsafe-eval'");
    expect(CSP).toContain("'wasm-unsafe-eval'");
    await page.route('**/app/**', async route => {
      if (route.request().resourceType() !== 'document') return route.continue();
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': CSP } });
    });
    const problems = [];
    page.on('console', message => { if (/Content Security Policy|Refused to/i.test(message.text())) problems.push(message.text()); });
    page.on('pageerror', error => problems.push(error.message));
    await page.addInitScript(() => {
      window.__csp = [];
      document.addEventListener('securitypolicyviolation', e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
    });
    const requests = [];
    const sent = [];
    page.on('request', request => { requests.push(request.url()); if (request.method() !== 'GET') sent.push(request.url()); });

    await openApp(page);
    expect(requests.some(url => /heic-to/.test(url))).toBe(false); // the library is not loaded until a .heic needs it
    await page.locator('#fileIn').setInputFiles(HEIC);

    await expect(page.locator('#doc')).toBeVisible();
    await expect(page.locator('#fname')).toHaveText('foto');
    await expect(page.locator('#rail').getByLabel(/^Página \d+$/)).toHaveCount(1);
    await expect(page.getByText(/No se puede abrir|Algo ha fallado|Este archivo no se puede|no se puede leer/i)).toHaveCount(0);
    expect(await page.evaluate(() => window.__csp)).toEqual([]);
    expect(problems).toEqual([]);
    expect(sent).toEqual([]); // the photo does not leave the browser
    expect(requests.some(url => /heic-to/.test(url))).toBe(true); // and the library came from the own origin
    expect(requests.filter(url => /heic-to/.test(url)).every(url => url.startsWith('http://localhost'))).toBe(true);
  });
});
