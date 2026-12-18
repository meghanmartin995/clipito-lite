/* The details the app saved in this test's localStorage, read the way the app reads them (decrypted with the browser's key):
   null when none are saved. Waits for the app's write to land. */
import { vi } from 'vitest';
import { DETAILS_KEY, createDetailsStore } from '../fill/index.js';

export async function savedDetails(check = () => true) {
  let found = null;
  await vi.waitFor(async () => {
    if (localStorage.getItem(DETAILS_KEY) === null) { found = null; } else {
      const store = createDetailsStore();
      await store.ready;
      found = store.find();
    }
    if (!check(found)) throw new Error('not saved yet');
  }, { timeout: 2000 });
  return found;
}
