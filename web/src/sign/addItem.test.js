import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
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

const at = (text, y, page, x = 10) => ({ page, x, x1: x + text.length * 0.9, y, y0: y - 0.5, y1: y + 0.5, text });
const sign = (page, y) => ({ page, kind: 'label', label: 'Fdo. El cliente', x: 20, y, box: { x0: 10, x1: 20, y0: y - 3, y1: y - 1 } });

describe('add_item date in a real PDF', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 15, 12));
    host.isReal = () => true;
    host.signing = () => ({ today: '15 de diciembre de 2026' });
  });
  afterEach(() => vi.useRealTimers());

  test('the day and the month name go on the blanks of "a ___ de ___", on their page, whichever page is asked', async () => {
    found.lines = [at('En Madrid, a ____ de ______________ de 2026.', 15.5, 2)];
    for (const input of [{ type: 'date', page: 1 }, { type: 'date' }, { type: 'date', page: 3 }]) {
      host.putItem.mockClear();
      expect(await run('add_item', input)).toEqual({ ok: true });
      expect(host.putItem).toHaveBeenCalledTimes(2);
      const [[p1, day], [p2, month]] = host.putItem.mock.calls;
      expect([p1, p2]).toEqual([2, 2]);
      expect([day.text, month.text]).toEqual(['15', 'diciembre']);
      expect(day).toMatchObject({ t: 'text', align: 'center' });
      expect(day.x).toBeLessThan(month.x);
      expect(day.y).toBeLessThan(15.5);
    }
  });

  test('"Fecha: ___ / ___ / 2027" gets the day and the month number', async () => {
    found.lines = [at('Fecha: ____ / ____ / 2027', 53, 0)];
    await run('add_item', { type: 'date' });
    expect(host.putItem.mock.calls.map(c => [c[0], c[1].text])).toEqual([[0, '15'], [0, '12']]);
  });

  test('a lone "Fecha:" gets the whole date after the label', async () => {
    found.lines = [at('Lugar y fecha:', 59, 0)];
    await run('add_item', { type: 'date' });
    expect(host.putItem).toHaveBeenCalledTimes(1);
    const [page, item] = host.putItem.mock.calls[0];
    expect(page).toBe(0);
    expect(item.t).toBe('date');
    expect(item.x).toBeGreaterThan(10 + 'Lugar y fecha:'.length * 0.9);
    expect(item.y).toBe(59);
  });

  test('with several blanks the page asked for wins, then the one nearest the signature', async () => {
    found.lines = [at('Fecha:', 20, 0), at('Fecha:', 20, 1), at('Fecha:', 80, 1)];
    found.spots = [sign(1, 75)];
    await run('add_item', { type: 'date', page: 1 });
    expect(host.putItem.mock.calls[0]).toEqual([0, expect.objectContaining({ t: 'date', y: 20 })]);
    host.putItem.mockClear();
    await run('add_item', { type: 'date', page: 2 });
    expect(host.putItem.mock.calls[0]).toEqual([1, expect.objectContaining({ y: 20 })]);
    host.putItem.mockClear();
    await run('add_item', { type: 'date' });
    expect(host.putItem.mock.calls[0]).toEqual([1, expect.objectContaining({ y: 80 })]);
  });

  test('CB-07: a page without a blank sends the date to the blank of another page', async () => {
    found.lines = [at('En Madrid, a ____ de ____ de 2026.', 15, 2)];
    await run('add_item', { type: 'date', page: 1 });
    expect(host.putItem.mock.calls.every(c => c[0] === 2)).toBe(true);
  });

  test('without a date blank the date stays in the centre of the page asked for', async () => {
    found.lines = [at('Fecha: viernes 22 de enero de 2027', 20, 0), at('Nada que rellenar', 30, 0)];
    await run('add_item', { type: 'date', page: 2 });
    expect(host.putItem).toHaveBeenCalledOnce();
    expect(host.putItem).toHaveBeenCalledWith(1, { t: 'date', x: 50, y: 62 });
  });

  test('when the detection fails the date stays in the centre of the current page', async () => {
    found.fail = true;
    expect(await run('add_item', { type: 'date' })).toEqual({ ok: true });
    expect(host.putItem).toHaveBeenCalledOnce();
    expect(host.putItem).toHaveBeenCalledWith(1, { t: 'date', x: 50, y: 62 });
  });

  test('a document that is no real PDF keeps the date in the centre, even with blanks in the lines', async () => {
    host.isReal = () => false;
    found.lines = [at('En Madrid, a ____ de ____ de 2026.', 15, 2)];
    await run('add_item', { type: 'date', page: 3 });
    expect(host.putItem).toHaveBeenCalledOnce();
    expect(host.putItem).toHaveBeenCalledWith(2, { t: 'date', x: 50, y: 62 });
  });

  test('CB-08: a page out of range changes nothing, even with a blank', async () => {
    found.lines = [at('Fecha:', 20, 0)];
    for (const page of [0, 4, 1.5]) expect(await run('add_item', { type: 'date', page })).toEqual({ ok: false, reason: 'invalid_input' });
    expect(host.putItem).not.toHaveBeenCalled();
  });
});
