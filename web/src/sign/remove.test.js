import { describe, expect, test } from 'vitest';
import { addedItems, itemsForAsk, readRemoveInput, pickItems, nothingToRemove, itemId } from './remove.js';

const pages = [
  { adds: [{ t: 'sig', k: 100, x: 1, y: 1 }, { t: 'text', text: 'secreto', k: 300 }] },
  { adds: [{ t: 'date', k: 200 }, { t: 'ini' }, { t: 'cert', k: 50 }, { t: 'weird' }] },
];

describe('what the person added', () => {
  test('lists each element with its type, page, id and key; only a date carries text', () => {
    const list = addedItems(pages, { today: '16/12/2026' });
    expect(list).toEqual([
      { type: 'signature', page: 1, id: (100).toString(36), key: '0:0' },
      { type: 'text', page: 1, id: (300).toString(36), key: '0:1' },
      { type: 'date', page: 2, id: (200).toString(36), key: '1:0', text: '16/12/2026' },
      { type: 'initials', page: 2, id: '1-1', key: '1:1' },
      { type: 'cert', page: 2, id: (50).toString(36), key: '1:2' },
    ]);
    expect(JSON.stringify(itemsForAsk(list))).not.toContain('secreto');
    expect(itemsForAsk(list).some(item => 'key' in item)).toBe(false);
  });

  test('adds the extra elements and copes with pages without adds', () => {
    const own = { type: 'signature', page: 3, id: 'mine', key: 'mine' };
    expect(addedItems([{}, null], { extra: [own] })).toEqual([own]);
    expect(itemId({}, 2, 4)).toBe('2-4');
  });
});

describe('remove_items', () => {
  const list = addedItems(pages, { today: 'hoy' });

  test('reads only a valid input', () => {
    expect(readRemoveInput({ which: 'all' })).toEqual({ which: 'all', type: undefined, page: undefined, ids: undefined });
    expect(readRemoveInput({ which: 'some' })).toBeNull();
    expect(readRemoveInput({ which: 'all', type: 'photo' })).toBeNull();
    expect(readRemoveInput({ which: 'all', page: 0 })).toBeNull();
    expect(readRemoveInput({ which: 'ids' })).toBeNull();
    expect(readRemoveInput(undefined)).toBeNull();
  });

  test('picks by type, page, the last one added or ids', () => {
    expect(pickItems(list, { type: 'signature', which: 'all' }).map(i => i.key)).toEqual(['0:0']);
    expect(pickItems(list, { page: 2, which: 'all' }).map(i => i.key)).toEqual(['1:0', '1:1', '1:2']);
    expect(pickItems(list, { which: 'all' })).toHaveLength(5);
    expect(pickItems(list, { which: 'last' }).map(i => i.key)).toEqual(['0:1']);
    expect(pickItems(list, { page: 2, which: 'last' }).map(i => i.key)).toEqual(['1:0']);
    expect(pickItems(list, { which: 'ids', ids: [(200).toString(36), 'nope'] }).map(i => i.key)).toEqual(['1:0']);
    expect(pickItems(list, { type: 'stamp', which: 'all' })).toEqual([]);
  });

  test('says what is not there', () => {
    expect(nothingToRemove({ type: 'signature' })).toBe('No hay ninguna firma añadida.');
    expect(nothingToRemove({ type: 'initials', page: 2 })).toBe('No hay iniciales añadidas en la página 2.');
    expect(nothingToRemove({ type: 'stamp' })).toBe('No hay ningún sello añadido.');
    expect(nothingToRemove({})).toBe('No hay nada añadido.');
  });
});
