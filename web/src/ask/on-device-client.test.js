import { describe, expect, test, vi } from 'vitest';
import { SUMMARY_TIMEOUT_MS, createOnDeviceClient, parseClassification } from './on-device-client.js';

const available = { availability: vi.fn(async () => 'available') };
const json = value => JSON.stringify(value);
const QUESTION = { kind: 'question', answer: ' Son 850 EUR ', language: '' };

function promptApi(reply, { destroy = vi.fn() } = {}) {
  const session = { prompt: vi.fn(async () => (reply instanceof Error ? Promise.reject(reply) : reply)), destroy };
  return { availability: vi.fn(async () => 'available'), create: vi.fn(async () => session), session };
}

describe('parseClassification', () => {
  test('accepts the schema and trims', () => {
    expect(parseClassification(json({ kind: 'translate', answer: '', language: ' EN ' }))).toEqual({ kind: 'translate', answer: '', language: 'en' });
  });

  test.each([
    ['not JSON', 'hola'],
    ['an unknown kind', json({ kind: 'delete', answer: '', language: '' })],
    ['no answer', json({ kind: 'question', language: '' })],
    ['a language that is not text', json({ kind: 'question', answer: '', language: 3 })],
    ['null', 'null'],
  ])('%s gives null', (_name, raw) => {
    expect(parseClassification(raw)).toBeNull();
  });
});

describe('features', () => {
  test('each API counts only when its availability is available', async () => {
    const scope = {
      LanguageModel: { availability: vi.fn(async () => 'downloadable') },
      Summarizer: available,
      LanguageDetector: { availability: vi.fn(async () => 'unavailable') },
      Translator: { availability: vi.fn(), create: vi.fn() },
    };
    expect(await createOnDeviceClient(scope).features()).toEqual({ prompt: false, summarizer: true, translator: true, detector: false });
  });

  test('a browser without the APIs has none, and a throwing availability is not available', async () => {
    expect(await createOnDeviceClient({}).features()).toEqual({ prompt: false, summarizer: false, translator: false, detector: false });
    const scope = { LanguageModel: { availability: vi.fn(async () => { throw new Error('boom'); }) } };
    expect((await createOnDeviceClient(scope).features()).prompt).toBe(false);
  });
});

describe('classify', () => {
  test('prompts with the document and the request, a response schema, and frees the session', async () => {
    const LanguageModel = promptApi(json(QUESTION));
    const out = await createOnDeviceClient({ LanguageModel }).classify({ request: '¿cuánto?', documentText: 'Renta 850' });
    expect(out).toEqual({ kind: 'question', answer: 'Son 850 EUR', language: '' });
    const [text, options] = LanguageModel.session.prompt.mock.calls[0];
    expect(text).toContain('<document>\nRenta 850\n</document>');
    expect(text).toContain('<request>\n¿cuánto?\n</request>');
    expect(options.responseConstraint.properties.kind.enum).toContain('off_topic');
    expect(LanguageModel.session.destroy).toHaveBeenCalled();
  });

  test('an exception gives null and frees the session', async () => {
    const LanguageModel = promptApi(new Error('quota'));
    expect(await createOnDeviceClient({ LanguageModel }).classify({ request: 'x', documentText: 'y' })).toBeNull();
    expect(LanguageModel.session.destroy).toHaveBeenCalled();
  });

  test('a session that cannot be created gives null', async () => {
    const LanguageModel = { availability: available.availability, create: vi.fn(async () => { throw new Error('no fit'); }) };
    expect(await createOnDeviceClient({ LanguageModel }).classify({ request: 'x', documentText: 'y' })).toBeNull();
  });

  test.each([
    ['output that breaks the schema', json({ kind: 'maybe', answer: '', language: '' })],
    ['output that is not JSON', 'Son 850 EUR'],
  ])('%s gives null', async (_name, raw) => {
    expect(await createOnDeviceClient({ LanguageModel: promptApi(raw) }).classify({ request: 'x', documentText: 'y' })).toBeNull();
  });
});

