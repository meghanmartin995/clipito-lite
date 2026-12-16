/* Tells a tab left open across a deploy that a new version is out. A tab keeps running the code it loaded, so after a deploy it can
   show what an older build did (#198). On coming back to the tab, at most once a minute, the app page is read again and the script
   it loads is compared with the one this tab runs; when they differ, onNew() runs once. */

const SCRIPT = /<script[^>]+type="module"[^>]+src="([^"]*\/assets\/[^"]+\.js)"/;

/* The module script a page loads from /assets/, or '' when it loads none (the dev server). */
export const buildOf = html => html.match(SCRIPT)?.[1] ?? '';

/* doc: the document of the tab; fetch: reads the app page. Returns the function that checks now (it is what focus and visibility call). */
export function watchVersion({ onNew, doc = document, win = window, fetch = (...a) => globalThis.fetch(...a), every = 60_000, now = () => Date.now() }) {
  const running = doc.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src') ?? '';
  let last = now();
  let told = false;
  const check = async () => {
    if (!running || told || doc.visibilityState === 'hidden' || now() - last < every) return;
    last = now();
    try {
      const res = await fetch(win.location.pathname.startsWith('/app') ? '/app/' : win.location.pathname, { cache: 'no-store' });
      if (!res.ok) return;
      const latest = buildOf(await res.text());
      if (latest && latest !== running && !told) { told = true; onNew(); }
    } catch { /* offline: try again on the next visit */ }
  };
  doc.addEventListener('visibilitychange', check);
  win.addEventListener('focus', check);
  return check;
}
