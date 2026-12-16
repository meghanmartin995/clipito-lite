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
  return { language: value.language, text: value.text, partial: value.partial === true };
}

export function createAskClient({ baseUrl, fetch, clientId, ownKey = () => '' }) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/api/ask`;

  async function ask({ request, pageText, pageCount, pages, currentPage, note, hasSignature, items, history, historySummary, translateOnServer = false }, { timeoutMs } = {}) {
    const controller = new AbortController();
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const key = ownKey();
      const headers = { 'Content-Type': 'application/json', 'X-Client-Id': clientId() };
      if (typeof key === 'string' && key !== '') headers['X-Api-Key'] = key;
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
          }),
          signal: controller.signal,
        });
      } catch {
        return { ...ASLEEP }; // network failure or an attempt cut at its time limit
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
