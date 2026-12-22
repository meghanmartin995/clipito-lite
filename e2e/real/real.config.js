import { defineConfig, devices } from '@playwright/test';

/* Real documents against the real API and model, by hand only (never in CI): serve a build made with VITE_API_URL pointing at a
   local API, then from e2e/
     QA_DOCS=/path/to/manifest.json QA_OUT=/path/to/out APP_ORIGIN=http://localhost:4831 npx playwright test -c real/real.config.js --project=chromium
   Each document of the manifest runs open, fill, sign, a question, the download and a send that a second person signs from the
   link, and leaves its screenshots and a report in QA_OUT. The documents are third parties' and never go in the repository. */
export default defineConfig({
  testDir: '.',
  testMatch: /contracts\.spec\.js$/,
  timeout: 300_000,
  expect: { timeout: 10_000 },
  retries: 0,
  fullyParallel: true,
  workers: Number(process.env.QA_WORKERS) || 2,
  reporter: [['list']],
  use: {
    baseURL: process.env.APP_ORIGIN || 'http://localhost:4831',
    locale: 'es-ES',
    reducedMotion: 'reduce',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'iphone', use: { ...devices['iPhone 15'] } },
  ],
});
