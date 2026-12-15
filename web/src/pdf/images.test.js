import { describe, expect, test, vi } from 'vitest';
import '../test-support/test-env.js';
import { makePdf } from '../test-support/fixtures.js';

vi.mock('./pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the drawing is replaced, pdf.js still opens the bytes
vi.mock('./reader.js', async importActual => ({
  ...(await importActual()),
  drawPage: vi.fn(async () => ({ width: 1224, height: 1584, toBlob: done => done(new Blob(['png'], { type: 'image/png' })) })),
}));

describe('images', () => {
  test('bytesPng draws the first page of the built PDF at 1224 px and frees its pdf.js document', async () => {
    const { bytesPng } = await import('./images.js');
    const { drawPage } = await import('./reader.js');
    const blob = await bytesPng(await makePdf({ pages: 2 }));
    expect(await blob.text()).toBe('png');
    const [[pdf, n, width, rot, options]] = drawPage.mock.calls;
    expect([n, width, rot, options]).toEqual([0, 1224, 0, { dpr: 1 }]);
    await vi.waitFor(() => expect(pdf.loadingTask.destroyed).toBe(true));
  });
});
