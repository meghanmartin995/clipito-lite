/* An app tab kept open across a deploy (Safari restores tabs, and a tab left open for days) runs the code it loaded then.
   The page names its script by a hash of its content, so the script /app/ links to now differs from the running one
   after any deploy. Then the app reloads: at once when it starts, and when she comes back to the tab with no document
   open (an open document is never taken away from her). Once per new version, so a cache that keeps serving the
   old page cannot loop. */

const ENTRY = /<script[^>]*type="module"[^>]*src="([^"]+)"/;

/* The module script a page of HTML links to, as a path, or null. */
export function entryOf(html) {
  const m = ENTRY.exec(html ?? '');
  return m ? new URL(m[1], 'https://x').pathname : null;
}

/* True when the page served now links to another script than the one running. */
export function isStale(running, served) {
  return Boolean(running && served && running !== served);
}

export function keepFresh({ doc = document, win = window, fetchPage = () => fetch('/app/', { cache: 'no-store' }).then(r => (r.ok ? r.text() : '')) } = {}) {
  const tag = doc.querySelector('script[type="module"][src]');
  const running = tag ? new URL(tag.src, win.location.href).pathname : null;
  // in development the script is /src/main.js and nothing is built: nothing to compare
  if (!running || running.startsWith('/src/')) return;
  const KEY = 'clipito.reloadedFor';
  const check = async ({ now }) => {
    let served = null;
    try { served = entryOf(await fetchPage()); } catch { return; }
    if (!isStale(running, served)) return;
    try { if (win.sessionStorage.getItem(KEY) === served) return; } catch { /* private mode: reload anyway, once per check */ }
    if (!now && win.location.hash === '#doc') return;
    try { win.sessionStorage.setItem(KEY, served); } catch { /* nothing */ }
    win.location.reload();
  };
  check({ now: true });
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible') check({ now: false }); });
}
