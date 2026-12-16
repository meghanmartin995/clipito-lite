import { defineConfig, devices } from '@playwright/test';

const CI = Boolean(process.env.CI);
const PORT = Number(process.env.E2E_PORT) || 4173;
const ORIGIN = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: './tests',
  timeout: 30_000,
  expect: { timeout: 5_000 },
  // the whole suite takes about 11 minutes on the CI runner with 2 workers; 18 leaves room for retries and new tests
  globalTimeout: CI ? 18 * 60_000 : 0,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: CI ? 2 : undefined,
  reporter: [['html', { open: 'never' }], ['list']],
  use: {
    baseURL: ORIGIN,
    locale: 'es-ES',
    reducedMotion: 'reduce',
    trace: 'on-first-retry',
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    // Safari on an iPhone (WebKit with the iPhone's screen, touch and user agent): signing on a phone, the phone photo and the timed run, and the dialogs over the ask bar, and choosing several elements with a long press, and the document header during a request
    { name: 'iphone', use: { ...devices['iPhone 15'] }, testMatch: /\/(header|sign|send|fill-sign-date|photo|timed|dialogs|group|sticky-tool|loading)\.spec\.js$/ },
  ],
  webServer: {
    command: `npm --prefix ../web run build && npm --prefix ../web run preview -- --port ${PORT} --strictPort`,
    url: ORIGIN,
    reuseExistingServer: !CI,
    timeout: 120_000,
    env: { VITE_API_URL: ORIGIN, VITE_SENTRY_DSN: '' },
  },
});
