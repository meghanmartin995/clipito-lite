import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, expect } from '@playwright/test';

const FORM = join(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'samples'), 'formulario-domiciliacion.pdf');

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
/* A streamed answer of /api/ask (#216), as the API sends it with Accept: text/event-stream: the progress events, then the result. */
const sseEvent = (name, data) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
export const streamed = (events, result) => ({ status: 200, sse: [...events.map(e => sseEvent(e.type, e)), sseEvent('result', result.body)].join('') });

/* Answers of POST /api/convert: the PDF it returns (the form sample by default) or an error with its code. */
export const converted = (path = FORM) => ({ status: 200, pdf: readFileSync(path) });
export const convertFails = (status, error) => reply({ detail: 'Error de prueba', error }, status);

const SIGN = '/api/sign-requests';
const json = (status, body) => ({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });
const pdfBytes = base64 => ({ status: 200, headers: CORS, contentType: 'application/pdf', body: Buffer.from(base64, 'base64') });
const sha = text => `sha-${Buffer.from(text).toString('hex').slice(0, 24)}`;
/* A step of the history of a send, as the API keeps it: the IP is the test's, the browser is the page's User-Agent. */
const event = (type, headers = null) => ({ type, at: new Date().toISOString(), ip: headers ? '127.0.0.1' : '', user_agent: headers?.['user-agent'] ?? '' });

/* In-memory fake of /api/sign-requests with the same codes and bodies as the real one (api/sign_requests/router.py).
   It keeps the sends in the test, so the page of who sends and the page of who signs see the same state.
   Tokens are the sender's and the signer's, as the API gives them; an unknown or expired token is 404 not_found. */
