import { NOT_AVAILABLE_MESSAGE } from '../actions.js';

export const DAILY_LIMIT = 50;
export const WAKE_DELAYS_MS = [2000, 4000, 8000, 16000];
export const WAKE_WINDOW_MS = 60000;
export const ATTEMPT_TIMEOUT_MS = 40000;
export const WAKING_AFTER_MS = 4000;
export const DETAIL_KEYS = ['name', 'dni', 'address', 'email', 'phone', 'iban'];

const hasValue = (details, key) => typeof details?.[key] === 'string' && details[key] !== '';

const COMPACT_KEYS = ['dni', 'phone', 'iban'];
const ACCENTS = /[\u0300-\u036f]/g;
const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/* The text without accents and in lower case, and where each of its characters starts in the original text. */
function fold(text) {
  let folded = '';
  const at = [];
  let i = 0;
  for (const ch of text) {
    const f = ch.normalize('NFD').replace(ACCENTS, '').toLowerCase();
    for (let k = 0; k < f.length; k++) at.push(i);
    folded += f;
    i += ch.length;
  }
  at.push(text.length);
  return { folded, at };
}

/* Finds a saved value in folded text with any spacing or line break between its words; DNI, phone and IBAN also
   with or without spaces, dots or dashes between characters. Like the exact match before it, it also finds a value
   glued to the next word, as text taken from a PDF often is («Ana Pérez RuizFdo.»). */
function valuePattern(key, value) {
  const { folded } = fold(value.trim());
  const body = COMPACT_KEYS.includes(key)
    ? [...folded.replace(/[\s.-]+/g, '')].map(escapeRegExp).join('[\\s.-]*')
    : folded.split(/\s+/).filter(Boolean).map(escapeRegExp).join('\\s+');
  return body ? new RegExp(body, 'gu') : null;
}

const MARKERS = /(\{\{\w+\}\})/;

/* Masks one value outside the markers already in the text, so a short value never breaks a {{key}}. */
function maskValue(text, key, value) {
  const pattern = valuePattern(key, value);
  if (!pattern) return text;
  return text.split(MARKERS).map((part, i) => {
    if (i % 2) return part;
    const { folded, at } = fold(part);
    let out = '';
    let last = 0;
    for (const match of folded.matchAll(pattern)) {
      out += `${part.slice(last, at[match.index])}{{${key}}}`;
      last = at[match.index + match[0].length];
    }
    return out + part.slice(last);
  }).join('');
}

/* Replaces each saved detail found in the text with its {{key}} marker, longest value first. Case, accents and
   line breaks do not hide a detail: «LAURA MARTIN\nRUIZ» is the saved «Laura Martín Ruiz». */
export function maskDetails(text, details) {
  return DETAIL_KEYS.filter(key => hasValue(details, key))
    .sort((a, b) => details[b].length - details[a].length)
    .reduce((masked, key) => maskValue(masked, key, details[key]), String(text));
}

/* Replaces {{key}} markers with the saved detail in a text, list or object, without changing the input. */
export function unmaskDetails(value, details) {
  if (typeof value === 'string') {
    return value.replace(/\{\{(\w+)\}\}/g, (marker, key) =>
      DETAIL_KEYS.includes(key) && hasValue(details, key) ? details[key] : marker);
  }
  if (Array.isArray(value)) return value.map(item => unmaskDetails(item, details));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unmaskDetails(item, details)]));
  }
  return value;
}

export const MAX_PAGE_TEXT = 12000;

