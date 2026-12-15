let sentry = null;

/* The part of an address after # can hold the token of a link to sign: it never goes to Sentry. */
const withoutHash = url => (typeof url === 'string' ? url.replace(/#.*$/, '') : url);

export function scrubEvent(event) {
  if (event?.request?.url) event.request.url = withoutHash(event.request.url);
  return event;
}

export function scrubBreadcrumb(breadcrumb) {
  const data = breadcrumb?.data;
  if (data) for (const key of ['from', 'to', 'url']) if (key in data) data[key] = withoutHash(data[key]);
  return breadcrumb;
}

/* Starts Sentry only with a DSN. Without it nothing is loaded or sent. */
export async function initSentry(dsn = import.meta.env.VITE_SENTRY_DSN) {
  if (!dsn) return false;
  sentry = await import('@sentry/browser');
  sentry.init({ dsn, sendDefaultPii: false, beforeSend: scrubEvent, beforeBreadcrumb: scrubBreadcrumb });
  return true;
}

export function captureError(error) {
  sentry?.captureException(error);
}
