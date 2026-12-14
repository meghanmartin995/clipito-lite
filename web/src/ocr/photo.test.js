import { afterEach, describe, expect, test, vi } from 'vitest';
import { HEIC_UNSUPPORTED, decodePhoto } from './photo.js';

const heic = () => new File([new Uint8Array([1, 2, 3])], 'iphone.heic', { type: 'image/heic' });

afterEach(() => vi.unstubAllGlobals());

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

  test('si tampoco decodifica <img>, falla con heic_unsupported y conserva la causa', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('no'); }));
    vi.stubGlobal('Image', class { decode() { return Promise.reject(new Error('no')); } });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    await expect(decodePhoto(heic())).rejects.toMatchObject({ code: HEIC_UNSUPPORTED, cause: expect.any(Error) });
    expect(URL.revokeObjectURL).toHaveBeenCalled();
  });

  test('un fallo que no es .heic se propaga tal cual', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn(async () => { throw new Error('rota'); }));
    await expect(decodePhoto(new File([new Uint8Array([1])], 'a.jpg'))).rejects.toThrow('rota');
  });
});
