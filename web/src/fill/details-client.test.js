import { describe, expect, test, vi } from 'vitest';
import { createDetailsClient } from './details-client.js';

const make = (fetch, ownKey) => createDetailsClient({ baseUrl: 'http://api.test/', fetch, clientId: () => 'client-1', ownKey });
const reply = (status, body = {}) => async () => ({ status, json: async () => body });
const IMAGE = { media_type: 'image/jpeg', data: 'abc', bytes: 3, width: 10, height: 10 };

describe('details client', () => {
  test('POST /api/details/read with the images only, and the details back', async () => {
    const fetch = vi.fn(reply(200, { details: { name: 'Lucía Gómez Pardo', dni: '48392716A', iban: ' ', other: 'x' }, text: 'Lucía', model: 'claude-haiku-5-5' }));
    expect(await make(fetch).read([IMAGE])).toEqual({ ok: true, values: { name: 'Lucía Gómez Pardo', dni: '48392716A' }, text: 'Lucía', model: 'claude-haiku-5-5' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://api.test/api/details/read');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json', 'X-Client-Id': 'client-1' });
    expect(JSON.parse(init.body)).toEqual({ images: [{ media_type: 'image/jpeg', data: 'abc' }] });
  });

  test('an own key goes in its header', async () => {
    const fetch = vi.fn(reply(200, { details: {} }));
    await make(fetch, () => 'sk-ant-test').read([IMAGE]);
    expect(fetch.mock.calls[0][1].headers['X-Api-Key']).toBe('sk-ant-test');
  });

  test.each([
    [404, {}, 'missing'], [405, {}, 'missing'], [413, {}, 'too_big'], [429, { error: 'actions_limit_reached' }, 'limited'],
    [429, { error: 'budget_exhausted' }, 'paused'], [503, {}, 'unavailable'], [422, {}, 'unavailable'],
  ])('status %i is %s', async (status, body, reason) => {
    expect(await make(reply(status, body)).read([IMAGE])).toEqual({ ok: false, reason });
  });

  test('a network failure is a result, not an exception', async () => {
    expect(await make(async () => { throw new TypeError('network'); }).read([IMAGE])).toEqual({ ok: false, reason: 'unavailable' });
  });
});
