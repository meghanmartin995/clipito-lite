// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { buildOf, watchVersion } from './version.js';

const page = src => `<!doctype html><head><script type="module" crossorigin src="${src}"></script></head>`;

function setup({ html, now = () => 1e9 }) {
  document.head.innerHTML = '<script type="module" crossorigin src="/assets/app-OLD.js"></script>';
  const fetch = vi.fn(async () => ({ ok: true, text: async () => html }));
  const onNew = vi.fn();
  let t = 0;
  const check = watchVersion({ onNew, fetch, now: () => now() + t, every: 1000 });
  return { check, fetch, onNew, later: ms => { t += ms; } };
}

describe('version', () => {
  it('reads the script a page loads from /assets/', () => {
    expect(buildOf(page('/assets/app-AbC_1.js'))).toBe('/assets/app-AbC_1.js');
    expect(buildOf('<script type="module" src="/src/main.js"></script>')).toBe('');
  });

  it('tells once when the app page loads another build, and not before a minute has passed', async () => {
    const { check, fetch, onNew, later } = setup({ html: page('/assets/app-NEW.js') });
    await check();
    expect(fetch).not.toHaveBeenCalled();
    later(1000);
    await check();
    expect(fetch).toHaveBeenCalledWith('/', { cache: 'no-store' });
    expect(onNew).toHaveBeenCalledTimes(1);
    later(1000);
    await check();
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it('says nothing while the build is the same, or when the page cannot be read', async () => {
    const same = setup({ html: page('/assets/app-OLD.js') });
    same.later(1000);
    await same.check();
    expect(same.onNew).not.toHaveBeenCalled();
    const broken = setup({ html: '' });
    broken.fetch.mockRejectedValueOnce(new Error('offline'));
    broken.later(1000);
    await broken.check();
    expect(broken.onNew).not.toHaveBeenCalled();
  });
});
