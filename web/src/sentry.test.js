import { beforeEach, describe, expect, test, vi } from 'vitest';

const sentryInit = vi.fn();
const captureException = vi.fn();
vi.mock('@sentry/browser', () => ({ init: sentryInit, captureException }));

let mod;
beforeEach(async () => {
  vi.resetModules();
  sentryInit.mockClear();
  captureException.mockClear();
  mod = await import('./sentry.js');
});

describe('sentry', () => {
  test('sentry is not loaded without dsn', async () => {
    expect(await mod.initSentry('')).toBe(false);
    expect(await mod.initSentry(undefined)).toBe(false);
    expect(sentryInit).not.toHaveBeenCalled();
    expect(() => mod.captureError(new Error('x'))).not.toThrow();
    expect(captureException).not.toHaveBeenCalled();
  });

  test('sentry starts with dsn and without pii', async () => {
    expect(await mod.initSentry('https://key@example.invalid/1')).toBe(true);
    expect(sentryInit).toHaveBeenCalledTimes(1);
    const opts = sentryInit.mock.calls[0][0];
    expect(opts.sendDefaultPii).toBe(false);
    expect(opts.replaysSessionSampleRate ?? 0).toBe(0);
    expect(opts.integrations ?? []).toEqual([]);
    const err = new Error('x');
    mod.captureError(err);
    expect(captureException).toHaveBeenCalledWith(err);
  });
});

describe('sentry and the address', () => {
  test('what follows the # of an address never goes to Sentry', async () => {
    await mod.initSentry('https://key@example.invalid/1');
    const opts = sentryInit.mock.calls.at(-1)[0];
    expect(opts.beforeSend({ request: { url: 'https://x.test/firmar/#secret-token' } }).request.url).toBe('https://x.test/firmar/');
    expect(opts.beforeSend({ message: 'sin dirección' })).toEqual({ message: 'sin dirección' });
    const crumb = opts.beforeBreadcrumb({ category: 'navigation', data: { from: '/a#t1', to: '/firmar/#t2', other: 1 } });
    expect(crumb.data).toEqual({ from: '/a', to: '/firmar/', other: 1 });
  });
});
