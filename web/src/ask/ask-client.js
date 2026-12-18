/* Client of POST /api/ask. Network failures and unexpected codes become results, never exceptions. */
const UNAVAILABLE = { ok: false, reason: 'unavailable', counted: false };
const ASLEEP = { ok: false, reason: 'asleep', counted: false };
const SLEEPING_STATUSES = [502, 503, 504];
// The API takes at most 200 added items (type, page, id; a date also its text).
export const MAX_ITEMS = 200;

/* The API always answers with JSON that carries a text detail or error; a proxy page or an empty body means it is asleep. */
async function hasApiBody(response) {
  try {
    const body = await response.json();
    return typeof body?.detail === 'string' || typeof body?.error === 'string';
  } catch {
    return false;
  }
}

function readTranslation(value) {
  if (typeof value?.text !== 'string' || typeof value.language !== 'string') return null;
  const translation = { language: value.language, text: value.text, partial: value.partial === true };
  // The model that translated, which can differ from the one that planned (the API always translates with Haiku).
  return typeof value.model === 'string' && value.model ? { ...translation, model: value.model } : translation;
}

export const MODELS = ['sonnet', 'haiku'];
const EVENT_STREAM = 'text/event-stream';

/* Reads the SSE events of a streamed answer: each step and text event goes to onEvent as it arrives; the last event,
   result or error, becomes { status, body }, the code and body the JSON answer would have had. null if the stream ends
   without one. */
export async function readEvents(response, onEvent) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let end = null;
  const handle = chunk => {
    let event = 'message';
    const data = [];
    for (const line of chunk.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
    }
    if (!data.length) return;
    let value;
    try {
      value = JSON.parse(data.join('\n'));
    } catch {
      return;
    }
    if (event === 'result') end = { status: 200, body: value };
    else if (event === 'error') {
      const { status, ...body } = value ?? {};
      end = { status: Number.isInteger(status) ? status : 502, body };
    } else if (event === 'step' || event === 'text') {
      try { onEvent(value); } catch { /* a progress line that cannot be shown changes nothing */ }
    }
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.indexOf('\n\n')) >= 0) {
      handle(buffer.slice(0, cut));
      buffer = buffer.slice(cut + 2);
    }
    if (done) break;
  }
  if (buffer.trim()) handle(buffer);
  return end;
}

/* A streamed answer as the same { status, json() } the JSON path reads. */
async function streamed(response, onEvent) {
  const end = await readEvents(response, onEvent);
  if (!end) return { status: 500, json: async () => ({}) }; // cut before the result: unavailable, not asleep (asking again would count twice)
  return { status: end.status, json: async () => end.body };
}

export function createAskClient({ baseUrl, fetch, clientId, ownKey = () => '' }) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/api/ask`;

  /* With onEvent, asks for the answer as a stream: steps and the draft of the answer reach onEvent while the model writes,
     and only the final, validated result is returned. model is 'sonnet' or 'haiku'; the API's default without it. */
  async function ask({ request, pageText, pageCount, pages, currentPage, note, hasSignature, items, history, historySummary, translateOnServer = false, model, lang }, { timeoutMs, onEvent } = {}) {
    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const key = ownKey();
      const headers = { 'Content-Type': 'application/json', 'X-Client-Id': clientId() };
      if (typeof key === 'string' && key !== '') headers['X-Api-Key'] = key;
      if (typeof onEvent === 'function') headers.Accept = EVENT_STREAM;
      let response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            request,
            ...(typeof pageText === 'string' ? { page_text: pageText } : {}),
            page_count: pageCount,
            ...(Array.isArray(pages) ? { pages: pages.map(p => ({ page: p.n, text: p.text })) } : {}),
            ...(Array.isArray(pages) && Number.isInteger(currentPage) ? { current_page: currentPage } : {}),
            ...(typeof note === 'string' && note ? { note } : {}),
            ...(typeof hasSignature === 'boolean' ? { has_signature: hasSignature } : {}),
            ...(Array.isArray(items) ? { items: items.slice(0, MAX_ITEMS) } : {}),
            ...(translateOnServer ? { translate_on_server: true } : {}),
            // The conversation about this document (#211), already masked: the recent turns and the summary of the older ones.
            ...(Array.isArray(history) && history.length ? { history: history.map(t => ({ request: t.request, result: t.result })) } : {}),
            ...(typeof historySummary === 'string' && historySummary ? { history_summary: historySummary } : {}),
            ...(MODELS.includes(model) ? { model } : {}),
            ...(lang === 'en' || lang === 'es' ? { lang } : {}),
          }),
          signal: controller.signal,
        });
      } catch {
        return { ...ASLEEP }; // network failure or an attempt cut at its time limit
      }
      if (headers.Accept && String(response.headers?.get?.('content-type') ?? '').includes(EVENT_STREAM)) {
        response = await streamed(response, onEvent);
      }
      if (response.status === 401 && headers['X-Api-Key']) return { ok: false, reason: 'key_rejected', counted: false };
      if (SLEEPING_STATUSES.includes(response.status)) {
        if (!(await hasApiBody(response))) return { ...ASLEEP };
        return response.status === 502 ? { ok: false, reason: 'unavailable', counted: true } : { ...UNAVAILABLE };
      }
      if (response.status !== 200 && response.status !== 429) return { ...UNAVAILABLE };
      const body = await response.json();
      if (response.status === 429) {
        if (body.error === 'budget_exhausted') return { ok: false, reason: 'budget_exhausted', counted: false };
        return { ok: false, reason: body.error === 'actions_limit_reached' ? 'actions_limited' : 'limited', message: body.detail };
      }
      return {
        ok: true,
        blocked: body.blocked === true,
        message: body.message,
        traceId: typeof body.trace_id === 'string' ? body.trace_id : null,
        toolCalls: Array.isArray(body.tool_calls) ? body.tool_calls : [],
        route: body.route === 'rules' || body.route === 'llm' ? body.route : null,
        model: typeof body.model === 'string' && body.model ? body.model : null,
        translation: readTranslation(body.translation),
      };
    } catch {
      return { ...UNAVAILABLE };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ask };
}
