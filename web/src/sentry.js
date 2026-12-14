let sentry = null;

/* Starts Sentry only with a DSN. Without it nothing is loaded or sent. */
export async function initSentry(dsn = import.meta.env.VITE_SENTRY_DSN) {
  if (!dsn) return false;
  sentry = await import('@sentry/browser');
  sentry.init({ dsn, sendDefaultPii: false });
  return true;
}

export function captureError(error) {
  sentry?.captureException(error);
}
