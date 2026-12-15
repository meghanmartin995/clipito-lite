import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test, vi } from 'vitest';

let files;
const fresh = async () => { vi.resetModules(); files = await import('./index.js'); };
const bytes = n => new Uint8Array([37, 80, 68, 70, n]);

beforeEach(async () => {
  await fresh();
  await files.forgetFiles();
});

describe('saved files', () => {
  test('rename and pages survive a new session', async () => {
    const src = await files.saveSource('a.pdf', bytes(1));
    await files.saveFile({ id: 'f1', name: 'a', pages: [{ id: `${src}:0`, src, n: 0, rot: 0 }], sources: [src] });
    await files.renameFile('f1', 'Contrato');
    const rotated = [{ id: `${src}:0`, src, n: 0, rot: 90 }];
    await files.saveFile({ id: 'f1', name: 'Contrato', pages: rotated, sources: [src] });
    await fresh(); // new module state, same database
    const [one] = await files.listFiles();
    expect(one.name).toBe('Contrato');
    expect(one.pages[0].rot).toBe(90);
    expect(Array.from((await files.findSource(src)).bytes)).toEqual(Array.from(bytes(1)));
  });

  test('lists the most recent first', async () => {
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1000); await files.saveFile({ id: 'old', name: 'old', pages: [], sources: [] });
    now.mockReturnValue(2000); await files.saveFile({ id: 'new', name: 'new', pages: [], sources: [] });
    now.mockRestore();
    expect((await files.listFiles()).map(f => f.id)).toEqual(['new', 'old']);
  });

  test('remove and restore', async () => {
    const src = await files.saveSource('a.pdf', bytes(2));
    await files.saveFile({ id: 'f1', name: 'a', pages: [], sources: [src] });
    const removed = await files.removeFile('f1');
    expect(await files.findFile('f1')).toBeUndefined();
    expect(await files.findSource(src)).toBeUndefined();
    await files.restoreFile(removed);
    expect((await files.findFile('f1')).name).toBe('a');
    expect(Array.from((await files.findSource(src)).bytes)).toEqual(Array.from(bytes(2)));
  });

  test('removing a file keeps an original another file still uses', async () => {
    const src = await files.saveSource('a.pdf', bytes(3));
    await files.saveFile({ id: 'f1', name: 'a', pages: [], sources: [src] });
    await files.saveFile({ id: 'f2', name: 'b', pages: [], sources: [src] });
    const removed = await files.removeFile('f1');
    expect(removed.sources).toEqual([]);
    expect(await files.findSource(src)).toBeDefined();
  });

  test('removing an unknown file returns null', async () => {
    expect(await files.removeFile('nope')).toBeNull();
  });

  test('forgetFiles clears files and originals', async () => {
    const src = await files.saveSource('a.pdf', bytes(4));
    await files.saveFile({ id: 'f1', name: 'a', pages: [], sources: [src] });
    await files.forgetFiles();
    expect(await files.listFiles()).toEqual([]);
    expect(await files.findSource(src)).toBeUndefined();
  });

  test('keepStorage asks the browser once', async () => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal('navigator', { ...navigator, storage: { persist } });
    await fresh();
    await files.keepStorage();
    await files.keepStorage();
    expect(persist).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  test('storage failure throws storage_failed', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await fresh();
    await expect(files.saveSource('a.pdf', bytes(5))).rejects.toMatchObject({ code: 'storage_failed' });
    vi.unstubAllGlobals();
  });

  test('removeUnusedSources deletes the originals no file uses and keeps the others', async () => {
    const used = await files.saveSource('a.pdf', bytes(1));
    const left = await files.saveSource('b.pdf', bytes(2));
    const read = await files.saveSource('c.pdf', bytes(3));
    await files.saveFile({ id: 'f1', name: 'a', pages: [], sources: [used] });
    expect(await files.removeUnusedSources([used, left, read, left])).toBe(2);
    expect(await files.findSource(used)).toBeDefined();
    expect(await files.findSource(left)).toBeUndefined();
    expect(await files.findSource(read)).toBeUndefined();
    expect(await files.removeUnusedSources([])).toBe(0);
  });
});
