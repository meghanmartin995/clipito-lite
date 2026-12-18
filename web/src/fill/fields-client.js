/* Client of POST /api/fields/map and /api/fields/answer (#224). Failures become { ok: false, reason }, never exceptions: the guided fill
   then goes on with the rules. */
const MAP_TIMEOUT_MS = 95000;
const ANSWER_TIMEOUT_MS = 35000;

export function createFieldsClient({ baseUrl, fetch, clientId, ownKey = () => '' }) {
  const root = String(baseUrl).replace(/\/+$/, '');

  async function post(path, body, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const headers = { 'Content-Type': 'application/json', 'X-Client-Id': clientId() };
      const key = ownKey();
      if (typeof key === 'string' && key) headers['X-Api-Key'] = key;
      const response = await fetch(`${root}${path}`, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
      if (response.status === 429) {
        const data = await response.json().catch(() => ({}));
        return { ok: false, reason: data.error === 'budget_exhausted' ? 'paused' : 'limited' };
      }
      if (response.status !== 200) return { ok: false, reason: 'unavailable' };
      return { ok: true, body: await response.json() };
    } catch {
      return { ok: false, reason: 'unavailable' };
    } finally {
      clearTimeout(timer);
    }
  }

  /* { ok, map: { parties, me, spots }, model } for pages ([{ page, lines }]), spots ([{ id, page, kind, label, heading, x, y, w, h }]) and
   images ([{ page, media_type, data }], low-resolution pages in base64). */
  async function map({ pageCount, pages, spots, images = [], lang = null }) {
    // lang 'en': the questions come in English (the chat is in English)
    const result = await post('/api/fields/map', { page_count: pageCount, pages, spots, ...(images.length ? { images } : {}), ...(lang === 'en' ? { lang } : {}) }, MAP_TIMEOUT_MS);
    if (!result.ok) return result;
    const value = result.body?.map;
    if (!Array.isArray(value?.spots)) return { ok: false, reason: 'unavailable' };
    return { ok: true, map: { parties: Array.isArray(value.parties) ? value.parties : [], me: value.me ?? null, spots: value.spots }, model: result.body.model ?? null };
  }

  /* { ok, values: { id: value } } for an answer and the fields it may fill ([{ id, field, label, question }]). */
  async function answer({ answer: text, fields, today }) {
    const result = await post('/api/fields/answer', { answer: text, fields, today }, ANSWER_TIMEOUT_MS);
    if (!result.ok) return result;
    const values = {};
    for (const item of Array.isArray(result.body?.values) ? result.body.values : []) {
      if (typeof item?.id === 'string' && typeof item.value === 'string') values[item.id] = item.value;
    }
    return { ok: true, values, model: result.body.model ?? null };
  }

  return { map, answer };
}
