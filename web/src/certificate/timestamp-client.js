/* Client of POST /api/timestamp: asks the API for an RFC 3161 token over a SHA-256 digest. Infrastructure of certificate:
   it imports nothing from web/src/; index.js passes the base URL, fetch and the client id. */

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

function fromBase64(text) {
  if (typeof text !== 'string' || text === '' || !/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new Error('timestamp: the token is not base64');
  }
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/* getClientId may be a string or a function returning it. */
export function createTimestampClient({ baseUrl, fetch: doFetch, clientId, timeoutMs = 20000 }) {
  async function timestamp(digest) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const id = typeof clientId === 'function' ? clientId() : clientId;
      const response = await doFetch(`${baseUrl}/api/timestamp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Id': id },
        body: JSON.stringify({ hash: hex(digest) }),
        signal: controller.signal,
      });
      if (response.status !== 200) throw new Error(`timestamp: the API answered ${response.status}`);
      const body = await response.json();
      return fromBase64(body?.token);
    } catch (e) {
      if (controller.signal.aborted) throw new Error('timestamp: timed out', { cause: e });
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  return { timestamp };
}
