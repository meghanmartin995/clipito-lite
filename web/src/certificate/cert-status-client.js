/* Client of POST /api/cert-status: asks the API whether the certificate is revoked (the browser cannot ask the issuer's OCSP: CORS).
   Infrastructure of certificate: it imports nothing from web/src/; index.js passes the base URL, fetch and the client id.
   It sends only public certificates (the leaf and its issuer, DER in base64), never the private key. */

const toBase64 = bytes => {
  let raw = '';
  for (let i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]);
  return btoa(raw);
};

const STATUSES = new Set(['good', 'revoked', 'unknown']);

/* clientId may be a string or a function returning it. check({ leaf, issuer }) -> { status, revokedAt?, reason?, notAfter };
   issuer may be null (a .p12 without its chain: the API downloads it). Throws on network failure, a status other than 200 or after timeoutMs. */
export function createCertStatusClient({ baseUrl, fetch: doFetch, clientId, timeoutMs = 4000 }) {
  async function check({ leaf, issuer }) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const id = typeof clientId === 'function' ? clientId() : clientId;
      const body = { leaf: toBase64(leaf) };
      if (issuer) body.issuer = toBase64(issuer);
      const response = await doFetch(`${baseUrl}/api/cert-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Id': id },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      if (response.status !== 200) throw new Error(`cert-status: the API answered ${response.status}`);
      const answer = await response.json();
      if (!STATUSES.has(answer?.status)) throw new Error('cert-status: unexpected answer');
      return answer;
    } catch (e) {
      if (controller.signal.aborted) throw new Error('cert-status: timed out', { cause: e });
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  return { check };
}
