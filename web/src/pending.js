/* The app's file work that is still going (opening, adding, reopening a file). Tests await settled() before their page is torn down,
   so no open finishes after the document is gone. */
const PENDING = new Set();

/* Keeps p until it settles and returns it unchanged. */
export function track(p) {
  if (!p || typeof p.then !== 'function') return p;
  PENDING.add(p);
  const done = () => { PENDING.delete(p); };
  p.then(done, done);
  return p;
}

/* Resolves once nothing is pending, including work that pending work started. */
export async function settled() {
  while (PENDING.size) await Promise.allSettled([...PENDING]);
}
