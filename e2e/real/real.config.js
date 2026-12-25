import { defineConfig, devices } from '@playwright/test';

/* Real documents against the real API and model, never in CI: scripts/real_contracts.py builds the web, starts a local API and runs
   this with QA_DOCS (the manifest), QA_OUT, QA_REPORT and APP_ORIGIN set.
   Each document of the manifest runs open, fill, sign, a question, the download and a send that a second person signs from the
   link, and leaves its screenshots and a report in QA_OUT. The documents are third parties' and never go in the repository. */
export default defineConfig({
  testDir: '.',
  testMatch: /contracts\.spec\.js$/,
  outputDir: process.env.QA_OUT ? `${process.env.QA_OUT}/failed/${process.env.QA_TURN || 0}` : 'test-results',
  timeout: 300_000,
  expect: { timeout: 10_000 },
  retries: 0,
  fullyParallel: true,
  workers: Number(process.env.QA_WORKERS) || 2,
  reporter: [['list'], ...(process.env.QA_REPORT ? [['json', { outputFile: process.env.QA_REPORT }]] : [])],
  use: {
    baseURL: process.env.APP_ORIGIN || 'http://localhost:4831',
    locale: 'es-ES',
    reducedMotion: 'reduce',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'iphone', use: { ...devices['iPhone 15'] } },
  ],
});
