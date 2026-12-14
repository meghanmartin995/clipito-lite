/* Client of POST /api/ask. Network failures and unexpected codes become results, never exceptions. */
const UNAVAILABLE = { ok: false, reason: 'unavailable', counted: false };

export function createAskClient({ baseUrl, fetch, clientId }) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/api/ask`;

  async function ask({ request, pageText, pageCount }) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Id': clientId() },
        body: JSON.stringify({ request, page_text: pageText, page_count: pageCount }),
      });
      if (response.status === 502) return { ok: false, reason: 'unavailable', counted: true };
      if (response.status !== 200 && response.status !== 429) return { ...UNAVAILABLE };
      const body = await response.json();
      if (response.status === 429) return { ok: false, reason: 'limited', message: body.detail };
      return {
        ok: true,
        blocked: body.blocked === true,
        message: body.message,
        traceId: typeof body.trace_id === 'string' ? body.trace_id : null,
        toolCalls: Array.isArray(body.tool_calls) ? body.tool_calls : [],
      };
    } catch {
      return { ...UNAVAILABLE };
    }
  }

  return { ask };
}
