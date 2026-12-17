import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createConvertClient } from './convert-client.js';
import { PdfError, FILE_TOO_LARGE, UNSUPPORTED_TYPE, LIMIT_REACHED, CONVERSION_FAILED, CONVERTER_UNAVAILABLE } from './errors.js';

const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 1, 2, 3]);
const docx = () => new File(['contenido'], 'carta.docx', { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const pdf = () => new Response(PDF, { status: 200, headers: { 'content-type': 'application/pdf' } });

const clientWith = (fetch, extra = {}) => createConvertClient({ baseUrl: 'http://api.test', fetch, clientId: () => 'id-1', ...extra });
const failure = async promise => {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  throw new Error('It did not fail');
};

describe('convert client', () => {
  test('posts the file as multipart with the client id and returns the PDF bytes', async () => {
    const fetch = vi.fn(async () => pdf());
    const bytes = await clientWith(fetch).convert(docx());
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect([...bytes]).toEqual([...PDF]);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://api.test/api/convert');
    expect(init.method).toBe('POST');
    expect(init.headers['X-Client-Id']).toBe('id-1');
    expect(init.body).toBeInstanceOf(FormData);
    const sent = init.body.get('file');
    expect(sent.name).toBe('carta.docx');
    expect(await sent.text()).toBe('contenido');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  test('an upload the server got empty is sent once more with the same bytes', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json(422, { error: 'empty_file' })).mockResolvedValueOnce(pdf());
    const bytes = await clientWith(fetch).convert(docx());
    expect([...bytes]).toEqual([...PDF]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await fetch.mock.calls[1][1].body.get('file').text()).toBe('contenido');
  });

  test.each([
    ['file_too_large', FILE_TOO_LARGE],
    ['unsupported_type', UNSUPPORTED_TYPE],
    ['limit_reached', LIMIT_REACHED],
    ['conversion_failed', CONVERSION_FAILED],
    ['converter_unavailable', CONVERTER_UNAVAILABLE],
  ])('422 or 429 with the code %s throws PdfError %s', async (code, expected) => {
    const status = code === 'limit_reached' ? 429 : code === 'converter_unavailable' ? 502 : 422;
    const e = await failure(clientWith(async () => json(status, { detail: 'x', error: code })).convert(docx()));
    expect(e).toBeInstanceOf(PdfError);
    expect(e.code).toBe(expected);
  });

  test('empty_file from the API is a conversion that cannot be done', async () => {
    const e = await failure(clientWith(async () => json(422, { detail: 'x', error: 'empty_file' })).convert(docx()));
    expect(e.code).toBe(CONVERSION_FAILED);
  });

  test('an unknown code in the body is conversion_failed', async () => {
    const e = await failure(clientWith(async () => json(422, { detail: 'x', error: 'inventado' })).convert(docx()));
    expect(e.code).toBe(CONVERSION_FAILED);
  });

  test('without a code, 429 is limit_reached', async () => {
    const e = await failure(clientWith(async () => new Response('', { status: 429 })).convert(docx()));
    expect(e.code).toBe(LIMIT_REACHED);
  });

  test.each([500, 502, 503, 504])('without a JSON body, %i is converter_unavailable (a sleeping API)', async status => {
    const e = await failure(clientWith(async () => new Response('<html>Bad gateway</html>', { status })).convert(docx()));
    expect(e.code).toBe(CONVERTER_UNAVAILABLE);
  });

  test.each([400, 404, 413])('without a code, %i is conversion_failed', async status => {
    const e = await failure(clientWith(async () => json(status, { detail: 'x' })).convert(docx()));
    expect(e.code).toBe(CONVERSION_FAILED);
  });

  test('a network failure is converter_unavailable and keeps its cause', async () => {
    const cause = new TypeError('Failed to fetch');
    const e = await failure(clientWith(async () => { throw cause; }).convert(docx()));
    expect(e.code).toBe(CONVERTER_UNAVAILABLE);
    expect(e.cause).toBe(cause);
  });

  describe('time', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    const hanging = (_url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));

    test('after 120 seconds it gives up with converter_unavailable', async () => {
      const outcome = failure(clientWith(vi.fn(hanging)).convert(docx()));
      await vi.advanceTimersByTimeAsync(119_999);
      let settled = false;
      outcome.then(() => { settled = true; });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await outcome).code).toBe(CONVERTER_UNAVAILABLE);
    });

    test('onSlow runs once after 8 seconds, not before', async () => {
      const onSlow = vi.fn();
      let answer;
      const fetch = vi.fn(() => new Promise(resolve => { answer = () => resolve(pdf()); }));
      const result = clientWith(fetch).convert(docx(), { onSlow });
      await vi.advanceTimersByTimeAsync(7_999);
      expect(onSlow).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(onSlow).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(onSlow).toHaveBeenCalledTimes(1);
      answer();
      expect([...(await result)]).toEqual([...PDF]);
    });

    test('the signal of Cancelar stops the call', async () => {
      let seen;
      const fetch = vi.fn((url, init) => new Promise((resolve, reject) => { seen = init.signal; init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))); }));
      const stop = new AbortController();
      const outcome = failure(clientWith(fetch).convert(docx(), { signal: stop.signal }));
      await vi.advanceTimersByTimeAsync(10);
      expect(seen.aborted).toBe(false);
      stop.abort();
      expect((await outcome).code).toBe(CONVERTER_UNAVAILABLE);
      expect(seen.aborted).toBe(true);
    });

    test('onSlow does not run when the answer comes in time', async () => {
      const onSlow = vi.fn();
      await clientWith(async () => pdf()).convert(docx(), { onSlow });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(onSlow).not.toHaveBeenCalled();
    });

    test('onSlow does not run after a failure', async () => {
      const onSlow = vi.fn();
      await failure(clientWith(async () => json(502, { error: 'converter_unavailable' })).convert(docx(), { onSlow }));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(onSlow).not.toHaveBeenCalled();
    });

    test('slowMs and timeoutMs can be changed', async () => {
      const onSlow = vi.fn();
      const outcome = failure(clientWith(vi.fn(hanging), { timeoutMs: 5_000 }).convert(docx(), { onSlow, slowMs: 1_000 }));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(onSlow).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(4_000);
      expect((await outcome).code).toBe(CONVERTER_UNAVAILABLE);
    });
  });
});
