/* The model the person chose in the ask box, in localStorage: 'sonnet' (the default) or 'haiku'. */
export const MODEL_KEY = 'clipito.ask-model';
export const DEFAULT_MODEL = 'sonnet';
const CHOICES = ['sonnet', 'haiku'];

function defaultStorage() {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function createModelStore({ storage = defaultStorage() } = {}) {
  let memory = DEFAULT_MODEL;

  function find() {
    try {
      const stored = storage.getItem(MODEL_KEY);
      if (CHOICES.includes(stored)) return stored;
    } catch {
      // Unavailable storage: the choice of this session.
    }
    return memory;
  }

  function save(model) {
    if (!CHOICES.includes(model)) return;
    memory = model;
    try {
      storage.setItem(MODEL_KEY, model);
    } catch {
      // The session copy is enough.
    }
  }

  return { find, save };
}
