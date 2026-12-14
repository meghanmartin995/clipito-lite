/* Client of GET /healthz: wakes the API in the background. It never throws and never reports a failure. */
export function createHealthClient({ baseUrl, fetch }) {
  const url = `${String(baseUrl).replace(/\/+$/, '')}/healthz`;

  async function wake() {
    try {
      const response = await fetch(url);
      return response.status === 200;
    } catch {
      return false;
    }
  }

  return { wake };
}
