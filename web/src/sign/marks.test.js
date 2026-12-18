import { describe, expect, test } from 'vitest';
import { boxFromDrag, inkFromPoints, inkPath, markHTML, markDrawable, hasRedaction, isMark, INK_WIDTH, INK_COLOR, INK_COLORS, markStyle } from './marks.js';
import { copyOf } from './items.js';

describe('boxFromDrag', () => {
  test('the box between the two corners of a drag, its centre and size in % of the page, whichever way it was dragged', () => {
    expect(boxFromDrag({ x: 60, y: 30 }, { x: 20, y: 10 }, 'white')).toEqual({ t: 'white', x: 40, y: 20, w: 40, h: 20 });
  });
  test('stays on the page', () => {
    expect(boxFromDrag({ x: -10, y: 90 }, { x: 30, y: 120 }, 'redact')).toEqual({ t: 'redact', x: 15, y: 95, w: 30, h: 10 });
  });
  test('a click is no box', () => {
    expect(boxFromDrag({ x: 20, y: 20 }, { x: 20.1, y: 20.1 }, 'white')).toBeNull();
  });
  test('a flat drag of Tachar or Tapar along a line covers the line, as tall as a marker', () => {
    for (const kind of ['redact', 'white']) {
      const b = boxFromDrag({ x: 20, y: 20 }, { x: 40, y: 20 }, kind, 792 / 612);
      expect(b.w).toBe(20);
      expect(b.h * 792 / 100).toBeCloseTo(12, 0);
    }
  });
  test('a flat highlighter stroke is as tall as a marker (12 pt on a 612 pt page)', () => {
    const b = boxFromDrag({ x: 10, y: 50 }, { x: 50, y: 50 }, 'hl', 792 / 612);
    expect(b.w).toBe(40);
    expect(b.h * 792 / 100).toBeCloseTo(12, 0);
    expect(b.y).toBe(50);
  });
});

describe('inkFromPoints', () => {
  test('the box around the line, padded by the pen, and the points inside it from 0 to 1', () => {
    const m = inkFromPoints([{ x: 10, y: 10 }, { x: 20, y: 30 }, { x: 30, y: 10 }], 1);
    const pad = INK_WIDTH * 100;
    expect(m.t).toBe('ink');
    expect(m.w).toBeCloseTo(20 + 2 * pad, 2);
    expect(m.h).toBeCloseTo(20 + 2 * pad, 2);
    expect(m.x).toBe(20);
    expect(m.y).toBe(20);
    expect(m.pts).toHaveLength(3);
    for (const [u, v] of m.pts) { expect(u).toBeGreaterThanOrEqual(0); expect(u).toBeLessThanOrEqual(1); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1); }
  });
  test('a click draws nothing', () => {
    expect(inkFromPoints([{ x: 10, y: 10 }])).toBeNull();
    expect(inkFromPoints([{ x: 10, y: 10 }, { x: 10.05, y: 10.05 }])).toBeNull();
  });
});

describe('what the page and the download show', () => {
  test('the pen line is a smoothed SVG path, the boxes have no inside', () => {
    expect(inkPath([[0, 0], [1, 1]])).toBe('M0 0L100 100');
    expect(inkPath([[0, 0], [0.5, 1], [1, 0]])).toBe('M0 0Q0 0 25 50Q50 100 100 0');
    expect(markHTML({ t: 'ink', pts: [[0, 0], [1, 1]] })).toContain('<path d="M0 0L100 100"/>');
    expect(markHTML({ t: 'redact' })).toBe('');
  });
  test('the download draws ink as a line, Resaltar translucent and multiplied, Tapar white and Tachar black, which redacts', () => {
    const at = { x: 50, y: 40, w: 20, h: 10 };
    expect(markDrawable({ t: 'ink', ...at, pts: [[0, 0], [1, 1]] })).toMatchObject({ kind: 'ink', x: 0.5, y: 0.4, w: 0.2, h: 0.1, width: INK_WIDTH });
    expect(markDrawable({ t: 'hl', ...at })).toMatchObject({ kind: 'box', color: '#ffe000', multiply: true });
    expect(markDrawable({ t: 'hl', ...at }).opacity).toBeLessThan(1);
    expect(markDrawable({ t: 'white', ...at })).toMatchObject({ kind: 'box', color: '#ffffff' });
    expect(markDrawable({ t: 'redact', ...at })).toMatchObject({ kind: 'box', color: '#000000', redact: true });
    expect(hasRedaction([markDrawable({ t: 'white', ...at })])).toBe(false);
    expect(hasRedaction([markDrawable({ t: 'redact', ...at })])).toBe(true);
  });
  test('the size handle scales the mark from its centre, the pen too', () => {
    expect(markDrawable({ t: 'ink', x: 50, y: 50, w: 10, h: 10, s: 2, pts: [[0, 0], [1, 1]] })).toMatchObject({ w: 0.2, h: 0.2, width: 2 * INK_WIDTH });
  });
  test('a copy keeps the line and the size', () => {
    const c = copyOf({ t: 'ink', x: 50, y: 50, w: 10, h: 5, pts: [[0, 0], [1, 1]], k: 1 }, { samePage: false });
    expect(c).toEqual({ t: 'ink', x: 50, y: 50, w: 10, h: 5, pts: [[0, 0], [1, 1]] });
  });
  test('Dibujar has five pen colours, navy first; each line keeps its own on the page and in the download', () => {
    expect(INK_COLORS).toHaveLength(5);
    expect(INK_COLORS[0]).toBe('#1d2138');
    const line = { t: 'ink', x: 50, y: 40, w: 20, h: 10, pts: [[0, 0], [1, 1]] };
    expect(markDrawable({ ...line, c: '#d33a2c' }).color).toBe('#d33a2c');
    expect(markStyle({ ...line, c: '#d33a2c' })).toContain('--inkc:#d33a2c');
    expect(copyOf({ ...line, c: '#d33a2c', k: 1 }, { samePage: false }).c).toBe('#d33a2c');
  });
  test('a line drawn before the colours, or with an unknown colour, stays navy', () => {
    const line = { t: 'ink', x: 50, y: 40, w: 20, h: 10, pts: [[0, 0], [1, 1]] };
    expect(markDrawable(line).color).toBe(INK_COLOR);
    expect(markDrawable({ ...line, c: 'red;x:1' }).color).toBe(INK_COLOR);
    expect(markStyle(line)).toContain(`--inkc:${INK_COLOR}`);
    expect(markStyle({ ...line, c: 'red;x:1' })).not.toContain('red');
  });
  test('only the four tools are marks', () => {
    expect(['ink', 'hl', 'white', 'redact'].every(isMark)).toBe(true);
    expect(isMark('text')).toBe(false);
  });
});
