/* Client of POST /api/details/read: the details of one person in an attached photo, screenshot or scanned PDF.
   Failures become { ok: false, reason }, never exceptions: reason is 'missing' (the API has no such route yet: 404/405),
   'too_big' (413), 'limited' or 'paused' (429), or 'unavailable'. The images are not kept anywhere. */
const READ_TIMEOUT_MS = 40000;
const KEYS = ['name', 'dni', 'address', 'email', 'phone', 'iban'];

export function createDetailsClient({ baseUrl, fetch, clientId, ownKey = () => '' }) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/api/details/read`;

  /* images: [{ media_type, data }] (base64). { ok, values: { key: value }, text, model }. */
  async function read(images) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
    try {
      const headers = { 'Content-Type': 'application/json', 'X-Client-Id': clientId() };
      const key = ownKey();
      if (typeof key === 'string' && key) headers['X-Api-Key'] = key;
      const body = JSON.stringify({ images: images.map(({ media_type, data }) => ({ media_type, data })) });
      const response = await fetch(url, { method: 'POST', headers, body, signal: controller.signal });
      if (response.status === 404 || response.status === 405) return { ok: false, reason: 'missing' };
      if (response.status === 413) return { ok: false, reason: 'too_big' };
      if (response.status === 429) {
        const data = await response.json().catch(() => ({}));
        return { ok: false, reason: data.error === 'budget_exhausted' ? 'paused' : 'limited' };
      }
      if (response.status !== 200) return { ok: false, reason: 'unavailable' };
      const data = await response.json();
      const values = {};
      for (const k of KEYS) if (typeof data?.details?.[k] === 'string' && data.details[k].trim()) values[k] = data.details[k].trim();
      return { ok: true, values, text: typeof data?.text === 'string' ? data.text : '', model: data?.model ?? null };
    } catch {
      return { ok: false, reason: 'unavailable' };
    } finally {
      clearTimeout(timer);
    }
  }

  return { read };
}
