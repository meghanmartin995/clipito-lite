import { describe, expect, test } from 'vitest';
import { coverFromPixels, hexOf } from './background.js';

/* An RGBA image of width × height whose pixel (x, y) is paint(x, y) → [r, g, b]. */
function image(width, height, paint) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data.set([...paint(x, y), 255], i);
    }
  }
  return { width, height, data };
}

const BOX = { x0: 20, y0: 20, x1: 60, y1: 34 };
const inBox = (x, y) => x >= BOX.x0 && x < BOX.x1 && y >= BOX.y0 && y < BOX.y1;

describe('coverFromPixels', () => {
  test('a tinted cell gives its colour, whatever the text inside it', () => {
    const img = image(80, 54, (x, y) => (inBox(x, y) && (x + y) % 3 === 0 ? [0, 0, 0] : [230, 236, 245]));
    const cover = coverFromPixels(img, BOX);
    expect(cover).toEqual({ color: [230, 236, 245] });
    expect(hexOf(cover.color)).toBe('#e6ecf5');
  });

  test('a few letters and a line near the text do not change the colour', () => {
    const img = image(80, 54, (x, y) => (y === 16 || (x > 62 && x < 65 && y > 22 && y < 30) ? [20, 20, 20] : [240, 240, 240]));
    expect(coverFromPixels(img, BOX)).toEqual({ color: [240, 240, 240] });
  });

  test('a noisy background falls back to a patch the size of the box', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 255;
    const img = image(80, 54, () => [rand(), rand(), rand()]);
    const cover = coverFromPixels(img, BOX);
    expect(cover.patch).toBeDefined();
    expect(cover.patch.width).toBe(40);
    expect(cover.patch.height).toBe(14);
    expect(cover.patch.data).toHaveLength(40 * 14 * 4);
  });

  test('a gradient is stretched into the box, not covered with one flat colour', () => {
    const img = image(80, 54, x => [x * 3, 100, 255 - x * 3]);
    const cover = coverFromPixels(img, BOX);
    expect(cover.patch).toBeDefined();
    const at = (x, y) => [...cover.patch.data.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 3)];
    // the left of the patch is close to the page just left of the box, the right close to the page just right of it
    expect(Math.abs(at(0, 7)[0] - BOX.x0 * 3)).toBeLessThan(24);
    expect(Math.abs(at(39, 7)[0] - BOX.x1 * 3)).toBeLessThan(24);
    expect(at(0, 7)[0]).toBeLessThan(at(39, 7)[0]);
  });

  test('a text in a shaded cell whose ring reaches the white page and the border above takes the colour under the text', () => {
    // the cell starts 1 px above the box: above it a grey border, then white page; letters inside are a minority
    const img = image(80, 54, (x, y) => {
      if (y < 18) return [255, 255, 255];
      if (y === 18) return [120, 130, 140];
      if (inBox(x, y) && x % 4 === 0) return [0, 0, 0];
      return [220, 232, 245];
    });
    const cover = coverFromPixels(img, { ...BOX, y0: 19 });
    expect(cover).toEqual({ color: [220, 232, 245] });
  });

  test('a box at the edge of the page reads what there is of the ring', () => {
    const img = image(30, 20, () => [200, 210, 220]);
    expect(coverFromPixels(img, { x0: 0, y0: 0, x1: 30, y1: 10 })).toEqual({ color: [200, 210, 220] });
  });
});