export function createSignRequests() {
  const requests = [];
  let next = 1;
  const byToken = (token, field) => requests.find(item => item[field] === token && !item.expired);
  const notFound = () => json(404, { error: 'not_found', message: 'not_found' });
  const answered = () => json(409, { error: 'already_answered', message: 'already_answered' });
  const maskOf = (channel, to) => (channel === 'sms' ? `···${to.slice(-3)}` : `${to[0]}···@${to.split('@')[1]}`);
  const codeStatus = code => (code
    ? { needed: true, verified: code.verified, channel: code.channel, to: code.masked, sent: Boolean(code.code) && !code.verified, resend_in: 0, left: 5 - code.tries }
    : { needed: false, verified: false, channel: null, to: null, sent: false, resend_in: 0, left: 5 });
  const store = {
    requests,
    /* The channels of the code to sign the API has keys for: none, as without keys, unless a test sets them. */
    codeChannels: [],
    /* The code the fake «sends» by SMS or email (always the same, so the test can type it). */
    code: '246810',
    /* Makes the link of that signer (or view) token behave as past its deadline. */
    expire(signerToken) { requests.find(item => item.signerToken === signerToken || item.viewToken === signerToken).expired = true; },
    handle(method, path, headers, body) {
      const token = headers['x-sign-token'] ?? '';
      const route = `${method} ${path.slice(SIGN.length)}`;
      if (route === 'POST ') {
        const id = next++;
        requests.push({
          id, signerToken: `SIGNER-${id}`, senderToken: `SENDER-${id}`, status: 'waiting', document: body.document, signed: null,
          documentName: body.document_name, signerName: body.signer_name, senderName: body.sender_name, spot: body.spot, blanks: body.blanks,
          reason: '', sentAt: new Date().toISOString(), answeredAt: null, record: null, clientId: headers['x-client-id'], expired: false,
          events: [event('sent')],
        });
        return json(201, { signer_token: `SIGNER-${id}`, sender_token: `SENDER-${id}`, expires_at: new Date(Date.now() + 30 * 864e5).toISOString() });
      }
      if (route === 'POST /share') { // Solo enviar: only to read and download, 7 days, no sender token in the answer
        const id = next++;
        requests.push({
          id, kind: 'share', viewToken: `VIEW-${id}`, document: body.document, documentName: body.document_name, senderName: body.sender_name,
          clientId: headers['x-client-id'], expired: false,
        });
        return json(201, { token: `VIEW-${id}`, expires_at: new Date(Date.now() + 7 * 864e5).toISOString() });
      }
      if (route === 'POST /phone') { // Tu firma → Móvil: a request for a signature only, no document; it needs the browser's client id
        if (!headers['x-client-id']) return json(422, { detail: 'X-Client-Id' });
        const id = next++;
        requests.push({
          id, kind: 'signature', signerToken: `SIGNER-${id}`, senderToken: `SENDER-${id}`, status: 'waiting', png: null,
          sentAt: new Date().toISOString(), answeredAt: null, clientId: headers['x-client-id'], expired: false,
        });
        return json(201, { signer_token: `SIGNER-${id}`, sender_token: `SENDER-${id}`, expires_at: new Date(Date.now() + 15 * 6e4).toISOString() });
      }
      const forShare = byToken(token, 'viewToken');
      if (route === 'GET /shared') {
        return forShare ? json(200, { document_name: forShare.documentName, sender_name: forShare.senderName, expires_at: new Date(Date.now() + 7 * 864e5).toISOString() }) : notFound();
      }
      if (route === 'GET /shared/document') return forShare ? pdfBytes(forShare.document) : notFound();
      const forSigner = byToken(token, 'signerToken');
      const forSender = byToken(token, 'senderToken');
      // the code to sign (api/sign_requests/code_router.py): channels, the sender asks for one, the signer gets it and types it
      if (route === 'GET /code/channels') return json(200, { channels: store.codeChannels });
      if (route === 'POST /sender/code') {
        if (!forSender) return notFound();
        if (!store.codeChannels.includes(body.channel)) return json(422, { error: 'channel_off' });
        forSender.code = { channel: body.channel, to: body.to, masked: maskOf(body.channel, body.to), code: null, verified: false, tries: 0, events: [] };
        return json(201, { channel: body.channel, to: forSender.code.masked });
      }
      if (route === 'GET /sender/code') {
        if (!forSender) return notFound();
        const code = forSender.code;
        return json(200, code ? { channel: code.channel, to: code.masked, events: code.events } : { channel: null, to: null, events: [] });
      }
      const codeOf = () => forSigner?.code;
      if (route === 'GET /signer/code') return forSigner ? json(200, codeStatus(codeOf())) : notFound();
      if (route === 'POST /signer/code') {
        if (!forSigner || !codeOf()) return notFound();
        const code = codeOf();
        Object.assign(code, { code: store.code, tries: 0 });
        code.events.push({ type: 'code_sent', at: new Date().toISOString(), channel: code.channel, to: code.masked });
        return json(200, { ...codeStatus(code), resend_in: 30 });
      }
      if (route === 'POST /signer/code/verify') {
        if (!forSigner) return notFound();
        const code = codeOf();
        if (!code || code.verified) return json(200, codeStatus(code));
        code.tries += 1;
        if (body.code !== code.code) return json(422, { error: 'wrong_code', left: 5 - code.tries });
        Object.assign(code, { verified: true, code: null });
        code.events.push({ type: 'code_verified', at: new Date().toISOString(), channel: code.channel, to: code.masked });
        return json(200, codeStatus(code));
      }
      if (['GET /signer/document', 'POST /signer/sign', 'POST /signer/decline'].includes(route) && codeOf() && !codeOf().verified) {
        return json(403, { detail: 'Falta el código' });
      }
      if (route === 'GET /signer') {
        if (!forSigner) return notFound();
        if (forSigner.status !== 'waiting') return answered();
        if (forSigner.kind === 'signature') {
          return json(200, { kind: 'signature', status: 'waiting', document_name: '', signer_name: '', sender_name: '', spot: null, blanks: [], expires_at: new Date(Date.now() + 15 * 6e4).toISOString() });
        }
        if (!forSigner.events.some(e => e.type === 'opened')) forSigner.events.push(event('opened', headers)); // only the first time
        return json(200, {
          kind: 'document', status: forSigner.status, document_name: forSigner.documentName, signer_name: forSigner.signerName,
          sender_name: forSigner.senderName, spot: forSigner.spot ?? null, blanks: forSigner.blanks, expires_at: new Date(Date.now() + 30 * 864e5).toISOString(),
        });
      }
      if (route === 'POST /signer/signature') { // the phone gives the signature of a signature-only request
        if (!forSigner || forSigner.kind !== 'signature') return notFound();
        if (forSigner.status !== 'waiting') return answered();
        Object.assign(forSigner, { status: 'signed', png: body.png, answeredAt: new Date().toISOString() });
        return json(200, { signed_at: forSigner.answeredAt });
      }
      if (route === 'GET /signer/document') return forSigner ? (forSigner.status === 'waiting' ? pdfBytes(forSigner.document) : answered()) : notFound();
      if (route === 'POST /signer/sign') {
        if (!forSigner) return notFound();
        if (forSigner.status !== 'waiting') return answered();
        if (body.consent !== true) return json(422, { error: 'consent_required', message: 'consent_required' });
        const at = new Date().toISOString();
        forSigner.events.push(event('consent', headers), event('signed', headers));
        Object.assign(forSigner, {
          status: 'signed', signed: body.document, answeredAt: at,
          record: {
            signer_name: forSigner.signerName, signed_at: at, document_sha256: sha(forSigner.document), signed_sha256: sha(body.document),
            timestamp: null, events: forSigner.events,
          },
        });
        return json(200, { signed_at: at, document_sha256: forSigner.record.document_sha256, signed_sha256: forSigner.record.signed_sha256 });
      }
      if (route === 'POST /signer/decline') {
        if (!forSigner) return notFound();
        if (forSigner.status !== 'waiting') return answered();
        forSigner.events.push(event('declined', headers));
        Object.assign(forSigner, { status: 'declined', reason: body.reason.trim(), answeredAt: new Date().toISOString() });
        return json(200, { declined_at: forSigner.answeredAt });
      }
      if (route === 'POST /sender/signature') { // the computer collects the phone's signature; the request goes with it
        if (!forSender || forSender.kind !== 'signature') return notFound();
        if (forSender.status !== 'signed') return json(409, { error: 'not_signed', message: 'not_signed' });
        requests.splice(requests.indexOf(forSender), 1);
        return json(200, { png: forSender.png });
      }
      if (route === 'GET /sender') {
        if (!forSender) return notFound();
        return json(200, {
          kind: forSender.kind ?? 'document', status: forSender.status, signer_name: forSender.signerName, sent_at: forSender.sentAt, answered_at: forSender.answeredAt,
          reason: forSender.reason, record: forSender.record, expires_at: new Date(Date.now() + 30 * 864e5).toISOString(),
        });
      }
      if (route === 'GET /sender/document') {
        if (!forSender) return notFound();
        return forSender.status === 'signed' ? pdfBytes(forSender.signed) : json(409, { error: 'not_signed', message: 'not_signed' });
      }
      return null;
    },
  };
  return store;
}

