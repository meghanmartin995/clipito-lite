import { beforeEach, describe, expect, test, vi } from 'vitest';
import { run, registered } from '../actions.js';
import { setupSigning } from './index.js';

const found = vi.hoisted(() => ({ spots: [], lines: [], fail: false }));
vi.mock('../pdf/index.js', () => ({ findSignSpots: async () => { if (found.fail) throw new Error('no pdf'); return found; } }));
vi.mock('../sentry.js', () => ({ captureError: vi.fn() }));

let host;
let doc = 0;
beforeEach(() => {
  found.spots = [];
  found.lines = [];
  found.fail = false;
  doc++;
  host = {
    state: () => ({ pages: [{ id: `d${doc}a`, adds: [] }, { id: `d${doc}b`, adds: [] }, { id: `d${doc}c`, adds: [] }] }),
    details: () => ({}),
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

describe('add_item date in a real PDF', () => {
  beforeEach(() => {
    host.isReal = () => true;
    host.fillDate = vi.fn(async () => true);
  });

  test('the date goes in the date blanks through the fill, with the page asked for, and nothing is placed', async () => {
    for (const input of [{ type: 'date', page: 1 }, { type: 'date' }, { type: 'date', page: 3 }]) {
      host.fillDate.mockClear();
      expect(await run('add_item', input)).toEqual({ ok: true });
      expect(host.fillDate).toHaveBeenCalledWith(input.page);
    }
    expect(host.putItem).not.toHaveBeenCalled();
  });

  test('without a date blank the date stays in the centre of the page asked for', async () => {
    host.fillDate = vi.fn(async () => false);
    await run('add_item', { type: 'date', page: 2 });
    expect(host.putItem).toHaveBeenCalledOnce();
    expect(host.putItem).toHaveBeenCalledWith(1, { t: 'date', x: 50, y: 62 });
  });

  test('when the fill fails the date stays in the centre of the current page', async () => {
    host.fillDate = vi.fn(async () => { throw new Error('no text'); });
    expect(await run('add_item', { type: 'date' })).toEqual({ ok: true });
    expect(host.putItem).toHaveBeenCalledOnce();
    expect(host.putItem).toHaveBeenCalledWith(1, { t: 'date', x: 50, y: 62 });
  });

  test('CB-05: a document that is no real PDF keeps the date in the centre and does not ask the fill', async () => {
    host.isReal = () => false;
    await run('add_item', { type: 'date', page: 3 });
    expect(host.fillDate).not.toHaveBeenCalled();
    expect(host.putItem).toHaveBeenCalledWith(2, { t: 'date', x: 50, y: 62 });
  });

  test('CB-08: a page out of range changes nothing', async () => {
    for (const page of [0, 4, 1.5]) expect(await run('add_item', { type: 'date', page })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(host.fillDate).not.toHaveBeenCalled();
    expect(host.putItem).not.toHaveBeenCalled();
  });
});
