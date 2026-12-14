import tools from '../../shared/tools.json';

/* Registry of the actions the app can run. The names are the ones in shared/tools.json. */
export const TOOL_NAMES = tools.tools.map(t => t.name);
export const NOT_AVAILABLE_MESSAGE = 'Aún no sé hacer eso';

const registry = new Map();

export function register(name, fn) {
  if (!TOOL_NAMES.includes(name)) throw new Error(`Unknown action: ${String(name)}`);
  if (typeof fn !== 'function') throw new TypeError(`The action ${name} needs a function`);
  registry.set(name, fn);
}

export async function run(name, input) {
  const fn = typeof name === 'string' ? registry.get(name) : undefined;
  if (!fn) return { ok: false, reason: 'not_available', message: NOT_AVAILABLE_MESSAGE };
  return fn(input);
}

export function registered() {
  return [...registry.keys()];
}
