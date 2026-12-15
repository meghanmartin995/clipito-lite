/* Whether the API has answered since the page opened, and the GET /healthz that wakes it.
   The free API sleeps and takes about 50 s to wake, so a page wakes it in the background as soon as it loads,
   and the waiting states say «Despertando…» after WAKING_AFTER_MS while it is not known to be awake. */
export const WAKING_AFTER_MS = 4000;

let awake = false;
let waking = null;

export const isApiAwake = () => awake;

/* Any answer from the API, even an error, means it is awake. */
export function markApiAwake() {
  awake = true;
}

/* GET /healthz at most once per page. Resolves true when it answered 200 (and marks the API awake), false otherwise; never throws. */
export function wakeApi({ baseUrl, fetch } = {}) {
  if (!waking) {
    waking = (async () => {
      try {
        const response = await fetch(`${String(baseUrl).replace(/\/+$/, '')}/healthz`);
        if (response?.status !== 200) return false;
        markApiAwake();
        return true;
      } catch {
        return false;
      }
    })();
  }
  return waking;
}

/* Tests: forgets the answer and the call, as a new page would. */
export function resetApiWake() {
  awake = false;
  waking = null;
}
