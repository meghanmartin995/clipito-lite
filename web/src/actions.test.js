import { beforeEach, describe, expect, test, vi } from 'vitest';

let actions;
beforeEach(async () => {
  vi.resetModules();
  actions = await import('./actions.js');
});

describe('actions registry', () => {
  test('run resolves with the registered result', async () => {
    const fn = vi.fn(() => ({ ok: true, value: 1 }));
    actions.register('fill', fn);
    const input = { a: 1 };
    await expect(actions.run('fill', input)).resolves.toEqual({ ok: true, value: 1 });
    expect(fn).toHaveBeenCalledWith(input);
  });

  test('run returns not available for unregistered tools', async () => {
    const res = await actions.run('translate', { language: 'fr' });
    expect(res).toEqual({ ok: false, reason: 'not_available', message: 'Aún no sé hacer eso' });
  });

  test('register rejects names outside tools.json', () => {
    expect(() => actions.register('borrar_todo', () => 1)).toThrow();
    expect(actions.registered()).not.toContain('borrar_todo');
  });

  test('register replaces a previous function', async () => {
    const a = vi.fn(() => 'A');
    const b = vi.fn(() => 'B');
    actions.register('sign', a);
    actions.register('sign', b);
    await expect(actions.run('sign', {})).resolves.toBe('B');
    expect(a).not.toHaveBeenCalled();
  });

  test('run without a valid name does not throw (CB-01)', async () => {
    for (const bad of [undefined, null, 42, {}, ['fill']]) {
      const res = await actions.run(bad);
      expect(res.ok).toBe(false);
      expect(res.reason).toBe('not_available');
    }
  });

  test('run rejects with the action error', async () => {
    const err = new Error('boom');
    actions.register('fill', () => { throw err; });
    await expect(actions.run('fill', {})).rejects.toBe(err);
    actions.register('sign', () => Promise.reject(err));
    await expect(actions.run('sign', {})).rejects.toBe(err);
  });

  test('register rejects a non-function (CB-03)', () => {
    for (const bad of [undefined, null, 'x', 1, {}]) {
      expect(() => actions.register('fill', bad)).toThrow();
    }
    expect(actions.registered()).not.toContain('fill');
  });

  test('TOOL_NAMES comes from shared/tools.json', () => {
    expect(actions.TOOL_NAMES).toEqual(expect.arrayContaining(['fill', 'sign', 'download', 'translate']));
  });
});
