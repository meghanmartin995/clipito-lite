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

  test('tells its listeners which originals it deletes, and null on forget', async () => {
    const heard = vi.fn();
    const stop = files.onSourcesRemoved(heard);
    const own = await files.saveSource('a.pdf', bytes(5));
    const shared = await files.saveSource('b.pdf', bytes(6));
    await files.saveFile({ id: 'f1', name: 'a', pages: [], sources: [own, shared] });
    await files.saveFile({ id: 'f2', name: 'b', pages: [], sources: [shared] });
    await files.removeFile('f1');
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith([own]);
    await files.removeFile('f2');
    expect(heard).toHaveBeenLastCalledWith([shared]);
    await files.removeFile('nope');
    await files.forgetFiles();
    expect(heard).toHaveBeenLastCalledWith(null);
    expect(heard).toHaveBeenCalledTimes(3);
    stop();
    await files.forgetFiles();
    expect(heard).toHaveBeenCalledTimes(3);
  });

  test('a listener that throws does not stop a removal', async () => {
    files.onSourcesRemoved(() => { throw new Error('listener'); });
    const src = await files.saveSource('a.pdf', bytes(7));
    await files.saveFile({ id: 'f1', name: 'a', pages: [], sources: [src] });
    expect((await files.removeFile('f1')).record.id).toBe('f1');
    await expect(files.forgetFiles()).resolves.not.toThrow();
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

describe('recordOf y docOf', () => {
  const adds = [{ t: 'text', x: 10, y: 20, k: 1, text: 'hola' }, { t: 'sig', x: 5, y: 6, k: 2 }];
  const doc = () => ({
    pages: [{ id: 'a:0', rot: 90, src: 'a', n: 0, adds }, { id: 'demo', rot: 0 }],
    fills: { d_name: 'Ana' }, pdfEdits: {}, filledOnce: true, filledAt: 5, stage: 'done', mine: 'sig', signedAt: 99,
  });

  test('recordOf y docOf conservan el estado de las preguntas guiadas y el lado del relleno: una recarga no las empieza otra vez', () => {
    expect(files.docOf(files.recordOf({ ...doc(), guide: 'stopped', fieldSide: 'titular' }))).toMatchObject({ guide: 'stopped', fieldSide: 'titular' });
    expect(files.docOf(files.recordOf({ ...doc(), guided: true })).guide).toBe('asking');
    const fresh = files.docOf(files.recordOf(doc()));
    expect(fresh.guide).toBeUndefined();
    expect(fresh.fieldSide).toBeUndefined();
  });

  test('recordOf y docOf conservan el lado elegido y si el documento ya tuvo tu firma', () => {
    const rec = files.recordOf({ ...doc(), side: 'arrendatario', signedOnce: true });
    expect(files.docOf(rec)).toMatchObject({ side: 'arrendatario', signedOnce: true });
    const none = files.docOf(files.recordOf(doc()));
    expect(none.side).toBeUndefined();
    expect(none.signedOnce).toBeUndefined();
  });

  test('recordOf y docOf conservan adds, stage, mine y signedAt', () => {
    const rec = files.recordOf(doc());
    expect(rec.pages).toHaveLength(1);
    expect(rec.sources).toEqual(['a']);
    expect(rec.pages[0].adds).toEqual(adds);
    expect(rec.pages[0].adds).not.toBe(adds); // copied by value
    expect(rec).toMatchObject({ stage: 'done', mine: 'sig', signedAt: 99, filledOnce: true, filledAt: 5, fills: { d_name: 'Ana' } });
    expect(files.docOf(rec)).toMatchObject({ stage: 'done', mine: 'sig', signedAt: 99, filledOnce: true });
    expect(files.docOf(rec).pages[0].adds).toEqual(adds);
  });

  test('docOf de un registro antiguo da la etapa de filledOnce y ningún elemento', () => {
    const old = { pages: [{ id: 'a:0', rot: 0, src: 'a', n: 0 }], fills: {}, pdfEdits: {}, filledOnce: false };
    const d = files.docOf(old);
    expect(d.stage).toBe('fill');
    expect(d.mine).toBe('ghost');
    expect('signedAt' in d).toBe(false);
    expect(d.pages[0].adds ?? []).toEqual([]);
    expect(files.docOf({ ...old, filledOnce: true }).stage).toBe('sign');
  });

  test('un guardado empezado antes de forgetFiles no vuelve a crear el archivo', async () => {
    const src = await files.saveSource('a.pdf', bytes(7));
    const pending = files.saveFile({ id: 'f9', name: 'x', pages: [], sources: [src] });
    await files.forgetFiles();
    await pending;
    expect(await files.listFiles()).toEqual([]);
  });

  test('un restoreFile en curso cuando se llama a forgetFiles no devuelve el archivo', async () => {
    const src = await files.saveSource('a.pdf', bytes(8));
    await files.saveFile({ id: 'f8', name: 'x', pages: [], sources: [src] });
    const removed = await files.removeFile('f8');
    const restoring = files.restoreFile(removed);
    await files.forgetFiles();
    await restoring;
    expect(await files.listFiles()).toEqual([]);
  });
});

describe('PDF firmado guardado', () => {
  const copy = n => ({ key: `k${n}`, bytes: bytes(n) });

  test('se recupera tras una sesión nueva y guardar otro lo sustituye', async () => {
    await files.saveFile({ id: 's1', name: 'a', pages: [], sources: [] });
    await files.saveSignedCopy('s1', copy(1));
    await files.saveSignedCopy('s1', copy(2));
    await fresh();
    const found = await files.findSignedCopy('s1');
    expect(found.key).toBe('k2');
    expect(Array.from(found.bytes)).toEqual(Array.from(bytes(2)));
  });

  test('sin copia guardada devuelve null y no guarda la de un archivo que no existe', async () => {
    await files.saveFile({ id: 's2', name: 'a', pages: [], sources: [] });
    expect(await files.findSignedCopy('s2')).toBeNull();
    await files.saveSignedCopy('nadie', copy(3));
    expect(await files.findSignedCopy('nadie')).toBeNull();
  });

  test('quitar el archivo borra la copia y restaurarlo la devuelve', async () => {
    await files.saveFile({ id: 's3', name: 'a', pages: [], sources: [] });
    await files.saveSignedCopy('s3', copy(4));
    const removed = await files.removeFile('s3');
    expect(await files.findSignedCopy('s3')).toBeNull();
    await files.restoreFile(removed);
    expect((await files.findSignedCopy('s3')).key).toBe('k4');
  });

  test('forgetFiles borra las copias firmadas', async () => {
    await files.saveFile({ id: 's4', name: 'a', pages: [], sources: [] });
    await files.saveSignedCopy('s4', copy(5));
    await files.forgetFiles();
    expect(await files.findSignedCopy('s4')).toBeNull();
  });

  test('una base de la versión 1 se abre con sus archivos y sin PDF firmado', async () => {
    const name = 'clipito';
    const { IDBFactory } = await import('fake-indexeddb');
    globalThis.indexedDB = new IDBFactory(); // a clean factory: no open connection holds the old database
    await new Promise((res, rej) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => {
        r.result.createObjectStore('files', { keyPath: 'id' });
        r.result.createObjectStore('sources', { keyPath: 'id' });
        r.transaction.objectStore('files').put({ id: 'v1', name: 'viejo', pages: [], sources: [], updatedAt: 1 });
      };
      r.onsuccess = () => { r.result.close(); res(); };
      r.onerror = () => rej(r.error);
    });
    await fresh();
    expect((await files.listFiles()).map(f => f.id)).toEqual(['v1']);
    expect(await files.findSignedCopy('v1')).toBeNull();
  });
});

describe('conversation of the box (#211)', () => {
  const talk = { dropped: 0, turns: [{ request: 'cuánto es la renta', steps: [], answer: { text: '420 €', evidence: [] }, at: 1 }] };

  test('survives a new session and goes and comes back with its file', async () => {
    await files.saveFile({ id: 'c1', name: 'a', pages: [], sources: [] });
    await files.saveConversation('c1', talk);
    await fresh();
    expect(await files.findConversation('c1')).toEqual(talk);
    const removed = await files.removeFile('c1');
    expect(await files.findConversation('c1')).toBeNull();
    await files.restoreFile(removed);
    expect(await files.findConversation('c1')).toEqual(talk);
  });

  test('can come before the first save of its file, goes with a removal, and Olvidar deletes it', async () => {
    await files.saveConversation('early', talk);
    expect(await files.findConversation('early')).toEqual(talk);
    expect(await files.removeFile('early')).toBeNull();
    expect(await files.findConversation('early')).toBeNull();
    await files.saveFile({ id: 'c2', name: 'a', pages: [], sources: [] });
    await files.saveConversation('c2', talk);
    await files.forgetFiles();
    expect(await files.findConversation('c2')).toBeNull();
  });
});

describe('a stuck IndexedDB', () => {
  test('never hangs saving an original: it fails within seconds so the document opens in memory', async () => {
    vi.resetModules();
    const real = globalThis.indexedDB;
    globalThis.indexedDB = { open: () => ({}) }; // the open never answers
    vi.useFakeTimers();
    try {
      const files = await import('./index.js');
      const saving = files.saveSource('a.pdf', new Uint8Array([1])).then(() => 'saved', e => e.code);
      await vi.advanceTimersByTimeAsync(2100);
      expect(await saving).toBe('storage_failed');
      // the next call fails at once, without another wait
      const again = files.saveSource('b.pdf', new Uint8Array([1])).then(() => 'saved', e => e.code);
      await vi.advanceTimersByTimeAsync(0);
      expect(await again).toBe('storage_failed');
    } finally {
      vi.useRealTimers();
      globalThis.indexedDB = real;
      vi.resetModules();
    }
  });
});
