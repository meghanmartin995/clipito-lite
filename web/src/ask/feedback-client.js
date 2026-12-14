/* Client of POST /api/feedback. Sends only the trace id and the value; failures become results, never exceptions. */
export function createFeedbackClient({ baseUrl, fetch }) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/api/feedback`;

  async function record({ traceId, value }) {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trace_id: traceId, value }),
      });
      return response.status === 200 ? { ok: true } : { ok: false, reason: 'unavailable' };
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
  }

  return { record };
}
