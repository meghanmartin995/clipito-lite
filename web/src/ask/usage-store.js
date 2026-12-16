/* Daily request count of this browser and whether the API answered 429 today, in localStorage; in memory if that is unavailable. */
export const USAGE_KEY = 'clipito.ask-usage';

function defaultStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function createUsageStore({ storage = defaultStorage() } = {}) {
  let memory = { day: null, used: 0 };

  function load() {
    try {
      const parsed = JSON.parse(storage.getItem(USAGE_KEY));
      if (typeof parsed?.day === 'string' && Number.isInteger(parsed.used) && parsed.used >= 0) {
        return parsed.limited === true ? { day: parsed.day, used: parsed.used, limited: true } : { day: parsed.day, used: parsed.used };
      }
    } catch {
      // Unavailable or unreadable storage: use the session copy.
    }
    return { ...memory };
  }

  function save({ day, used, limited }) {
    memory = limited === true ? { day, used, limited } : { day, used };
    try {
      storage.setItem(USAGE_KEY, JSON.stringify(memory));
    } catch {
      // The session copy is enough.
    }
  }

  return { load, save };
}