describe('summarize', () => {
  test('returns the trimmed summary and frees the summarizer', async () => {
    const instance = { summarize: vi.fn(async () => '  Resumen  '), destroy: vi.fn() };
    const Summarizer = { create: vi.fn(async () => instance) };
    expect(await createOnDeviceClient({ Summarizer }).summarize('texto', 'en')).toBe('Resumen');
    expect(Summarizer.create.mock.calls[0][0]).toMatchObject({ outputLanguage: 'en' });
    expect(instance.destroy).toHaveBeenCalled();
  });

  test('a failure or an empty summary gives null', async () => {
    const failing = { create: vi.fn(async () => ({ summarize: vi.fn(async () => { throw new Error('x'); }) })) };
    expect(await createOnDeviceClient({ Summarizer: failing }).summarize('t', 'es')).toBeNull();
    const empty = { create: vi.fn(async () => ({ summarize: vi.fn(async () => '  ') })) };
    expect(await createOnDeviceClient({ Summarizer: empty }).summarize('t', 'es')).toBeNull();
  });

  test('a summary that never comes gives null after the time limit, and the summary is stopped', async () => {
    vi.useFakeTimers();
    try {
      let signal = null;
      const instance = { summarize: vi.fn((_text, options) => { signal = options.signal; return new Promise(() => {}); }), destroy: vi.fn() };
      const Summarizer = { create: vi.fn(async () => instance) };
      const result = createOnDeviceClient({ Summarizer }).summarize('un contrato largo', 'es');
      await vi.advanceTimersByTimeAsync(SUMMARY_TIMEOUT_MS);
      await expect(result).resolves.toBeNull();
      expect(signal.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('detectLanguage', () => {
  const detector = results => ({ create: vi.fn(async () => ({ detect: vi.fn(async () => results), destroy: vi.fn() })) });

  test('gives the code when the detector is sure', async () => {
    expect(await createOnDeviceClient({ LanguageDetector: detector([{ detectedLanguage: 'es', confidence: 0.9 }]) }).detectLanguage('hola')).toBe('es');
  });

  test('gives null when it is not sure, says und, or fails', async () => {
    expect(await createOnDeviceClient({ LanguageDetector: detector([{ detectedLanguage: 'es', confidence: 0.2 }]) }).detectLanguage('x')).toBeNull();
    expect(await createOnDeviceClient({ LanguageDetector: detector([{ detectedLanguage: 'und', confidence: 0.9 }]) }).detectLanguage('x')).toBeNull();
    expect(await createOnDeviceClient({ LanguageDetector: { create: vi.fn(async () => { throw new Error('x'); }) } }).detectLanguage('x')).toBeNull();
  });
});

describe('translate', () => {
  const translatorApi = (translate = vi.fn(async text => `EN ${text}`), availability = 'available') => ({
    availability: vi.fn(async () => availability),
    create: vi.fn(async () => ({ translate, destroy: vi.fn() })),
  });

  test('translates and reuses the translator for the same pair', async () => {
    const Translator = translatorApi();
    const client = createOnDeviceClient({ Translator });
    expect(await client.translate('hola', { from: 'es', to: 'en' })).toBe('EN hola');
    expect(await client.translate('adiós', { from: 'es', to: 'en' })).toBe('EN adiós');
    expect(Translator.create).toHaveBeenCalledTimes(1);
    expect(Translator.create.mock.calls[0][0]).toMatchObject({ sourceLanguage: 'es', targetLanguage: 'en' });
  });

  test('a pair that is not available gives null without creating a translator', async () => {
    const Translator = translatorApi(undefined, 'unavailable');
    expect(await createOnDeviceClient({ Translator }).translate('hola', { from: 'es', to: 'xx' })).toBeNull();
    expect(Translator.create).not.toHaveBeenCalled();
  });

  test('a failure gives null and the next call builds a new translator', async () => {
    const translate = vi.fn().mockRejectedValueOnce(new Error('x')).mockResolvedValue('ok');
    const Translator = translatorApi(translate);
    const client = createOnDeviceClient({ Translator });
    expect(await client.translate('a', { from: 'es', to: 'en' })).toBeNull();
    expect(await client.translate('a', { from: 'es', to: 'en' })).toBe('ok');
    expect(Translator.create).toHaveBeenCalledTimes(2);
  });
});
