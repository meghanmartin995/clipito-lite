// @vitest-environment node
/* Opens a PDF in a real browser against the production build and CSP. Runs only with PDF_BROWSERS=1 (build first).
   CHROMIUM_PATH is the executable of a Chromium that lacks the new JavaScript methods (143); WebKit is the one Playwright installed. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, webkit } from 'playwright-core';
import { preview } from 'vite';

const enabled = process.env.PDF_BROWSERS === '1';
const root = process.cwd();
const FIXTURE = join(root, 'src/pdf/__fixtures__/segundo.pdf');

const cspOf = () => {
  const toml = readFileSync(join(root, '../netlify.toml'), 'utf8');
  const match = toml.match(/^\s*Content-Security-Policy\s*=\s*"([^"]+)"/m);
  if (!match) throw new Error('netlify.toml has no Content-Security-Policy');
  return match[1];
};

let server;
let origin;

beforeAll(async () => {
  if (!enabled) return;
  if (!existsSync(join(root, 'dist/app/index.html'))) throw new Error('Run npm run build first');
  server = await preview({ root, logLevel: 'error', preview: { host: '127.0.0.1', port: 4173, strictPort: false, headers: { 'Content-Security-Policy': cspOf() } } });
  origin = server.resolvedUrls.local[0].replace(/\/$/, '');
}, 60000);

afterAll(async () => {
  await server?.close();
});

/* The app pings its API on load (the build has no production API URL) and Chromium asks for a favicon: neither is about PDFs. */
const unrelated = text => text.includes('/healthz') || text.includes('localhost:8000') || text.includes('/favicon.ico');

/* Page-side removal of methods a native browser has, for engines newer than the target ones (the worker is not touched). */
const STRIP = `for (const [owner, keys] of [[Map.prototype, ['getOrInsert', 'getOrInsertComputed']], [WeakMap.prototype, ['getOrInsert', 'getOrInsertComputed']], [Math, ['sumPrecise']], [Promise, ['try', 'withResolvers']], [URL, ['parse']], [Response.prototype, ['bytes']], [Blob.prototype, ['bytes']], [Set.prototype, ['intersection']], [AbortSignal, ['any']], [Uint8Array.prototype, ['toHex', 'toBase64']], [Uint8Array, ['fromHex', 'fromBase64']]]) for (const key of keys) delete owner[key]; for (const key of ['map', 'filter', 'some', 'every', 'find', 'reduce', 'forEach', 'flatMap', 'take', 'drop', 'toArray']) delete Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))[key];`;

async function drawFixture(browserType, options, { strip = false } = {}) {
  const browser = await browserType.launch(options);
  try {
    const page = await browser.newPage();
    const problems = [];
    page.on('pageerror', error => problems.push(`pageerror: ${error.message}`));
    page.context().on('response', response => { if (response.status() >= 400) problems.push(`http ${response.status()}: ${response.url()}`); });
    page.on('console', message => {
      if ((message.type() === 'error' || /content security policy/i.test(message.text())) && !unrelated(`${message.text()} ${message.location().url}`)) problems.push(`console: ${message.text()} ${message.location().url}`);
    });
    if (strip) await page.addInitScript(STRIP);
    await page.addInitScript(() => {
      window.__nativeMethod = typeof Map.prototype.getOrInsertComputed === 'function';
      window.__violations = [];
      document.addEventListener('securitypolicyviolation', event => window.__violations.push(`${event.violatedDirective} ${event.blockedURI}`));
    });
    await page.goto(`${origin}/app/`);
    await page.setInputFiles('#fileIn', FIXTURE);
    await page.waitForSelector('.pdfpage canvas', { timeout: 30000 });
    // let the text layer and any late failure settle
    await page.waitForTimeout(500);
    const result = await page.evaluate(() => {
      const canvas = document.querySelector('.pdfpage canvas');
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let ink = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i + 3] && (data[i] < 250 || data[i + 1] < 250 || data[i + 2] < 250)) ink++;
      return {
        ink,
        width: canvas.width,
        height: canvas.height,
        failures: document.querySelectorAll('.pdffail').length,
        nativeMethod: window.__nativeMethod,
        violations: window.__violations,
      };
    });
    return { ...result, violations: result.violations.filter(v => !unrelated(v)), version: browser.version(), problems };
  } finally {
    await browser.close();
  }
}

describe.skipIf(!enabled)('a PDF is drawn in a real browser under the production CSP', () => {
  test('draws a PDF in Chromium 143 under the production CSP', async () => {
    const executablePath = process.env.CHROMIUM_PATH;
    expect(executablePath, 'CHROMIUM_PATH must point to Chromium 143').toBeTruthy();
    const r = await drawFixture(chromium, { executablePath });
    console.log(`chromium ${r.version}: ${r.width}x${r.height}, ${r.ink} inked pixels`);
    expect(r.version.split('.')[0]).toBe('143');
    expect(r.nativeMethod, 'this Chromium must not have Map.prototype.getOrInsertComputed').toBe(false);
    expect(r.ink).toBeGreaterThan(0);
    expect(r.failures).toBe(0);
    expect(r.violations).toEqual([]);
    expect(r.problems).toEqual([]);
  }, 90000);

  test('draws a PDF in WebKit under the production CSP', async () => {
    const r = await drawFixture(webkit);
    console.log(`webkit ${r.version}: ${r.width}x${r.height}, ${r.ink} inked pixels, native getOrInsertComputed: ${r.nativeMethod}`);
    expect(r.ink).toBeGreaterThan(0);
    expect(r.failures).toBe(0);
    expect(r.violations).toEqual([]);
    expect(r.problems).toEqual([]);
  }, 90000);

  test('draws a PDF in WebKit with the page-side methods removed', async () => {
    const r = await drawFixture(webkit, undefined, { strip: true });
    console.log(`webkit ${r.version} stripped: ${r.ink} inked pixels`);
    expect(r.nativeMethod).toBe(false);
    expect(r.ink).toBeGreaterThan(0);
    expect(r.failures).toBe(0);
    expect(r.violations).toEqual([]);
    expect(r.problems).toEqual([]);
  }, 90000);
});