/* Joins the pdf.js text items of a page into lines, top to bottom and left to right. Items: { str, x, y, size }. */
export function pageLines(items) {
  const live = items.filter(it => typeof it.str === 'string' && it.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of live) {
    const line = lines.find(l => Math.abs(l.y - it.y) <= 0.5 * (it.size || 10));
    if (line) line.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  return lines.map(l => l.items.sort((a, b) => a.x - b.x).map(it => it.str).join(' ').replace(/\s+/g, ' ').trim()).join('\n');
}

/* The heading of a page in the text of the box, the same as compose_document of the API (api/ask/domain.py): «[Página N]»,
   and «[Página N (actual)]» for the current page. */
export const pageHeading = (n, current = false) => `[Página ${n}${current ? ' (actual)' : ''}]`;

/* Text of the whole document for the box: each page after its heading (pageHeading), the current one marked.
   Past max, the current page goes whole (cut to max if it alone does not fit) and the others come in by closeness to it. */
export function documentText(pages, current, max = MAX_PAGE_TEXT) {
  const block = p => `${pageHeading(p.n, p.n === current)}\n${p.text}`;
  const join = list => list.map(block).join('\n\n');
  const all = join(pages);
  if (all.length <= max) return all;
  const cur = pages.find(p => p.n === current);
  const kept = cur ? [cur] : [];
  let size = cur ? block(cur).length : 0;
  if (size >= max) return block(cur).slice(0, max);
  for (const p of [...pages].filter(q => q !== cur).sort((a, b) => Math.abs(a.n - current) - Math.abs(b.n - current))) {
    const add = block(p).length + (kept.length ? 2 : 0);
    if (size + add > max) continue;
    kept.push(p);
    size += add;
  }
  return join(kept.sort((a, b) => a.n - b.n));
}

/* Most characters of page text the box sends as pages: room for the API to choose pages beyond the nearest ones (it sends the model at most
   MAX_PAGE_TEXT), with the request body far below the API's limit of 256 KB. */
export const MAX_ASK_PAGES_CHARS = 48000;
// The API takes a note (what is not a page: the state of the send) of up to 2,000 characters.
export const MAX_NOTE = 2000;
// The API takes at most 500 pages in one request.
export const MAX_ASK_PAGES = 500;

/* The pages the box sends to the API as [{ n, text }], in page order: every page if they fit in max characters and maxPages pages; past
   that, the current page whole (cut to max if it alone does not fit) and the others by closeness to it. */
export function askPages(pages, current, max = MAX_ASK_PAGES_CHARS, maxPages = MAX_ASK_PAGES) {
  const size = list => list.reduce((sum, p) => sum + p.text.length, 0);
  if (size(pages) <= max && pages.length <= maxPages) return pages.map(p => ({ n: p.n, text: p.text }));
  const cur = pages.find(p => p.n === current);
  const kept = cur ? [{ n: cur.n, text: cur.text.slice(0, max) }] : [];
  let used = size(kept);
  for (const p of [...pages].filter(q => q !== cur).sort((a, b) => Math.abs(a.n - current) - Math.abs(b.n - current) || a.n - b.n)) {
    if (kept.length >= maxPages) break;
    if (used + p.text.length > max) continue;
    kept.push({ n: p.n, text: p.text });
    used += p.text.length;
  }
  return kept.sort((a, b) => a.n - b.n);
}

/* The text the box reads: the pages and, after them, the state of this document's send (status, '' when it was not sent).
   The status always fits in max; the pages get what is left. pageText(max) gives the text of the pages in at most max characters. */
export async function withSendStatus(pageText, status = '', max = MAX_PAGE_TEXT) {
  const block = String(status ?? '').trim().slice(0, max);
  if (!block) return pageText(max);
  const pages = await pageText(Math.max(0, max - block.length - 2));
  return pages ? `${pages}\n\n${block}` : block;
}

export const MAX_ANSWER_LENGTH = 600;
/* The same text as BLOCKED_MESSAGE of the API (api/ask/domain.py), which a test of the API compares with this one. */
export const OFF_TOPIC_MESSAGE = 'Solo puedo ayudarte con este documento';
export const DEVICE_MODEL = 'chrome-on-device';

const baseLanguage = code => String(code || '').toLowerCase().split('-')[0];
/* A page heading on its own line: «[Página 2]», «[Page 2 (current)]» or «[Seite 2]», in any language, as a translation
   keeps or translates pageHeading; and, only in a text without those, a bare «Página 2» or «Page 2» line. */
const PAGE_HEADING = /^[ \t]*\[[ \t]*\p{L}+[ \t]+(\d+)(?:[ \t]*\([^)\n]*\))?[ \t]*\][ \t]*$/gmu;
const BARE_HEADING = /^[ \t]*(?:p[aá]gina|page)[ \t]+(\d+)(?:[ \t]*\([^)\n]*\))?[ \t]*$/gimu;
/* A {{…}} marker that nothing gave back a value to: the reading copy shows it as the API shows a hidden value. */
const LEFT_MARKER = /\{\{[^{}\n]*\}\}/g;
export const HIDDEN_VALUE = '•••';

