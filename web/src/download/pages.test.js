import { describe, expect, test } from 'vitest';
import { parseRange, splitGroups } from './pages.js';

describe('parseRange', () => {
  test('pages and ranges, in the order written, 0-based and without repeats', () => {
    expect(parseRange('1-3, 5', 6)).toEqual([0, 1, 2, 4]);
    expect(parseRange(' 5 , 2-3 ,2', 6)).toEqual([4, 1, 2]);
    expect(parseRange('4', 4)).toEqual([3]);
    expect(parseRange('1–2; 4', 4)).toEqual([0, 1, 3]);
  });

  test('anything that is not a page of the document is refused', () => {
    for (const bad of ['', '  ', '0', '7', '3-1', '1-9', 'a', '1-', '-2', '1,,x', '2.5']) expect(parseRange(bad, 6), bad).toBeNull();
  });
});

describe('splitGroups', () => {
  test('no split, or a single page, is no parts', () => {
    expect(splitGroups('', '', 5)).toBeNull();
    expect(splitGroups('each', '', 1)).toBeNull();
  });

  test('one PDF per page, numbered with the same width', () => {
    expect(splitGroups('each', '', 10).map(g => g.label)).toEqual(['01', '02', '03', '04', '05', '06', '07', '08', '09', '10']);
    expect(splitGroups('each', '', 3).map(g => g.pages)).toEqual([[0], [1], [2]]);
  });

  test('every few pages, the last part with what is left', () => {
    expect(splitGroups('every', '2', 5)).toEqual([{ label: '1-2', pages: [0, 1] }, { label: '3-4', pages: [2, 3] }, { label: '5', pages: [4] }]);
    expect(splitGroups('every', 'x', 5)).toBe(false);
    expect(splitGroups('every', '0', 5)).toBe(false);
  });

  test('custom ranges', () => {
    expect(splitGroups('ranges', '1-3, 4-6', 6)).toEqual([{ label: '1-3', pages: [0, 1, 2] }, { label: '4-6', pages: [3, 4, 5] }]);
    expect(splitGroups('ranges', '1-3, 9', 6)).toBe(false);
    expect(splitGroups('ranges', '', 6)).toBe(false);
  });
});
