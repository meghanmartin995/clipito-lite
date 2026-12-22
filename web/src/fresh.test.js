// @vitest-environment jsdom
import { describe, expect, test, vi } from 'vitest';
import { entryOf, isStale, keepFresh } from './fresh.js';

const page = src => `<!doctype html><script src="/opening.js"></script><script type="module" crossorigin src="${src}"></script>`;

describe('an app tab left open across a deploy', () => {
  test('reads the script the page links to', () => {
    expect(entryOf(page('/assets/app-NEW.js'))).toBe('/assets/app-NEW.js');
    expect(entryOf('<html></html>')).toBe(null);
  });

  test('is stale only when both scripts are known and differ', () => {
    expect(isStale('/assets/app-OLD.js', '/assets/app-NEW.js')).toBe(true);
    expect(isStale('/assets/app-NEW.js', '/assets/app-NEW.js')).toBe(false);
    expect(isStale('/assets/app-OLD.js', null)).toBe(false);
  });

  const setup = ({ hash = '', served = '/assets/app-NEW.js' } = {}) => {
    document.head.innerHTML = '<script type="module" src="/assets/app-OLD.js"></script>';
    const reload = vi.fn();
    const store = new Map();
    const win = { location: { href: 'https://lite.clipito.app/app/', hash, reload }, sessionStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } };
    keepFresh({ doc: document, win, fetchPage: async () => page(served) });
    return { reload, win };
  };
  const tick = () => new Promise(r => setTimeout(r, 0));

  test('reloads at start when a newer version is live, and only once for that version', async () => {
    const { reload } = setup();
    await tick();
    expect(reload).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('visibilitychange'));
    await tick();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  test('does not reload when the running version is the live one', async () => {
    const { reload } = setup({ served: '/assets/app-OLD.js' });
    await tick();
    expect(reload).not.toHaveBeenCalled();
  });
});