/* Cuts a text to the limit of an answer, at a word when it can. */
export function clipAnswer(text, max = MAX_ANSWER_LENGTH) {
  const value = String(text).trim();
  if (value.length <= max) return value;
  const cut = value.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/* Splits the text of the box or of a translation into [{ n, text }] by its page headings (PAGE_HEADING), in page order and
   one entry per page, with no heading left in the text and each {{…}} marker left shown as HIDDEN_VALUE. Text before the
   first heading goes with the first page; a text without headings is one page. */
export function splitPages(text) {
  const source = String(text ?? '').replace(LEFT_MARKER, HIDDEN_VALUE);
  let marks = [...source.matchAll(PAGE_HEADING)];
  if (!marks.length) marks = [...source.matchAll(BARE_HEADING)];
  if (!marks.length) return source.trim() ? [{ n: 1, text: source.trim() }] : [];
  const pages = new Map();
  marks.forEach((mark, i) => {
    const n = Number(mark[1]);
    const body = source.slice(mark.index + mark[0].length, marks[i + 1]?.index ?? source.length).trim();
    const lead = i === 0 ? source.slice(0, mark.index).trim() : '';
    const part = [lead, body].filter(Boolean).join('\n');
    pages.set(n, [pages.get(n), part].filter(Boolean).join('\n\n'));
  });
  return [...pages].sort((a, b) => a[0] - b[0]).map(([n, body]) => ({ n, text: body }));
}

/* Whether the API answered 429 today: only then does the box say that only questions are left. */
export function isLimited(usage, today) {
  return usage.day === today && usage.limited === true;
}

/* New usage after an answer, as the API counts it: only what reaches the model. A 200 with route «llm» counts, blocked
   or not (the output check), and so does a 502; route «rules» and the topic filter (no route) do not; 429 fills the day.
   A 200 without a route, from an API older than routes, counts unless it is blocked. A 429 also marks the day as limited. */
export function countAnswer(usage, today, result) {
  const used = usage.day === today ? usage.used : 0;
  if (result.reason === 'limited' || result.reason === 'actions_limited') return { day: today, used: DAILY_LIMIT, limited: true };
  const counts = result.ok ? (result.route ? result.route === 'llm' : !result.blocked) : result.counted === true;
  const next = { day: today, used: counts ? used + 1 : used };
  return isLimited(usage, today) ? { ...next, limited: true } : next;
}

/* One rating per request: the first value sticks, later ones and a missing feedback change nothing. */
export function rate(feedback, value) {
  if (!feedback || feedback.value !== null) return feedback;
  return { ...feedback, value };
}

/* Asks again while the API is asleep: waits 2, 4, 8 and then 16 s, inside a 60 s window from the first send.
   onEvent, if given, gets the streamed progress of each attempt (ask-client.js).
   Each attempt is cut at 40 s or at what is left of the window. Returns the first answer that is not asleep, or the last one. */
export async function askUntilAwake(ask, args, { now, sleep, onWaking = () => {}, onEvent }) {
  const start = now();
  for (let attempt = 0; ; attempt++) {
    const left = WAKE_WINDOW_MS - (now() - start);
    // With onEvent, the answer comes as a stream and each step or draft reaches it as it arrives.
    const result = await ask(args, { timeoutMs: Math.min(ATTEMPT_TIMEOUT_MS, left), ...(onEvent ? { onEvent } : {}) });
    if (result.reason !== 'asleep') return result;
    onWaking();
    const delay = WAKE_DELAYS_MS[Math.min(attempt, WAKE_DELAYS_MS.length - 1)];
    if (now() - start + delay >= WAKE_WINDOW_MS) return result;
    await sleep(delay);
  }
}

/* Tools that leave the document as it was: they answer, show, open a window or make a copy. */
const LEAVES_DOCUMENT = new Set(['answer', 'find_text', 'ask_user', 'translate', 'download', 'open_file', 'send', 'remind']);

/* True when a tool the AI runs changes the document, so the written PDF carries the AI mark (AI Act art. 50.2). */
export const changesDocument = name => !LEAVES_DOCUMENT.has(name);

/* True when a step opens the signature window: ask_user for the signature, or sign without a saved signature. */
const opensSignature = (name, input, hadSignature) => (name === 'ask_user' && input?.window === 'signature') || (name === 'sign' && !hadSignature);

/* Asks the API and runs the tool calls it returns, in order. Everything comes in through deps.
   deps.onChange({ tool, model }), if given, runs after each step that changed the document, except the steps
   that rules without AI planned (route «rules»): the PDF does not get the AI mark for them.
   A request that ends returns ran: the steps done, as [{ name, input }], so the bar can name each one («Poner la fecha» for add_item with type date).
   A step whose action answers { ok: false, reason: 'cancelled' } (the person closed its window) stops the request with
   kind 'stopped', the steps done before it in ran and that step in cancelled; it does not count as a change.
   deps.confirmDetail(input), if given, asks before set_detail and resolves true to save; false stops the request the same way.
   A step that opens the signature window waits until it closes; without a saved signature then, the request stops there. */
export async function runAsk(request, deps) {
  const { client, run, details, pageText, pageCount, isIdle, wait, onStep, captureError } = deps;
  const saved = details();
  // With deps.pages ({ pages, current, status }), the API gets the pages and chooses the ones the model reads, and the state of the
  // send goes as a note after them. Without it, page_text is the whole text, as before.
  const doc = deps.pages ? await deps.pages() : null;
  const note = doc ? String(doc.status ?? '').trim().slice(0, MAX_NOTE) : '';
  const text = doc
    ? {
        pages: doc.pages.map(p => ({ n: p.n, text: maskDetails(p.text, saved) })),
        currentPage: doc.current,
        ...(note ? { note: maskDetails(note, saved) } : {}),
      }
    : { pageText: maskDetails(await pageText(), saved) };
  const result = await client.ask({
    request: maskDetails(request, saved),
    ...text,
    pageCount: pageCount(),
    ...(deps.hasSignature ? { hasSignature: deps.hasSignature() } : {}),
    // What the person added to the pages, so «quita mi firma» knows there is one: type, page and id, never the text of a text.
    ...(deps.items ? { items: deps.items() } : {}),
    ...(deps.translateOnServer ? { translateOnServer: true } : {}),
    // The language she writes in (chat-lang.js): the model answers in it.
    ...(deps.lang?.() ? { lang: deps.lang() } : {}),
    // The conversation about this document (#211), masked by deps.conversation with the saved details.
    ...(deps.conversation ? deps.conversation(saved) : {}),
  });
  if (!result.ok) {
    if (result.reason === 'budget_exhausted') return { kind: 'paused', result };
    if (result.reason === 'asleep') return { kind: 'asleep', result };
    return result.reason === 'limited' || result.reason === 'actions_limited'
      ? { kind: 'limited', message: result.message, result }
      : { kind: 'error', result };
  }
  if (result.blocked) {
    await run('answer', { text: result.message });
    return { kind: 'blocked', result };
  }
  if (result.toolCalls.length === 0) {
    await run('answer', { text: NOT_AVAILABLE_MESSAGE });
    return { kind: 'done', steps: 0, result };
  }

  const steps = result.toolCalls.filter(call => call.name !== 'answer').length;
  const ran = [];
  let step = 0;
  const stop = cancelled => ({ kind: 'stopped', steps: step, ran, cancelled, result });
  for (const { name, input } of result.toolCalls) {
    while (!isIdle()) await wait();
    if (name !== 'answer') onStep(++step, steps, { name, input });
    try {
      const unmasked = unmaskDetails(name === 'translate' && result.translation ? { ...input, translation: { ...result.translation, model: result.translation.model ?? result.model } } : input, details());
      // A saved detail never changes without a yes: «¿Cambiar tu DNI a 4471?». Cancelar stops the request there.
      if (name === 'set_detail' && deps.confirmDetail && !(await deps.confirmDetail(unmasked))) return stop({ name, input });
      const hadSignature = deps.hasSignature ? deps.hasSignature() : true;
      const outcome = await run(name, unmasked);
      if (outcome?.ok === false) {
        if (outcome.reason === 'not_available') await run('answer', { text: outcome.message });
        // The person closed the window the step opened: it is not done, and the request stops there.
        return stop(outcome.reason === 'cancelled' ? { name, input } : null);
      }
      // The signature window opened: the next steps wait until it closes (and the signature is placed), and run only if a signature was saved.
      if (deps.hasSignature && opensSignature(name, input, hadSignature)) {
        while (!isIdle()) await wait();
        if (!deps.hasSignature()) return stop({ name, input });
      }
      if (changesDocument(name) && result.route !== 'rules') deps.onChange?.({ tool: name, model: result.model ?? null });
      if (name !== 'answer') ran.push({ name, input });
    } catch (error) {
      captureError(error);
      return { kind: 'error', result };
    }
  }
  return { kind: 'done', steps, ran, result };
}

/* How many undo entries «Undo all» removes: what is left of the request (entries start..end), or 0 when
   something else was done on top of it or all of it is already undone. */
export function stepsToUndo({ start, end, now }) {
  return now > start && now <= end ? now - start : 0;
}

/* Tries the request in the browser. Returns { kind: 'answered', text, model }, { kind: 'translate', language },
   { kind: 'blocked' } or null, which means «ask the API». deps: { device, pageText, lang }. */
export async function runOnDevice(request, deps) {
  const { device, pageText, lang } = deps;
  const features = deps.features ?? await device.features();
  if (!features.prompt) return null;
  const documentText = await pageText();
  const found = await device.classify({ request, documentText, lang });
  if (!found) return null;
  if (found.kind === 'off_topic') return { kind: 'blocked' };
  if (found.kind === 'translate') {
    return /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(found.language) ? { kind: 'translate', language: found.language } : null;
  }
  if (found.kind === 'question') {
    return found.answer ? { kind: 'answered', text: clipAnswer(found.answer), model: DEVICE_MODEL } : null;
  }
  if (found.kind === 'summary') {
    const summary = (features.summarizer ? await device.summarize(documentText, lang) : null) || found.answer;
    return summary ? { kind: 'answered', text: clipAnswer(summary), model: DEVICE_MODEL } : null;
  }
  return null;
}

/* The reading copy of the document: the pages of the API's translation, or the ones the browser translates.
   Returns { ok: true, language, pages: [{ n, text }], partial, model } or { ok: false, reason }, with the reason
   same_language, no_text or unavailable (the caller then asks the API). deps: { device, pageText, model }. */
export async function translateDocument({ language, translation }, deps) {
  if (translation && typeof translation.text === 'string') {
    const pages = splitPages(translation.text);
    return pages.length
      ? { ok: true, language: translation.language || language, pages, partial: translation.partial === true, model: translation.model ?? deps.model ?? null }
      : { ok: false, reason: 'no_text' };
  }
  const pages = splitPages(await deps.pageText()).filter(page => page.text);
  if (!pages.length) return { ok: false, reason: 'no_text' };
  const features = await deps.device.features();
  if (!features.translator || !features.detector) return { ok: false, reason: 'unavailable' };
  const to = baseLanguage(language);
  const from = await deps.device.detectLanguage(pages.map(page => page.text).join('\n'));
  if (!from || !to) return { ok: false, reason: 'unavailable' };
  if (baseLanguage(from) === to) return { ok: false, reason: 'same_language' };
  const translated = [];
  for (const page of pages) {
    const text = await deps.device.translate(page.text, { from: baseLanguage(from), to });
    if (text === null) return { ok: false, reason: 'unavailable' };
    translated.push({ n: page.n, text });
  }
  return { ok: true, language: to, pages: translated, partial: false, model: DEVICE_MODEL };
}
