import { describe, expect, test, vi } from 'vitest';
import { createAskClient } from './ask-client.js';

describe('ask client and the chat language', () => {
  test('the ask client sends lang only for es or en', async () => {
    const fetch = vi.fn(async () => ({ status: 200, json: async () => ({ blocked: false, tool_calls: [] }) }));
    const client = createAskClient({ baseUrl: 'http://api.test', fetch, clientId: () => 'id-1' });
    await client.ask({ request: 'fill it', pageText: 'x', pageCount: 1, lang: 'en' });
    await client.ask({ request: 'fill it', pageText: 'x', pageCount: 1, lang: 'fr' });
    expect(JSON.parse(fetch.mock.calls[0][1].body).lang).toBe('en');
    expect(JSON.parse(fetch.mock.calls[1][1].body)).not.toHaveProperty('lang');
  });
});