/* Fake of the calls the web makes: POST /api/ask, POST /api/convert, POST /api/cert-status (good unless api.replyCertStatus(body) says otherwise), DELETE /api/me and /api/sign-requests.
   api.calls keeps every call (a conversion also keeps the bytes it sent in `raw`);
   api.replyAsk(...) and api.replyConvert(...) queue the next answers; api.signRequests is the state of the sends;
   api.serve(otherPage) lets a second page of the same test (who signs) talk to the same fake. */
export const test = base.extend({
  api: [async ({ page }, use) => {
    const calls = [];
    const unknown = [];
    const queue = [];
    const signRequests = createSignRequests();
    const convertQueue = [];
    let certStatus = { status: 'good', notAfter: '2099-01-01T00:00:00Z' };
    // The field map (#224): by default the API has no model (503) and the web uses its rules. fieldMap(body) answers a map instead.
    let fieldMap = null;
    let fieldAnswer = null;
    const api = {
      calls,
      signRequests,
      replyAsk(...replies) { queue.push(...replies); },
      replyConvert(...replies) { convertQueue.push(...replies); },
      replyCertStatus(body) { certStatus = body; },
      /* fn(body) -> { parties, me, spots } for POST /api/fields/map; fn(body) -> [{ id, value }] for POST /api/fields/answer. */
      replyFieldMap(fn) { fieldMap = fn; },
      replyFieldAnswer(fn) { fieldAnswer = fn; },
      callsTo(method, path) { return calls.filter(call => call.method === method && call.path === path); },
      async serve(other) {
        await other.route(url => url.pathname.startsWith('/api/'), handle);
      },
    };

    async function handle(route) {
      const request = route.request();
      const method = request.method();
      const path = new URL(request.url()).pathname;
      if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
      let body = null;
      try { body = request.postDataJSON(); } catch { body = null; }
      calls.push({ method, path, headers: request.headers(), body, raw: path === '/api/convert' ? request.postDataBuffer() : undefined });
      if (method === 'POST' && path === '/api/ask') {
        const next = queue.shift() ?? answer('Respuesta de prueba');
        if (next.sse) return route.fulfill({ status: 200, headers: CORS, contentType: 'text/event-stream', body: next.sse });
        return route.fulfill({ status: next.status, headers: CORS, contentType: 'application/json', body: JSON.stringify(next.body) });
      }
      if (method === 'POST' && path === '/api/convert') {
        const next = convertQueue.shift() ?? converted();
        if (next.pdf) return route.fulfill({ status: 200, headers: CORS, contentType: 'application/pdf', body: next.pdf });
        return route.fulfill({ status: next.status, headers: CORS, contentType: 'application/json', body: JSON.stringify(next.body) });
      }
      if (method === 'POST' && path === '/api/cert-status') {
        return route.fulfill({ status: 200, headers: CORS, contentType: 'application/json', body: JSON.stringify(certStatus) });
      }
      if (method === 'POST' && path === '/api/fields/map') {
        if (!fieldMap) return route.fulfill(json(503, { detail: 'No se pudo leer el documento' }));
        return route.fulfill(json(200, { map: fieldMap(body), model: 'claude-sonnet-5-5', trace_id: null }));
      }
      if (method === 'POST' && path === '/api/fields/answer') {
        if (!fieldAnswer) return route.fulfill(json(503, { detail: 'No se pudo leer el documento' }));
        return route.fulfill(json(200, { values: fieldAnswer(body), model: 'claude-sonnet-5-5', trace_id: null }));
      }
      if (method === 'DELETE' && path === '/api/me') return route.fulfill({ status: 204, headers: CORS });
      if (path.startsWith(SIGN)) {
        const answered = signRequests.handle(method, path, request.headers(), body);
        if (answered) return route.fulfill(answered);
      }
      unknown.push(`${method} ${path}`);
      return route.fulfill({ status: 404, headers: CORS, contentType: 'application/json', body: '{"detail":"Not Found"}' });
    }

    await api.serve(page);

    await use(api);
    expect(unknown, 'The web called an /api/ route the fake API does not know').toEqual([]);
  }, { auto: true }],
});

export { expect };
