import { test as base, expect } from '@playwright/test';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
};

export const BLOCKED_MESSAGE = 'Solo puedo ayudarte con este documento';

const reply = (body, status = 200) => ({ status, body });
export const answer = text => reply({ blocked: false, message: null, tool_calls: [{ name: 'answer', input: { text } }] });
export const actions = (...tool_calls) => reply({ blocked: false, message: null, tool_calls });
export const blocked = () => reply({ blocked: true, message: BLOCKED_MESSAGE, tool_calls: [] });

/* Fake of the two calls the web makes: POST /api/ask and DELETE /api/me.
   api.calls keeps every call; api.replyAsk(...) queues the next answers of /api/ask. */
export const test = base.extend({
  api: [async ({ page }, use) => {
    const calls = [];
    const unknown = [];
    const queue = [];
    const api = {
      calls,
      replyAsk(...replies) { queue.push(...replies); },
      callsTo(method, path) { return calls.filter(call => call.method === method && call.path === path); },
    };

    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ status: 200, contentType: 'text/css', body: '' }));
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
      const request = route.request();
      const method = request.method();
      const path = new URL(request.url()).pathname;
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      let body = null;
      try { body = request.postDataJSON(); } catch { body = null; }
      calls.push({ method, path, headers: request.headers(), body });
      if (method === 'POST' && path === '/api/ask') {
        const next = queue.shift() ?? answer('Respuesta de prueba');
        return route.fulfill({ status: next.status, headers: CORS, contentType: 'application/json', body: JSON.stringify(next.body) });
      }
      if (method === 'DELETE' && path === '/api/me') return route.fulfill({ status: 204, headers: CORS });
      unknown.push(`${method} ${path}`);
      return route.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{"detail":"Not Found"}' });
    });

    await use(api);
    expect(unknown, 'The web called an /api/ route the fake API does not know').toEqual([]);
  }, { auto: true }],
});

export { expect };
