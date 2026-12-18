import { describe, expect, test, vi } from 'vitest';
import { createSignRequestsClient, toBase64 } from './sign-requests-client.js';

const json = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const bytesAnswer = bytes => ({ ok: true, status: 200, arrayBuffer: async () => bytes.buffer });

function make(answer) {
  const fetch = vi.fn(async () => (typeof answer === 'function' ? answer() : answer));
  return { fetch, client: createSignRequestsClient({ baseUrl: 'http://api.test/', fetch, clientId: () => 'client-1' }) };
}

describe('sign requests client', () => {
  test('sends the document with the id of the client and no token in the address', async () => {
    const { client, fetch } = make(json(201, { signer_token: 'S', sender_token: 'R', expires_at: '2026-01-01T00:00:00Z' }));
    const result = await client.sendForSignature({
      document: new Uint8Array([37, 80, 68, 70]), documentName: 'Contrato', signerName: 'Laura', senderName: 'Ana', spot: { page: 3, x: 1, y: 2 }, blanks: [],
    });
    expect(result).toEqual({ ok: true, signerToken: 'S', senderToken: 'R', expiresAt: '2026-01-01T00:00:00Z' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://api.test/api/sign-requests');
    expect(init.method).toBe('POST');
    expect(init.headers['X-Client-Id']).toBe('client-1');
    expect(init.headers['X-Sign-Token']).toBeUndefined();
    expect(JSON.parse(init.body)).toEqual({
      document: toBase64(new Uint8Array([37, 80, 68, 70])), document_name: 'Contrato', signer_name: 'Laura', sender_name: 'Ana', spot: { page: 3, x: 1, y: 2 }, blanks: [],
    });
  });

  test('shares a document only to read, with the id of the client, and reads it back with the token in X-Sign-Token', async () => {
    const { client, fetch } = make(json(201, { token: 'V', expires_at: '2026-12-23T00:00:00Z' }));
    const result = await client.shareDocument({ document: new Uint8Array([37, 80, 68, 70]), documentName: 'Contrato', senderName: 'Ana' });
    expect(result).toEqual({ ok: true, token: 'V', expiresAt: '2026-12-23T00:00:00Z' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('http://api.test/api/sign-requests/share');
    expect(init.headers['X-Client-Id']).toBe('client-1');
    expect(JSON.parse(init.body)).toEqual({ document: toBase64(new Uint8Array([37, 80, 68, 70])), document_name: 'Contrato', sender_name: 'Ana' });

    const reader = make(json(200, { document_name: 'Contrato', sender_name: null, expires_at: 'x' }));
    expect(await reader.client.findShared('V')).toEqual({ ok: true, documentName: 'Contrato', senderName: '', expiresAt: 'x' });
    expect(reader.fetch.mock.calls[0][0]).toBe('http://api.test/api/sign-requests/shared');
    expect(reader.fetch.mock.calls[0][1].headers['X-Sign-Token']).toBe('V');
    expect(reader.fetch.mock.calls[0][1].headers['X-Client-Id']).toBeUndefined();

    const bytes = new Uint8Array([37, 80, 68, 70]);
    const document = make(bytesAnswer(bytes));
    expect(await document.client.findSharedDocument('V')).toEqual({ ok: true, bytes });
    expect(document.fetch.mock.calls[0][0]).toBe('http://api.test/api/sign-requests/shared/document');

    expect(await make(json(404, { error: 'not_found' })).client.findShared('old')).toEqual({ ok: false, reason: 'not_found' });
  });

  test('toBase64 handles big documents', () => {
    const bytes = new Uint8Array(100_000).fill(65);
    expect(atob(toBase64(bytes))).toHaveLength(100_000);
  });

  test('the token goes in X-Sign-Token, never in the address', async () => {
    const { client, fetch } = make(json(200, { kind: 'document', status: 'waiting', document_name: 'C', signer_name: 'L', sender_name: null, spot: null, blanks: [{ page: 1 }], expires_at: 'x' }));
    const result = await client.findForSigner('tok');
    expect(result).toEqual({ ok: true, kind: 'document', status: 'waiting', documentName: 'C', signerName: 'L', senderName: '', spot: null, blanks: [{ page: 1 }], expiresAt: 'x' });
    expect(fetch.mock.calls[0][0]).toBe('http://api.test/api/sign-requests/signer');
    expect(fetch.mock.calls[0][1].headers['X-Sign-Token']).toBe('tok');
    expect(fetch.mock.calls[0][0]).not.toContain('tok');
  });

  test('reads the state for who sent, with the record', async () => {
    const { client } = make(json(200, {
      kind: 'document', status: 'signed', signer_name: 'Laura', sent_at: 'a', answered_at: 'b', reason: '', expires_at: 'c',
      record: { signer_name: 'Laura', signed_at: 'b', document_sha256: 'h1', signed_sha256: 'h2', timestamp: { token: 'VE9L', time: 't', authority: 'tsa.example.test' } },
    }));
    expect(await client.findForSender('t')).toEqual({
      ok: true, kind: 'document', status: 'signed', signerName: 'Laura', sentAt: 'a', answeredAt: 'b', reason: '', expiresAt: 'c',
      record: { signerName: 'Laura', signedAt: 'b', documentSha256: 'h1', signedSha256: 'h2', timestamp: { time: 't', authority: 'tsa.example.test' }, events: [] },
    });
  });

  test('the record carries the history with ip and browser', async () => {
    const { client } = make(json(200, {
      kind: 'document', status: 'signed', signer_name: 'Laura', sent_at: 'a', answered_at: 'b', reason: '', expires_at: 'c',
      record: {
        signer_name: 'Laura', signed_at: 'b', document_sha256: 'h1', signed_sha256: 'h2', timestamp: null,
        events: [{ type: 'sent', at: 'a', ip: '', user_agent: '' }, { type: 'opened', at: 'o', ip: '5.6.7.8', user_agent: 'UA' }],
      },
    }));
    expect((await client.findForSender('t')).record.events).toEqual([
      { type: 'sent', at: 'a', ip: '', userAgent: '' }, { type: 'opened', at: 'o', ip: '5.6.7.8', userAgent: 'UA' },
    ]);
  });

  test('the record without a stamp has timestamp null, and the token never reaches the page', async () => {
    const { client } = make(json(200, {
      kind: 'document', status: 'signed', signer_name: 'Laura', sent_at: 'a', answered_at: 'b', reason: '', expires_at: 'c',
      record: { signer_name: 'Laura', signed_at: 'b', document_sha256: 'h1', signed_sha256: 'h2', timestamp: null },
    }));
    expect((await client.findForSender('t')).record.timestamp).toBeNull();
    const stamped = make(json(200, {
      kind: 'document', status: 'signed', signer_name: 'Laura', sent_at: 'a', answered_at: 'b', reason: '', expires_at: 'c',
      record: { signer_name: 'Laura', signed_at: 'b', document_sha256: 'h1', signed_sha256: 'h2', timestamp: { token: 'VE9L', time: 't', authority: 'a' } },
    }));
    expect(JSON.stringify(await stamped.client.findForSender('t'))).not.toContain('VE9L');
  });

  test('downloads the documents as bytes', async () => {
    const { client } = make(bytesAnswer(new Uint8Array([1, 2, 3])));
    expect(await client.findDocument('t')).toEqual({ ok: true, bytes: new Uint8Array([1, 2, 3]) });
    expect(await client.findSignedDocument('t')).toEqual({ ok: true, bytes: new Uint8Array([1, 2, 3]) });
  });

  test('signs, declines and gives a phone signature', async () => {
    const sign = make(json(200, { signed_at: 's', document_sha256: 'a', signed_sha256: 'b' }));
    expect(await sign.client.signDocument('t', new Uint8Array([1]))).toEqual({ ok: true, signedAt: 's', documentSha256: 'a', signedSha256: 'b' });
    expect(JSON.parse(sign.fetch.mock.calls[0][1].body)).toEqual({ document: 'AQ==', consent: false });
    await sign.client.signDocument('t', new Uint8Array([1]), { consent: true });
    expect(JSON.parse(sign.fetch.mock.calls[1][1].body)).toEqual({ document: 'AQ==', consent: true });
    const decline = make(json(200, { declined_at: 'd' }));
    expect(await decline.client.declineToSign('t', 'no')).toEqual({ ok: true, declinedAt: 'd' });
    expect(JSON.parse(decline.fetch.mock.calls[0][1].body)).toEqual({ reason: 'no' });
    const phone = make(json(200, { signed_at: 'p' }));
    expect(await phone.client.givePhoneSignature('t', 'AAA')).toEqual({ ok: true, signedAt: 'p' });
  });

  test('requests and collects a phone signature', async () => {
    const ask = make(json(201, { signer_token: 'S', sender_token: 'R', expires_at: 'e' }));
    expect(await ask.client.requestPhoneSignature()).toMatchObject({ ok: true, signerToken: 'S', senderToken: 'R' });
    const collect = make(json(200, { png: 'Zm9v' }));
    expect(await collect.client.collectPhoneSignature('R')).toEqual({ ok: true, png: 'Zm9v' });
  });

  test.each([
    [404, { error: 'not_found' }, 'not_found'],
    [409, { error: 'already_answered' }, 'already_answered'],
    [409, { error: 'not_signed' }, 'not_signed'],
    [422, { error: 'too_large' }, 'too_large'],
    [413, null, 'too_large'],
    [422, { error: 'bad_document' }, 'bad_document'],
    [422, { detail: [] }, 'bad_document'],
    [429, { error: 'rate_limited' }, 'rate_limited'],
    [422, { error: 'consent_required' }, 'consent_required'],
    [502, { detail: 'x' }, 'unavailable'],
    [500, null, 'unavailable'],
  ])('status %s %j is %s', async (status, body, reason) => {
    const { client } = make({ ok: false, status, json: async () => { if (body === null) throw new Error('no body'); return body; } });
    expect(await client.findForSender('t')).toEqual({ ok: false, reason });
  });

  test('a network failure is a result, not an exception', async () => {
    const { client } = make(() => { throw new TypeError('Failed to fetch'); });
    expect(await client.findForSigner('t')).toEqual({ ok: false, reason: 'network' });
  });

  test('an answer that is not what the API says is unavailable', async () => {
    const { client } = make({ ok: true, status: 200, json: async () => { throw new Error('html'); } });
    expect(await client.findForSigner('t')).toEqual({ ok: false, reason: 'unavailable' });
  });

  test('the code to sign: channels, asking for one, and the signer sending and checking it', async () => {
    const channels = make(json(200, { channels: ['sms'] }));
    expect(await channels.client.codeChannels()).toEqual({ ok: true, channels: ['sms'] });
    expect(channels.fetch.mock.calls[0][0]).toBe('http://api.test/api/sign-requests/code/channels');

    const required = make(json(201, { channel: 'sms', to: '···678' }));
    expect(await required.client.requireCode('R', { channel: 'sms', to: '+34612345678' })).toEqual({ ok: true, channel: 'sms', to: '···678' });
    const [url, init] = required.fetch.mock.calls[0];
    expect(url).toBe('http://api.test/api/sign-requests/sender/code');
    expect(init.headers['X-Sign-Token']).toBe('R');
    expect(JSON.parse(init.body)).toEqual({ channel: 'sms', to: '+34612345678' });

    const status = { needed: true, verified: false, channel: 'sms', to: '···678', sent: true, resend_in: 30, left: 5 };
    const sent = make(json(200, status));
    expect(await sent.client.sendCode('S', 'en')).toEqual({ ok: true, needed: true, verified: false, channel: 'sms', to: '···678', sent: true, resendIn: 30, left: 5 });
    expect(JSON.parse(sent.fetch.mock.calls[0][1].body)).toEqual({ lang: 'en' });

    const record = make(json(200, { channel: 'sms', to: '···678', events: [{ type: 'code_sent' }] }));
    expect(await record.client.findCodeRecord('R')).toEqual({ ok: true, channel: 'sms', to: '···678', events: [{ type: 'code_sent' }] });
  });

  test('the failures of the code keep their reason, the tries left and the wait', async () => {
    const wrong = make(json(422, { error: 'wrong_code', left: 3 }));
    expect(await wrong.client.verifyCode('S', '000000')).toEqual({ ok: false, reason: 'wrong_code', left: 3 });
    const soon = make(json(429, { error: 'too_soon', resend_in: 12 }));
    expect(await soon.client.sendCode('S')).toEqual({ ok: false, reason: 'too_soon', resendIn: 12 });
    const closed = make(json(403, { detail: 'Falta el código' }));
    expect(await closed.client.findDocument('S')).toEqual({ ok: false, reason: 'code_required' });
  });
});
