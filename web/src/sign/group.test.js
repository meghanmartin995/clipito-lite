import { describe, expect, test } from 'vitest';
import { boxFrom, keyOf, moveGroup, parseKey, removeMany, toggleKey, touches } from './group.js';

describe('several elements chosen together', () => {
  test('a key names the page and the index in its adds', () => {
    expect(keyOf(1, 3)).toBe('1:3');
    expect(parseKey('1:3')).toEqual({ page: 1, index: 3 });
  });

  test('the dragged box is the same whatever the direction of the drag', () => {
    expect(boxFrom(50, 40, 10, 90)).toEqual({ left: 10, top: 40, right: 50, bottom: 90 });
    expect(boxFrom(10, 90, 50, 40)).toEqual(boxFrom(50, 40, 10, 90));
  });

  test('an element the box only touches is chosen; one outside is not', () => {
    const box = { left: 0, top: 0, right: 100, bottom: 100 };
    expect(touches(box, { left: 90, top: 90, right: 140, bottom: 120 })).toBe(true);
    expect(touches(box, { left: 100, top: 50, right: 120, bottom: 60 })).toBe(true);
    expect(touches(box, { left: 101, top: 50, right: 120, bottom: 60 })).toBe(false);
    expect(touches(box, { left: 20, top: -40, right: 30, bottom: -1 })).toBe(false);
  });

  test('Shift + click adds an element, and takes it out when it was chosen', () => {
    expect(toggleKey(['0:0'], '0:2')).toEqual(['0:0', '0:2']);
    expect(toggleKey(['0:0', '0:2'], '0:0')).toEqual(['0:2']);
  });

  test('moving the group moves every element by the same amount', () => {
    expect(moveGroup([{ x: 20, y: 30 }, { x: 40, y: 50 }], 5, -10)).toEqual([{ x: 25, y: 20 }, { x: 45, y: 40 }]);
  });

  test('at the edge of the page the move stops for all, so the group keeps its shape', () => {
    const moved = moveGroup([{ x: 90, y: 10 }, { x: 60, y: 40 }], 20, -30);
    expect(moved).toEqual([{ x: 98, y: 2 }, { x: 68, y: 32 }]);
    expect(moveGroup([], 5, 5)).toEqual([]);
  });

  test('removing several takes them all out, whatever the order of the keys, and returns them', () => {
    const pages = [{ adds: [{ k: 'a' }, { k: 'b' }, { k: 'c' }] }, { adds: [{ k: 'd' }] }, {}];
    const gone = removeMany(pages, ['0:0', '1:0', '0:2', '0:2', '2:0', '0:9']);
    expect(gone.map(g => g.k).sort()).toEqual(['a', 'c', 'd']);
    expect(pages[0].adds).toEqual([{ k: 'b' }]);
    expect(pages[1].adds).toEqual([]);
  });
});
