/* Client of the AI built into the browser (Chrome's Prompt, Summarizer, Translator and Language Detector APIs).
   Each API is used only when its availability() says "available". Any failure (missing API, exception,
   output that breaks the schema, input that does not fit) gives null, so the caller falls back to the API.
   No DOM, no network. */
export const REQUEST_KINDS = ['question', 'summary', 'translate', 'off_topic', 'action'];
export const CLASSIFY_TIMEOUT_MS = 30000;
export const SUMMARY_TIMEOUT_MS = 20000;
const LANGUAGES = ['en', 'es'];
const MIN_DETECTION_CONFIDENCE = 0.5;
const DETECTION_SAMPLE_CHARS = 2000;

const SYSTEM_PROMPT = [
  'You help a person who has a document open. You get the text of the document inside <document> and their request inside <request>.',
  'Reply with JSON: {"kind": ..., "answer": ..., "language": ...}.',
  'kind is one of:',
  '- question: they ask something about the document. Put the answer in "answer": at most 600 characters, in the language of the request, using only the document.',
  '- summary: they ask for a summary of the document. Put a short summary in "answer".',
  '- translate: they ask to translate the document. Put the ISO 639-1 code of the target language in "language".',
  '- off_topic: the request has nothing to do with the document.',
  '- action: they ask to change the document or do something with it: delete, rotate or move pages, fill, sign, add text, find, download, send.',
  'Leave "answer" and "language" empty when they do not apply.',
].join('\n');

const SCHEMA = {
  type: 'object',
  properties: {
    kind: { type: 'string', enum: REQUEST_KINDS },
    answer: { type: 'string' },
    language: { type: 'string' },
  },
  required: ['kind', 'answer', 'language'],
  additionalProperties: false,
};

async function isAvailable(api, options) {
  try {
    return typeof api?.availability === 'function' && (await api.availability(options)) === 'available';
  } catch {
    return false;
  }
}

export function parseClassification(raw) {
  try {
    const parsed = JSON.parse(raw);
    const valid = REQUEST_KINDS.includes(parsed?.kind) && typeof parsed.answer === 'string' && typeof parsed.language === 'string';
    return valid ? { kind: parsed.kind, answer: parsed.answer.trim(), language: parsed.language.trim().toLowerCase() } : null;
  } catch {
    return null;
  }
}

export function createOnDeviceClient(scope = globalThis, { onDownloadProgress = () => {} } = {}) {
  const monitor = target => target.addEventListener('downloadprogress', event => onDownloadProgress(event.loaded));
  const promptOptions = {
    expectedInputs: [{ type: 'text', languages: LANGUAGES }],
    expectedOutputs: [{ type: 'text', languages: LANGUAGES }],
  };
  let translator = null; // the last one created: a document goes through it page after page

  /* Which built-in APIs can be used right now. The Translator pair is checked in translate(), because it depends on the languages. */
  async function features() {
    const [prompt, summarizer, detector] = await Promise.all([
      isAvailable(scope.LanguageModel, promptOptions),
      isAvailable(scope.Summarizer),
      isAvailable(scope.LanguageDetector),
    ]);
    const translatorApi = typeof scope.Translator?.create === 'function' && typeof scope.Translator?.availability === 'function';
    return { prompt, summarizer, translator: translatorApi, detector };
  }

  /* Says what the request is and, for a question, answers it: { kind, answer, language }, or null. */
  async function classify({ request, documentText }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CLASSIFY_TIMEOUT_MS);
    let session = null;
    try {
      session = await scope.LanguageModel.create({
        ...promptOptions,
        initialPrompts: [{ role: 'system', content: SYSTEM_PROMPT }],
        monitor,
        signal: controller.signal,
      });
      const raw = await session.prompt(
        `<document>\n${documentText}\n</document>\n<request>\n${request}\n</request>`,
        { responseConstraint: SCHEMA, signal: controller.signal },
      );
      return parseClassification(raw);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      try { session?.destroy?.(); } catch { /* nothing to free */ }
    }
  }

  /* The summary of the browser, or null. A summary that has not come within SUMMARY_TIMEOUT_MS gives null too (the caller then asks
     the API): the box never waits on it for ever. */
  async function summarize(text, lang) {
    const controller = new AbortController();
    let timer = null;
    const late = new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve(null); }, SUMMARY_TIMEOUT_MS); });
    const run = async () => {
      let summarizer = null;
      try {
        summarizer = await scope.Summarizer.create({
          type: 'tldr',
          format: 'plain-text',
          length: 'medium',
          outputLanguage: lang === 'en' ? 'en' : 'es',
          monitor,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return null;
        const summary = await summarizer.summarize(text, { signal: controller.signal });
        return typeof summary === 'string' && summary.trim() ? summary.trim() : null;
      } catch {
        return null;
      } finally {
        try { summarizer?.destroy?.(); } catch { /* nothing to free */ }
      }
    };
    try {
      return await Promise.race([run(), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /* The language code of the text, or null when the detector is not sure. */
  async function detectLanguage(text) {
    let detector = null;
    try {
      detector = await scope.LanguageDetector.create({ monitor });
      const [best] = await detector.detect(String(text).slice(0, DETECTION_SAMPLE_CHARS));
      return best && best.confidence >= MIN_DETECTION_CONFIDENCE && best.detectedLanguage !== 'und' ? best.detectedLanguage : null;
    } catch {
      return null;
    } finally {
      try { detector?.destroy?.(); } catch { /* nothing to free */ }
    }
  }

  /* The text in the other language, or null when the pair is not available or the browser fails. */
  async function translate(text, { from, to }) {
    const pair = { sourceLanguage: from, targetLanguage: to };
    try {
      if (!(await isAvailable(scope.Translator, pair))) return null;
      if (translator?.key !== `${from}>${to}`) {
        translator?.instance?.destroy?.();
        translator = null;
        translator = { key: `${from}>${to}`, instance: await scope.Translator.create({ ...pair, monitor }) };
      }
      const translated = await translator.instance.translate(text);
      return typeof translated === 'string' ? translated : null;
    } catch {
      translator = null;
      return null;
    }
  }

  return { features, classify, summarize, detectLanguage, translate };
}
