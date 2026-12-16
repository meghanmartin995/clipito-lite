/* Client of /api/sign-requests. Network failures and unexpected codes become results, never exceptions.
   A result is { ok: true, ... } or { ok: false, reason } with reason: not_found, already_answered, not_signed, too_large,
   bad_document, rate_limited, consent_required, unavailable or network. */
const KNOWN = new Set(['not_found', 'already_answered', 'not_signed', 'too_large', 'bad_document', 'rate_limited', 'consent_required']);
const BY_STATUS = { 404: 'not_found', 409: 'already_answered', 413: 'too_large', 422: 'bad_document', 429: 'rate_limited' };
const CHUNK = 0x8000;

export function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += CHUNK) text += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(text);
}

const fail = reason => ({ ok: false, reason });

async function reasonOf(response) {
  let code = '';
  try {
    code = (await response.json())?.error ?? '';
  } catch { /* an answer without a JSON body: the status decides */ }
  if (KNOWN.has(code)) return code;
  return BY_STATUS[response.status] ?? 'unavailable';
}

/* The time stamp of a signature as the page shows it: when and by which authority (the token stays on the server), or null. */
const stampOf = stamp => (stamp ? { time: stamp.time, authority: stamp.authority } : null);

/* The history of a send: each step (sent, opened, consent, signed, declined) with its UTC time, IP and browser. */
const eventsOf = events => (Array.isArray(events) ? events.map(e => ({ type: e.type, at: e.at, ip: e.ip ?? '', userAgent: e.user_agent ?? '' })) : []);

/* The record of a signature as the page uses it. */
const recordOf = record => (record ? {
  signerName: record.signer_name, signedAt: record.signed_at, documentSha256: record.document_sha256, signedSha256: record.signed_sha256,
  timestamp: stampOf(record.timestamp), events: eventsOf(record.events),
} : null);

export function createSignRequestsClient({ baseUrl, fetch, clientId }) {
  const root = `${String(baseUrl).replace(/\/+$/, '')}/api/sign-requests`;

  /* Calls the API; read(body) turns the JSON (or the bytes with binary) of an answer into the result. */
  async function call(path, { method = 'GET', token, owner = false, body, binary = false, read = () => ({}) } = {}) {
    const headers = {};
    if (token) headers['X-Sign-Token'] = token;
    if (owner) headers['X-Client-Id'] = clientId();
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let response;
    try {
      response = await fetch(`${root}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      return fail('network');
    }
    if (!response.ok) return fail(await reasonOf(response));
    try {
      return { ok: true, ...read(binary ? new Uint8Array(await response.arrayBuffer()) : await response.json()) };
    } catch {
      return fail('unavailable');
    }
  }

  const created = body => ({ signerToken: body.signer_token, senderToken: body.sender_token, expiresAt: body.expires_at });

  return {
    /* Who sends: the PDF as it would be downloaded, who signs, where, and the blanks left empty. */
    sendForSignature: ({ document, documentName, signerName, senderName, spot, blanks }) => call('', {
      method: 'POST', owner: true, read: created,
      body: { document: toBase64(document), document_name: documentName, signer_name: signerName, sender_name: senderName, spot, blanks },
    }),
    /* Only to read and download, no signature: the PDF as it would be downloaded and who sends it; the link expires after 7 days. */
    shareDocument: ({ document, documentName, senderName }) => call('/share', {
      method: 'POST', owner: true, read: body => ({ token: body.token, expiresAt: body.expires_at }),
      body: { document: toBase64(document), document_name: documentName, sender_name: senderName },
    }),
    requestPhoneSignature: () => call('/phone', { method: 'POST', owner: true, read: created }),
    findForSender: token => call('/sender', {
      token,
      read: body => ({
        kind: body.kind, status: body.status, signerName: body.signer_name, sentAt: body.sent_at, answeredAt: body.answered_at,
        reason: body.reason ?? '', record: recordOf(body.record), expiresAt: body.expires_at,
      }),
    }),
    findSignedDocument: token => call('/sender/document', { token, binary: true, read: bytes => ({ bytes }) }),
    collectPhoneSignature: token => call('/sender/signature', { method: 'POST', token, read: body => ({ png: body.png }) }),
    /* Who signs. */
    findForSigner: token => call('/signer', {
      token,
      read: body => ({
        kind: body.kind, status: body.status, documentName: body.document_name, signerName: body.signer_name, senderName: body.sender_name ?? '',
        spot: body.spot ?? null, blanks: body.blanks ?? [], expiresAt: body.expires_at,
      }),
    }),
    findDocument: token => call('/signer/document', { token, binary: true, read: bytes => ({ bytes }) }),
    /* Who opens a link to read. */
    findShared: token => call('/shared', {
      token, read: body => ({ documentName: body.document_name, senderName: body.sender_name ?? '', expiresAt: body.expires_at }),
    }),
    findSharedDocument: token => call('/shared/document', { token, binary: true, read: bytes => ({ bytes }) }),
    /* consent: she ticked «Acepto firmar este documento de forma electrónica»; without it the API answers consent_required. */
    signDocument: (token, document, { consent = false } = {}) => call('/signer/sign', {
      method: 'POST', token, body: { document: toBase64(document), consent: consent === true },
      read: body => ({ signedAt: body.signed_at, documentSha256: body.document_sha256, signedSha256: body.signed_sha256 }),
    }),
    givePhoneSignature: (token, png) => call('/signer/signature', { method: 'POST', token, body: { png }, read: body => ({ signedAt: body.signed_at }) }),
    declineToSign: (token, reason) => call('/signer/decline', { method: 'POST', token, body: { reason }, read: body => ({ declinedAt: body.declined_at }) }),
  };
}
