/* Client of POST /api/convert: sends a document, gets its PDF bytes. The only place of the pdf module that uses the network. */
import { convertError, CONVERT_CODES, CONVERSION_FAILED, CONVERTER_UNAVAILABLE, LIMIT_REACHED } from './errors.js';

const DEFAULT_TIMEOUT_MS = 120000;
const DEFAULT_SLOW_MS = 8000;

/* The API's error code when the body has one; otherwise the one the HTTP status says. */
function codeOf(status, body) {
  if (CONVERT_CODES.includes(body?.error)) return body.error;
  if (status === 429) return LIMIT_REACHED;
  if (status >= 500) return CONVERTER_UNAVAILABLE;
  return CONVERSION_FAILED;
}

async function readBody(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function createConvertClient({ baseUrl, fetch, clientId, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  /* file: the document. onSlow runs once if the answer takes longer than slowMs. signal (optional) stops the call, as the timeout does.
     Returns the PDF bytes or throws PdfError. */
  async function convert(file, { onSlow, slowMs = DEFAULT_SLOW_MS, signal } = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const stop = () => controller.abort();
    if (signal?.aborted) stop();
    signal?.addEventListener('abort', stop, { once: true });
    const slow = onSlow ? setTimeout(onSlow, slowMs) : null;
    try {
      // the bytes in memory first: a file chosen from the disk is sent as read, and can be sent again
      let data = file;
      try { if (file.size && typeof file.arrayBuffer === 'function') data = new File([await file.arrayBuffer()], file.name, { type: file.type }); } catch { /* sent as it is */ }
      const post = async () => {
        const form = new FormData();
        form.append('file', data, file.name);
        try {
          return await fetch(`${baseUrl}/api/convert`, {
            method: 'POST',
            headers: { 'X-Client-Id': clientId() },
            body: form,
            signal: controller.signal,
          });
        } catch (cause) {
          throw convertError(CONVERTER_UNAVAILABLE, cause);
        }
      };
      let response = await post();
      if (!response.ok) {
        let body = await readBody(response);
        // a server that is waking up can get the upload empty: one more try with the same bytes
        if (response.status === 422 && body?.error === 'empty_file' && file.size > 0) {
          response = await post();
          body = response.ok ? null : await readBody(response);
        }
        if (!response.ok) throw convertError(codeOf(response.status, body));
      }
      try {
        return new Uint8Array(await response.arrayBuffer());
      } catch (cause) {
        throw convertError(CONVERTER_UNAVAILABLE, cause);
      }
    } finally {
      clearTimeout(timeout);
      if (slow) clearTimeout(slow);
      signal?.removeEventListener('abort', stop);
    }
  }
  return { convert };
}
