import { afterEach, describe, expect, test, vi } from 'vitest';
import { HEIC_UNSUPPORTED, decodePhoto } from './photo.js';

const heic = () => new File([new Uint8Array([1, 2, 3])], 'iphone.heic', { type: 'image/heic' });

afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock('heic-to/csp'); });

describe('decodePhoto', () => {
  test('usa createImageBitmap', async () => {
    const bitmap = { width: 2, height: 2 };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => bitmap));
    expect(await decodePhoto(heic())).toBe(bitmap);
  });

  test('una .heic que createImageBitmap rechaza se prueba con <img>', async () => {
    const img = { width: 3, height: 3 };
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('no'); }));
    vi.stubGlobal('Image', class { decode() { return Promise.resolve(); } constructor() { Object.assign(this, img); } });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const out = await decodePhoto(heic());
    expect(out.width).toBe(3);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
  });

  const noBitmap = () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('no'); }));
    vi.stubGlobal('Image', class { decode() { return Promise.reject(new Error('no')); } });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  };
  const fresh = async factory => {
    vi.resetModules();
    vi.doMock('heic-to/csp', factory);
    return import('./photo.js');
  };

  test('si la librería no se carga, falla con heic_unsupported y conserva la causa', async () => {
    noBitmap();
    const photo = await fresh(() => { throw new Error('sin conexión'); });
    await expect(photo.decodePhoto(heic())).rejects.toMatchObject({ code: HEIC_UNSUPPORTED, cause: expect.any(Error) });
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  test('sin WebAssembly falla con heic_unsupported', async () => {
    noBitmap();
    vi.stubGlobal('WebAssembly', undefined);
    const heicTo = vi.fn();
    const photo = await fresh(() => ({ heicTo }));
    await expect(photo.decodePhoto(heic())).rejects.toMatchObject({ code: HEIC_UNSUPPORTED, cause: expect.any(Error) });
    expect(heicTo).not.toHaveBeenCalled();
  });

  test('una .heic que el navegador no lee se decodifica con la librería', async () => {
    noBitmap();
    const bitmap = { width: 5, height: 4 };
    const heicTo = vi.fn(async () => bitmap);
    const photo = await fresh(() => ({ heicTo }));
    const file = heic();
    expect(await photo.decodePhoto(file)).toBe(bitmap);
    expect(heicTo).toHaveBeenCalledWith({ blob: file, type: 'bitmap' });
  });

  test('si la librería no decodifica, el error sale sin heic_unsupported', async () => {
    noBitmap();
    const photo = await fresh(() => ({ heicTo: async () => { throw new Error('ERR_LIBHEIF format not supported'); } }));
    const error = await photo.decodePhoto(heic()).catch(e => e);
    expect(error.message).toContain('ERR_LIBHEIF');
    expect(error.code).not.toBe(HEIC_UNSUPPORTED);
  });

  test('la librería no se importa si el navegador decodifica la foto', async () => {
    const factory = vi.fn(() => ({ heicTo: vi.fn() }));
    const photo = await fresh(factory);
    vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 1, height: 1 })));
    await photo.decodePhoto(heic());
    await photo.decodePhoto(new File([new Uint8Array([1])], 'a.jpg', { type: 'image/jpeg' }));
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('no'); }));
    vi.stubGlobal('Image', class { decode() { return Promise.resolve(); } });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    await photo.decodePhoto(heic());
    expect(factory).not.toHaveBeenCalled();
  });

  test('un fallo que no es .heic se propaga tal cual', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('rota'); }));
    await expect(decodePhoto(new File([new Uint8Array([1])], 'a.jpg'))).rejects.toThrow('rota');
  });
});
