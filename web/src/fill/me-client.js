/* Client of DELETE /api/me. Failures become results, never exceptions. The call has no body. */
const UNAVAILABLE = { ok: false, reason: 'unavailable' };

export function createMeClient({ baseUrl, fetch, clientId }) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/api/me`;

  async function forget() {
    try {
      const response = await fetch(url, { method: 'DELETE', headers: { 'X-Client-Id': clientId() } });
      return response.status >= 200 && response.status < 300 ? { ok: true } : { ...UNAVAILABLE };
    } catch {
      return { ...UNAVAILABLE };
    }
  }

  return { forget };
}
