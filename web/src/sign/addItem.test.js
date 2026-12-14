import { beforeEach, describe, expect, test, vi } from 'vitest';
import { run, registered } from '../actions.js';
import { setupSigning } from './index.js';

let host;
beforeEach(() => {
  host = {
    state: () => ({ pages: [{ adds: [] }, { adds: [] }, { adds: [] }] }),
    currentPage: () => 1, putItem: vi.fn(), addKind: vi.fn(), initialsEverywhere: vi.fn(), showPage: vi.fn(),
    openSignature: vi.fn(), toast: vi.fn(),
  };
  setupSigning(host);
});

describe('add_item', () => {
  test('is registered by sign/', () => expect(registered()).toContain('add_item'));

  test('text goes on the page asked for, with its text', async () => {
    expect(await run('add_item', { type: 'text', page: 3, text: 'Hola' })).toEqual({ ok: true });
    expect(host.putItem).toHaveBeenCalledWith(2, { t: 'text', text: 'Hola', x: 50, y: 62 });
  });

  test('date is an element on the current page', async () => {
    await run('add_item', { type: 'date' });
    expect(host.putItem).toHaveBeenCalledWith(1, { t: 'date', x: 50, y: 62 });
  });

  test('signature, initials, stamp and check ask for a click where they go', async () => {
    for (const [type, kind] of [['signature', 'sig'], ['initials', 'ini'], ['stamp', 'stamp'], ['check', 'check']]) {
      await run('add_item', { type });
      expect(host.addKind).toHaveBeenLastCalledWith(kind);
    }
    expect(host.putItem).not.toHaveBeenCalled();
  });

  test('initials on all pages', async () => {
    expect(await run('add_item', { type: 'initials', all_pages: true })).toEqual({ ok: true });
    expect(host.initialsEverywhere).toHaveBeenCalled();
  });

  test('a page that does not exist, or all_pages on another type, changes nothing', async () => {
    for (const input of [{ type: 'text', page: 4 }, { type: 'date', page: 0 }, { type: 'text', all_pages: true }, { type: 'nope' }]) {
      expect(await run('add_item', input)).toEqual({ ok: false, reason: 'invalid_input' });
    }
    expect(host.putItem).not.toHaveBeenCalled();
    expect(host.addKind).not.toHaveBeenCalled();
    expect(host.initialsEverywhere).not.toHaveBeenCalled();
  });
});
