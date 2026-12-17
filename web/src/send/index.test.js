import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { makePdf } from '../test-support/fixtures.js';
import { createSendStore } from './send-store.js';
import { SEND_EN, forgetSends, startSend, startSigning } from './index.js';
import { isApiAwake, markApiAwake, resetApiWake } from '../api-wake.js';

const memoryStorage = () => {
  const data = new Map();
  return { getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k) };
};

let layer;
const modal = html => { layer.innerHTML = `<div class="modal">${html}</div>`; return layer.firstChild; };
const $ = sel => layer.querySelector(sel);
const record = { signerName: 'Laura', signedAt: '2026-12-15T10:00:00Z', documentSha256: 'a'.repeat(64), signedSha256: 'b'.repeat(64) };
const sent = { signerToken: 'SIGNER', senderToken: 'SENDER', signer: 'Laura', sentAt: 1, status: 'waiting', reason: '', record: null };

function setup({ client: clientOverrides = {}, host: hostOverrides = {}, copied = true } = {}) {
  const store = createSendStore({ storage: memoryStorage() });
  const client = {
    sendForSignature: vi.fn(async () => ({ ok: true, signerToken: 'SIGNER', senderToken: 'SENDER', expiresAt: 'e' })),
    findForSender: vi.fn(async () => ({ ok: true, status: 'waiting' })),
    findSignedDocument: vi.fn(),
    codeChannels: vi.fn(async () => ({ ok: false, reason: 'network' })), // a network failure: no code row, and the API is not marked awake
    requireCode: vi.fn(async (token, { channel }) => ({ ok: true, channel, to: '···678' })),
    findCodeRecord: vi.fn(async () => ({ ok: true, channel: 'sms', to: '···678', events: [] })),
    ...clientOverrides,
  };
  const host = {
    fileId: () => 'file-1', isReal: () => true, hasCert: () => false, signed: () => true, docName: () => 'Contrato', senderName: () => ' Ana  Pérez ', lang: () => 'es',
    sentPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])),
    signSites: vi.fn(async () => ({ spots: [{ page: 0, x: 20, y: 80 }, { page: 1, x: 70, y: 82 }], mine: { page: 0, x: 20, y: 80 } })),
    blanks: () => ({ pages: [{ id: 'a:0' }], fills: { 'a:0': [{ kind: 'gap', key: 'name', x: 10, base: 20, w: 50, size: 10, value: '' }] } }),
    pagesKey: () => 'k', contentKey: vi.fn(() => 'content-1'),
    applySigned: vi.fn(async () => true), setTheirs: vi.fn(), toast: vi.fn(), modal, close: () => { layer.innerHTML = ''; }, onError: vi.fn(),
    ...hostOverrides,
  };
  const copy = vi.fn(async () => copied);
  const send = startSend(host, { client, store, origin: () => 'https://lite.clipito.app', copy, pollMs: 20_000, phonePollMs: 2000 });
  return { send, host, client, store, copy };
}

beforeEach(() => {
  layer = document.createElement('div');
  document.body.appendChild(layer);
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  layer.remove();
});

describe('sending', () => {
  test('nothing is uploaded until Copiar enlace is pressed', () => {
    const { send, client, host } = setup();
    send.open('Laura');
    expect($('#sendWho').value).toBe('Laura');
    expect(host.sentPdf).not.toHaveBeenCalled();
    expect(client.sendForSignature).not.toHaveBeenCalled();
  });

  test('uploads the document, the name, the other site and the blanks, then copies and shows the link', async () => {
    const { send, client, store, copy, host } = setup();
    send.open();
    $('#sendWho').value = 'Laura';
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.sendForSignature).toHaveBeenCalledWith({
      document: new Uint8Array([37, 80, 68, 70]), documentName: 'Contrato', signerName: 'Laura', senderName: 'Ana Pérez',
      spot: { page: 2, x: 70, y: 82 }, blanks: [{ page: 1, kind: 'gap', key: 'name', x: 10, y: 20, w: 50, size: 10 }],
    });
    expect(copy).toHaveBeenCalledTimes(1);
    expect(await copy.mock.calls[0][0]).toBe('https://lite.clipito.app/firmar/#SIGNER');
    expect($('#sendLink').value).toBe('https://lite.clipito.app/firmar/#SIGNER');
    expect($('#sendNote').textContent).toContain('Enlace copiado');
    expect(store.find('file-1')).toMatchObject({ signerToken: 'SIGNER', senderToken: 'SENDER', signer: 'Laura', status: 'waiting' });
    expect(host.setTheirs).toHaveBeenCalledWith({ status: 'waiting', name: 'Laura', sentAt: expect.any(Number), reason: '', record: null });
    $('#sendGo').click();
    expect(layer.children).toHaveLength(0);
    send.watch(null);
  });

  test('a blank name sends nothing and goes to the field', async () => {
    const { send, client } = setup();
    send.open();
    $('#sendWho').value = '  ';
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.sendForSignature).not.toHaveBeenCalled();
    expect($('#sendError').hidden).toBe(false);
    expect(document.activeElement).toBe($('#sendWho'));
  });

  test('without the network it says so, stays unsent and lets her try again', async () => {
    const { send, store, client, host } = setup({ client: { sendForSignature: vi.fn(async () => ({ ok: false, reason: 'network' })) } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendError').textContent).toContain('No se ha podido enviar');
    expect($('#sendGo').disabled).toBe(false);
    expect(store.find('file-1')).toBeNull();
    expect(host.setTheirs).not.toHaveBeenCalled();
    client.sendForSignature.mockResolvedValueOnce({ ok: true, signerToken: 'S2', senderToken: 'R2', expiresAt: 'e' });
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.find('file-1').signerToken).toBe('S2');
    send.watch(null);
  });

  test.each([['too_large', '10 MB'], ['rate_limited', 'límite'], ['unavailable', 'no está disponible'], ['bad_document', 'no se puede enviar']])('says why when it is %s', async (reason, text) => {
    const { send } = setup({ client: { sendForSignature: vi.fn(async () => ({ ok: false, reason })) } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendError').textContent).toContain(text);
  });

  test('a document over 10 MB is not even uploaded', async () => {
    const { send, client } = setup({ host: { sentPdf: async () => new Uint8Array(10 * 1024 * 1024 + 1) } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.sendForSignature).not.toHaveBeenCalled();
    expect($('#sendError').textContent).toContain('10 MB');
  });

  test('a document over 10 MB is compressed first, the line says so, and the smaller copy is uploaded', async () => {
    let finish;
    const small = new Uint8Array([37, 80, 68, 70, 1]);
    const shrinkPdf = vi.fn(() => new Promise(resolve => { finish = () => resolve(small); }));
    const { send, client } = setup({ host: { sentPdf: async () => new Uint8Array(10 * 1024 * 1024 + 1), shrinkPdf } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(shrinkPdf).toHaveBeenCalledWith(expect.any(Uint8Array), 10 * 1024 * 1024);
    expect(document.querySelector('.status-text').textContent).toBe('Comprimiendo para enviarlo…');
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.sendForSignature).toHaveBeenCalledWith(expect.objectContaining({ document: small }));
  });

  test('a document still over 10 MB once compressed is not uploaded, and says so in one line', async () => {
    const big = new Uint8Array(10 * 1024 * 1024 + 1);
    const { send, client } = setup({ host: { sentPdf: async () => big, shrinkPdf: vi.fn(async b => b) } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.sendForSignature).not.toHaveBeenCalled();
    expect($('#sendError').textContent).toBe('Pesa más de 10 MB incluso comprimido. Quita algunas páginas.');
  });

  test('the copy starts inside the click, before the upload, and gets the link when the request answers', async () => {
    let answer;
    const { send, copy, client } = setup({ client: { sendForSignature: vi.fn(() => new Promise(resolve => { answer = resolve; })) } });
    send.open('Laura');
    $('#sendGo').click();
    expect(copy).toHaveBeenCalledTimes(1); // synchronously, in the click
    const link = copy.mock.calls[0][0];
    expect(link).toBeInstanceOf(Promise);
    await vi.advanceTimersByTimeAsync(6000);
    expect(client.sendForSignature).toHaveBeenCalled();
    answer({ ok: true, signerToken: 'SIGNER', senderToken: 'SENDER', expiresAt: 'e' });
    expect(await link).toBe('https://lite.clipito.app/firmar/#SIGNER');
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendNote').textContent).toContain('Enlace copiado');
    send.watch(null);
  });

  test('a failed send gives the copy no link', async () => {
    const { send, copy } = setup({ client: { sendForSignature: vi.fn(async () => ({ ok: false, reason: 'network' })) } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(await copy.mock.calls[0][0]).toBeNull();
  });

  test('if the clipboard fails the button is Copiar enlace again and the next click copies the link', async () => {
    const { send, store, copy } = setup({ copied: false });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendGo').textContent).toBe('Copiar enlace');
    expect($('#sendNote').textContent).not.toContain('Cópialo a mano');
    expect($('#sendLink').value).toContain('/firmar/#SIGNER');
    expect($('#sendLinkField').hidden).toBe(false);
    expect(store.find('file-1').status).toBe('waiting');
    copy.mockResolvedValueOnce(true);
    $('#sendGo').click();
    expect(copy).toHaveBeenLastCalledWith('https://lite.clipito.app/firmar/#SIGNER', { field: expect.any(Function) });
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendNote').textContent).toContain('Enlace copiado');
    expect($('#sendGo').textContent).toBe('Listo');
    send.watch(null);
  });

  test('if the second copy fails too the link stays selected to copy by hand', async () => {
    const { send, store, copy } = setup({ copied: false });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(copy).toHaveBeenCalledTimes(2);
    expect($('#sendNote').textContent).toContain('Cópialo a mano');
    expect($('#sendGo').textContent).toBe('Listo');
    expect(document.activeElement).toBe($('#sendLink'));
    $('#sendGo').click();
    expect(layer.children).toHaveLength(0);
    send.watch(null);
  });

  test('a failure while building the PDF is reported and nothing is uploaded', async () => {
    const boom = new Error('boom');
    const { send, client, host } = setup({ host: { sentPdf: async () => { throw boom; } } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.onError).toHaveBeenCalledWith(boom);
    expect(client.sendForSignature).not.toHaveBeenCalled();
  });
});

describe('after sending', () => {
  test('while it waits, Enviar and remind copy the link again', async () => {
    const { send, store, copy, host } = setup();
    store.save('file-1', sent);
    send.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(copy).toHaveBeenCalledWith('https://lite.clipito.app/firmar/#SIGNER');
    expect(host.toast).toHaveBeenCalledWith('Enlace copiado');
    send.remind();
    await vi.advanceTimersByTimeAsync(0);
    expect(copy).toHaveBeenCalledTimes(2);
    expect(layer.children).toHaveLength(0);
  });

  test('if the clipboard does not take it, the link shows with Copiar enlace, which copies it in its own click', async () => {
    const { send, store, copy, host } = setup({ copied: false });
    store.save('file-1', sent);
    send.remind();
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendLink').value).toBe('https://lite.clipito.app/firmar/#SIGNER');
    expect($('#linkNote').hidden).toBe(true);
    expect($('#linkCopy').textContent).toBe('Copiar enlace');
    copy.mockResolvedValueOnce(true);
    $('#linkCopy').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(host.toast).toHaveBeenCalledWith('Enlace copiado');
    expect(layer.children).toHaveLength(0);
  });

  test('with the clipboard broken it asks to copy the link by hand after the second try', async () => {
    const { send, store } = setup({ copied: false });
    store.save('file-1', sent);
    send.open();
    await vi.advanceTimersByTimeAsync(0);
    $('#linkCopy').click();
    await vi.advanceTimersByTimeAsync(0);
    expect($('#linkNote').hidden).toBe(false);
    expect(document.activeElement).toBe($('#sendLink'));
    $('#linkCopy').click();
    expect(layer.children).toHaveLength(0);
  });

  test('the card and the button say how the send is', () => {
    const { send, store } = setup();
    expect(send.statusOf('file-1')).toBe('');
    store.save('file-1', sent);
    expect(send.statusOf('file-1')).toBe('Esperando a Laura');
    const button = document.createElement('button');
    send.paintButton(button);
    expect(button.textContent).toBe('Enviar');
    expect(button.dataset.send).toBe('waiting');
    expect(send.status()).toBe('waiting');
  });

  test('drop forgets the send and restore brings it back', () => {
    const { send, store } = setup();
    store.save('file-1', sent);
    const entry = send.drop('file-1');
    expect(entry.signer).toBe('Laura');
    expect(send.statusOf('file-1')).toBe('');
    send.restore('file-1', entry);
    expect(send.statusOf('file-1')).toBe('Esperando a Laura');
    expect(send.drop('nothing')).toBeNull();
  });

  test('sync puts the stored state in the document', () => {
    const { send, store, host } = setup();
    send.sync();
    expect(host.setTheirs).toHaveBeenLastCalledWith(null);
    store.save('file-1', { ...sent, status: 'declined', reason: 'no' });
    send.sync();
    expect(host.setTheirs).toHaveBeenLastCalledWith({ status: 'declined', name: 'Laura', sentAt: 1, reason: 'no', record: null });
  });
});

describe('the answer', () => {
  test('asks every 20 s while it waits and stops with watch(null)', async () => {
    const { send, store, client } = setup();
    store.save('file-1', sent);
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
    expect(client.findForSender).toHaveBeenCalledWith('SENDER');
    await vi.advanceTimersByTimeAsync(20_000);
    expect(client.findForSender).toHaveBeenCalledTimes(2);
    send.watch(null);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.findForSender).toHaveBeenCalledTimes(2);
  });

  test('does not ask for a file that was not sent or already answered', async () => {
    const { send, store, client } = setup();
    send.watch('file-1');
    store.save('file-2', { ...sent, status: 'signed' });
    send.watch('file-2');
    await vi.advanceTimersByTimeAsync(40_000);
    expect(client.findForSender).not.toHaveBeenCalled();
  });

  test('asks again when the tab comes back', async () => {
    const { send, store, client } = setup();
    store.save('file-1', sent);
    send.watch('file-1', { now: false });
    expect(client.findForSender).not.toHaveBeenCalled();
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
    send.watch(null);
  });

  test('a signature turns her copy into the signed PDF as it was signed, without a record page', async () => {
    const signed = await makePdf({ pages: 2 });
    const { send, store, client, host } = setup({
      client: { findForSender: vi.fn(async () => ({ ok: true, status: 'signed', record })), findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })) },
    });
    store.save('file-1', sent);
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(client.findSignedDocument).toHaveBeenCalledWith('SENDER');
    expect(host.applySigned).toHaveBeenCalledTimes(1);
    const arg = host.applySigned.mock.calls[0][0];
    expect(arg).toMatchObject({ name: 'Laura', record, changed: false });
    expect(arg.bytes).toBe(signed); // the same bytes she signed, so their SHA-256 is the record's
    expect((await PDFDocument.load(arg.bytes)).getPageCount()).toBe(2);
    expect(store.find('file-1')).toMatchObject({ status: 'signed', record });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
  });

  test('says the changes made after sending are not in the signed copy', async () => {
    const signed = await makePdf({ pages: 1 });
    const { send, client, host, store } = setup({ client: { findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })) } });
    send.open();
    $('#sendWho').value = 'Laura';
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    host.contentKey.mockReturnValue('content-2');
    client.findForSender.mockResolvedValue({ ok: true, status: 'signed', record });
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(host.applySigned.mock.calls[0][0].changed).toBe(true);
    expect(store.find('file-1').status).toBe('signed');
  });

  test('the send is already signed when the signed copy is applied, so the bar paints Firmado por', async () => {
    const signed = await makePdf({ pages: 1 });
    const button = document.createElement('button');
    let painted = null;
    const setupResult = setup({
      host: { applySigned: vi.fn(async () => { setupResult.send.paintButton(button); painted = { status: setupResult.send.status(), text: button.textContent }; return true; }) },
      client: { findForSender: vi.fn(async () => ({ ok: true, status: 'signed', record })), findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })) },
    });
    setupResult.store.save('file-1', sent);
    setupResult.send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(painted).toEqual({ status: 'signed', text: 'Firmado por Laura' });
    expect(setupResult.store.find('file-1')).toMatchObject({ status: 'signed', record });
  });

  test('if applying the signed copy fails it stays waiting and asks again', async () => {
    const signed = await makePdf({ pages: 1 });
    const failure = new Error('unreadable');
    const { send, store, host, client } = setup({
      host: { applySigned: vi.fn().mockRejectedValueOnce(failure).mockResolvedValue(true) },
      client: { findForSender: vi.fn(async () => ({ ok: true, status: 'signed', record })), findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })) },
    });
    store.save('file-1', sent);
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(host.onError).toHaveBeenCalledWith(failure);
    expect(store.find('file-1')).toMatchObject({ status: 'waiting', record: null });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(client.findForSender).toHaveBeenCalledTimes(2);
    expect(store.find('file-1').status).toBe('signed');
  });

  test('a send dropped while its signed copy was being applied is not brought back', async () => {
    const signed = await makePdf({ pages: 1 });
    let send;
    const setupResult = setup({
      host: { applySigned: vi.fn(async () => { send.drop('file-1'); return false; }) },
      client: { findForSender: vi.fn(async () => ({ ok: true, status: 'signed', record })), findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })) },
    });
    ({ send } = setupResult);
    setupResult.store.save('file-1', sent);
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(setupResult.store.find('file-1')).toBeNull();
  });

  test('if the file is not applied it stays waiting', async () => {
    const signed = await makePdf({ pages: 1 });
    const { send, store, host } = setup({
      host: { applySigned: vi.fn(async () => false) },
      client: { findForSender: vi.fn(async () => ({ ok: true, status: 'signed', record })), findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })) },
    });
    store.save('file-1', sent);
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(host.applySigned).toHaveBeenCalled();
    expect(store.find('file-1').status).toBe('waiting');
    send.watch(null);
  });

  test('a refusal shows the reason and offers to send again', async () => {
    const { send, store, host } = setup({ client: { findForSender: vi.fn(async () => ({ ok: true, status: 'declined', reason: 'No me cuadra el precio' })) } });
    store.save('file-1', sent);
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(store.find('file-1')).toMatchObject({ status: 'declined', reason: 'No me cuadra el precio' });
    expect(host.toast).toHaveBeenCalledWith('Laura no va a firmar: «No me cuadra el precio»', false, { label: 'Enviar de nuevo', fn: expect.any(Function) });
    host.toast.mock.calls[0][2].fn();
    expect($('#sendWho').value).toBe('Laura');
    expect(host.setTheirs).toHaveBeenLastCalledWith({ status: 'declined', name: 'Laura', sentAt: 1, reason: 'No me cuadra el precio', record: null });
  });

  test('a send that no longer exists is forgotten', async () => {
    const { send, store, host } = setup({ client: { findForSender: vi.fn(async () => ({ ok: false, reason: 'not_found' })) } });
    store.save('file-1', sent);
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(store.find('file-1')).toBeNull();
    expect(host.setTheirs).toHaveBeenLastCalledWith(null);
  });

  test('a failure to ask keeps the send waiting', async () => {
    const { send, store } = setup({ client: { findForSender: vi.fn(async () => ({ ok: false, reason: 'network' })) } });
    store.save('file-1', sent);
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(store.find('file-1').status).toBe('waiting');
    send.watch(null);
  });

  test('a signed file shows the record in a window', () => {
    const { send, store } = setup();
    store.save('file-1', { ...sent, status: 'signed', record });
    send.open();
    expect($('h2').textContent).toBe('Registro de firma');
    expect(layer.textContent).toContain('Laura');
    expect(layer.textContent).toContain('a'.repeat(64));
    expect(layer.textContent).toContain('b'.repeat(64));
    expect(layer.textContent).toContain('Firma electrónica simple');
    expect(layer.textContent).toContain('El registro se guarda aparte del documento firmado.');
    expect(layer.textContent).not.toContain('última página');
    expect($('#recordDownload')).toBeNull(); // without host.save there is nothing to save with
  });

  test('Descargar registro saves the record alone as a PDF with the name of the document', async () => {
    const save = vi.fn();
    const { send, store } = setup({ host: { save } });
    store.save('file-1', { ...sent, status: 'signed', record });
    send.open();
    expect($('#recordDownload').textContent).toBe('Descargar registro');
    $('#recordDownload').click();
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const [blob, filename] = save.mock.calls[0];
    expect(filename).toBe('Contrato (registro de firma).pdf');
    expect(blob.type).toBe('application/pdf');
    const doc = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()));
    expect(doc.getTitle()).toBe('Registro de firma');
    expect(doc.getPageCount()).toBe(1);
  });

  test('the record window shows the time stamp with its time and authority', () => {
    const { send, store } = setup();
    store.save('file-1', { ...sent, status: 'signed', record: { ...record, timestamp: { time: '2026-12-15T10:00:01Z', authority: 'tsa.example.test' } } });
    send.open();
    expect(layer.textContent).toContain('Sello de tiempo RFC 3161 (no cualificado)');
    expect(layer.textContent).toContain('tsa.example.test');
    expect(layer.textContent).not.toContain('Sin sello');
  });

  test('the record window says there is no time stamp', () => {
    const { send, store } = setup();
    store.save('file-1', { ...sent, status: 'signed', record: { ...record, timestamp: null } });
    send.open();
    expect(layer.textContent).toContain('Sello de tiempo RFC 3161 (no cualificado)');
    expect(layer.textContent).toContain('Sin sello: la autoridad de tiempo no respondió');
  });
});

describe('Archivos', () => {
  const waitingTo = (signer, n) => ({ ...sent, signer, senderToken: `SENDER-${n}`, signerToken: `SIGNER-${n}` });
  const filed = (store, ...entries) => entries.forEach(([id, entry]) => store.save(id, entry));

  test('looks at every send that waits, one at a time with a pause between them, and again every 20 s', async () => {
    const { send, store, client } = setup();
    filed(store, ['a', waitingTo('Laura', 1)], ['b', { ...waitingTo('Juan', 2), status: 'signed' }], ['c', waitingTo('Marta', 3)]);
    send.watchFiles(() => ['a', 'b', 'c', 'a', 'none']);
    await vi.advanceTimersByTimeAsync(0);
    expect(client.findForSender.mock.calls).toEqual([['SENDER-1']]);
    await vi.advanceTimersByTimeAsync(999);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(client.findForSender.mock.calls).toEqual([['SENDER-1'], ['SENDER-3']]);
    await vi.advanceTimersByTimeAsync(19_000);
    expect(client.findForSender).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.findForSender).toHaveBeenCalledTimes(4);
    send.watchFiles(null);
  });

  test('a signed send becomes the signed copy of that file, as opening it would, and its card says Firmado', async () => {
    const signed = await makePdf({ pages: 2 });
    const findForSender = vi.fn(async token => (token === 'SENDER-2' ? { ok: true, status: 'signed', record } : { ok: true, status: 'waiting' }));
    const { send, store, client, host } = setup({
      client: { findForSender, findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })) }, host: { fileId: () => 'open-file' },
    });
    filed(store, ['a', waitingTo('Juan', 1)], ['b', waitingTo('Laura', 2)]);
    const onChange = vi.fn(() => send.statusOf('b'));
    send.watchFiles(() => ['a', 'b'], onChange);
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.findSignedDocument).toHaveBeenCalledWith('SENDER-2');
    expect(host.applySigned).toHaveBeenCalledTimes(1);
    const arg = host.applySigned.mock.calls[0][0];
    expect(arg).toMatchObject({ fileId: 'b', name: 'Laura', record, changed: false });
    expect((await PDFDocument.load(arg.bytes)).getPageCount()).toBe(2);
    expect(store.find('b')).toMatchObject({ status: 'signed', record });
    expect(onChange).toHaveBeenCalledWith('b');
    expect(onChange.mock.results[0].value).toBe('Firmado');
    expect(host.toast).not.toHaveBeenCalled();
    expect(host.setTheirs).not.toHaveBeenCalled();
    send.watchFiles(null);
  });

  test('a refusal is kept and its card says No firmado, without a toast', async () => {
    const { send, store, host } = setup({ client: { findForSender: vi.fn(async () => ({ ok: true, status: 'declined', reason: 'No' })) } });
    filed(store, ['b', waitingTo('Laura', 2)]);
    const onChange = vi.fn();
    send.watchFiles(() => ['b'], onChange);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.find('b')).toMatchObject({ status: 'declined', reason: 'No' });
    expect(onChange).toHaveBeenCalledWith('b');
    expect(send.statusOf('b')).toBe('No firmado');
    expect(host.toast).not.toHaveBeenCalled();
  });

  test('the open file refused while in Archivos puts the refusal in its document too', async () => {
    const { send, store, host } = setup({ client: { findForSender: vi.fn(async () => ({ ok: true, status: 'declined', reason: '' })) } });
    filed(store, ['file-1', sent]);
    send.watchFiles(() => ['file-1']);
    await vi.advanceTimersByTimeAsync(0);
    expect(host.setTheirs).toHaveBeenLastCalledWith({ status: 'declined', name: 'Laura', sentAt: 1, reason: '', record: null });
  });

  test('stops by itself once nothing waits', async () => {
    const { send, store, client } = setup({ client: { findForSender: vi.fn(async () => ({ ok: false, reason: 'not_found' })) } });
    filed(store, ['a', waitingTo('Laura', 1)]);
    const onChange = vi.fn();
    send.watchFiles(() => ['a'], onChange);
    await vi.advanceTimersByTimeAsync(0);
    expect(store.find('a')).toBeNull();
    expect(onChange).toHaveBeenCalledWith('a');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
  });

  test('does not start when nothing waits', async () => {
    const { send, store, client } = setup();
    filed(store, ['a', { ...sent, status: 'signed' }]);
    send.watchFiles(() => ['a']);
    send.watchFiles(() => []);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.findForSender).not.toHaveBeenCalled();
  });

  test('stops when Archivos is left, also in the middle of a round', async () => {
    const { send, store, client } = setup();
    filed(store, ['a', waitingTo('Laura', 1)], ['b', waitingTo('Juan', 2)]);
    send.watchFiles(() => ['a', 'b']);
    await vi.advanceTimersByTimeAsync(0);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
    send.watchFiles(null);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
  });

  test('asks no more in a round once the API asks to wait, and tries again in the next one', async () => {
    const findForSender = vi.fn(async () => ({ ok: true, status: 'waiting' })).mockResolvedValueOnce({ ok: false, reason: 'rate_limited' });
    const { send, store } = setup({ client: { findForSender } });
    filed(store, ['a', waitingTo('Laura', 1)], ['b', waitingTo('Juan', 2)]);
    send.watchFiles(() => ['a', 'b']);
    await vi.advanceTimersByTimeAsync(19_999);
    expect(findForSender).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1001);
    expect(findForSender.mock.calls).toEqual([['SENDER-1'], ['SENDER-1'], ['SENDER-2']]);
    send.watchFiles(null);
  });

  test('a round that is still going skips the next one', async () => {
    let answer;
    const findForSender = vi.fn(() => new Promise(done => { answer = done; }));
    const { send, store } = setup({ client: { findForSender } });
    filed(store, ['a', waitingTo('Laura', 1)]);
    send.watchFiles(() => ['a']);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(findForSender).toHaveBeenCalledTimes(1);
    answer({ ok: true, status: 'waiting' });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(findForSender).toHaveBeenCalledTimes(2);
    send.watchFiles(null);
  });

  test('asks again when the tab comes back, and not while it is hidden', async () => {
    const { send, store, client } = setup();
    filed(store, ['a', waitingTo('Laura', 1)]);
    send.watchFiles(() => ['a']);
    await vi.advanceTimersByTimeAsync(0);
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await vi.advanceTimersByTimeAsync(40_000);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
    hidden.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
    expect(client.findForSender).toHaveBeenCalledTimes(2);
    hidden.mockRestore();
    send.watchFiles(null);
  });

  test('the open document and Archivos never ask for the same send at once', async () => {
    let answer;
    const findForSender = vi.fn(() => new Promise(done => { answer = done; }));
    const { send, store } = setup({ client: { findForSender } });
    filed(store, ['file-1', sent]);
    send.watchFiles(() => ['file-1']);
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(findForSender).toHaveBeenCalledTimes(1);
    answer({ ok: true, status: 'waiting' });
    send.watch(null);
    send.watchFiles(null);
  });

  test('a file that is not applied stays waiting and is asked for again', async () => {
    const signed = await makePdf({ pages: 1 });
    const { send, store, host, client } = setup({
      client: { findForSender: vi.fn(async () => ({ ok: true, status: 'signed', record })), findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })) },
      host: { applySigned: vi.fn(async () => false) },
    });
    filed(store, ['a', waitingTo('Laura', 1)]);
    const onChange = vi.fn();
    send.watchFiles(() => ['a'], onChange);
    await vi.advanceTimersByTimeAsync(0);
    expect(host.applySigned).toHaveBeenCalledTimes(1);
    expect(store.find('a').status).toBe('waiting');
    expect(onChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(client.findForSender).toHaveBeenCalledTimes(2);
    send.watchFiles(null);
  });

  test('a failure applying one file is reported and the round goes on', async () => {
    const signed = await makePdf({ pages: 1 });
    const failure = new Error('boom');
    const { send, store, host, client } = setup({
      client: { findForSender: vi.fn(async () => ({ ok: true, status: 'signed', record })), findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })) },
      host: { applySigned: vi.fn(async ({ fileId }) => { if (fileId === 'a') throw failure; return true; }) },
    });
    filed(store, ['a', waitingTo('Laura', 1)], ['b', waitingTo('Juan', 2)]);
    send.watchFiles(() => ['a', 'b']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(host.onError).toHaveBeenCalledWith(failure);
    expect(store.find('a').status).toBe('waiting');
    expect(store.find('b').status).toBe('signed');
    expect(client.findForSender).toHaveBeenCalledTimes(2);
    send.watchFiles(null);
  });
});

describe('the main button', () => {
  test('is Enviar once I signed and the document has another site', async () => {
    const { send, store } = setup();
    expect(send.offersSend()).toBe(false);
    expect(await send.refresh()).toBe(true);
    expect(send.offersSend()).toBe(true);
    expect(send.mainText()).toBe('Enviar');
    expect(await send.refresh()).toBe(false);
    store.save('file-1', { signer: 'Laura', status: 'waiting' });
    expect(send.offersSend()).toBe(false);
    store.save('file-1', { signer: 'Laura', status: 'declined' });
    expect(send.offersSend()).toBe(true);
    expect(send.mainText()).toBe('No firmado · Enviar de nuevo');
  });

  test('is not when I have not signed, and the answer is forgotten', async () => {
    let signed = true;
    const { send } = setup({ host: { signed: () => signed } });
    await send.refresh();
    expect(send.offersSend()).toBe(true);
    signed = false;
    expect(await send.refresh()).toBe(true);
    expect(send.offersSend()).toBe(false);
  });

  test('a failure reading the sites is reported and there is no site', async () => {
    const boom = new Error('x');
    const { send, host } = setup({ host: { signSites: async () => { throw boom; } } });
    expect(await send.refresh()).toBe(false);
    expect(host.onError).toHaveBeenCalledWith(boom);
    expect(send.offersSend()).toBe(false);
  });
});

describe('Olvidar', () => {
  test('forgetSends empties what this browser kept of its sends', () => {
    localStorage.setItem('clipito.sends', JSON.stringify({ f: { status: 'waiting' } }));
    forgetSends();
    expect(localStorage.getItem('clipito.sends')).toBeNull();
  });
});

describe('the tab Móvil', () => {
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
  const phoneClient = overrides => ({
    sendForSignature: vi.fn(),
    requestPhoneSignature: vi.fn(async () => ({ ok: true, signerToken: 'PHONE-SIGNER', senderToken: 'PHONE-SENDER', expiresAt: 'e' })),
    findForSender: vi.fn(async () => ({ ok: true, kind: 'signature', status: 'waiting' })),
    collectPhoneSignature: vi.fn(async () => ({ ok: true, png: PNG })),
    ...overrides,
  });
  const signedOnce = client => client.findForSender.mockResolvedValueOnce({ ok: true, kind: 'signature', status: 'signed' });
  const panel = () => { const el = document.createElement('div'); layer.appendChild(el); return el; };

  test('shows a real QR, uploads no document and keeps the token out of the page', async () => {
    const client = phoneClient();
    const { send, host } = setup({ client });
    const el = panel();
    const tab = send.phoneTab(el, vi.fn());
    expect(el.textContent).toContain('Preparando');
    await vi.advanceTimersByTimeAsync(0);
    expect(client.requestPhoneSignature).toHaveBeenCalledTimes(1);
    expect(client.sendForSignature).not.toHaveBeenCalled();
    expect(host.sentPdf).not.toHaveBeenCalled();
    expect(el.querySelector('#phoneQr svg path').getAttribute('d').length).toBeGreaterThan(500);
    expect(el.textContent).toContain('Esperando a tu móvil');
    expect(el.innerHTML).not.toContain('PHONE-SIGNER');
    expect(el.innerHTML).not.toContain('PHONE-SENDER');
    tab.stop();
  });

  test('asks for the state every 2 s and collects the signature only once it is signed, as an image address', async () => {
    const client = phoneClient();
    const { send } = setup({ client });
    const onSignature = vi.fn();
    send.phoneTab(panel(), onSignature);
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    // while the phone has not signed, only the state is asked: it answers without an error
    expect(client.findForSender).toHaveBeenCalledTimes(2);
    expect(client.findForSender).toHaveBeenCalledWith('PHONE-SENDER');
    expect(client.collectPhoneSignature).not.toHaveBeenCalled();
    expect(onSignature).not.toHaveBeenCalled();
    signedOnce(client);
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.collectPhoneSignature).toHaveBeenCalledTimes(1);
    expect(client.collectPhoneSignature).toHaveBeenCalledWith('PHONE-SENDER');
    expect(onSignature).toHaveBeenCalledWith(`data:image/png;base64,${PNG}`);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(client.findForSender).toHaveBeenCalledTimes(3);
    expect(client.collectPhoneSignature).toHaveBeenCalledTimes(1);
  });

  test('stops asking when the tab is closed or its element leaves the page', async () => {
    const client = phoneClient();
    const { send } = setup({ client });
    const first = panel();
    const tab = send.phoneTab(first, vi.fn());
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
    tab.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(client.findForSender).toHaveBeenCalledTimes(1);
    const second = panel();
    send.phoneTab(second, vi.fn());
    await vi.advanceTimersByTimeAsync(2000);
    second.remove();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(client.findForSender).toHaveBeenCalledTimes(2);
    expect(client.collectPhoneSignature).not.toHaveBeenCalled();
  });

  test('keeps asking through a network failure and says when the code expired', async () => {
    const client = phoneClient();
    const { send } = setup({ client });
    const el = panel();
    send.phoneTab(el, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    client.findForSender.mockResolvedValueOnce({ ok: false, reason: 'network' });
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(client.findForSender).toHaveBeenCalledTimes(2);
    client.findForSender.mockResolvedValueOnce({ ok: false, reason: 'not_found' });
    await vi.advanceTimersByTimeAsync(2000);
    expect(el.querySelector('[role="alert"]').textContent).toContain('caducado');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(client.findForSender).toHaveBeenCalledTimes(3);
    expect(client.collectPhoneSignature).not.toHaveBeenCalled();
    el.querySelector('#phoneRetry').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.requestPhoneSignature).toHaveBeenCalledTimes(2);
    expect(el.querySelector('#phoneQr')).not.toBeNull();
  });

  test('a signature that is gone when it is collected says the code expired', async () => {
    const client = phoneClient({ collectPhoneSignature: vi.fn(async () => ({ ok: false, reason: 'not_found' })) });
    const { send } = setup({ client });
    const el = panel();
    signedOnce(client);
    send.phoneTab(el, vi.fn());
    await vi.advanceTimersByTimeAsync(2000);
    expect(el.querySelector('[role="alert"]').textContent).toContain('caducado');
  });

  test('a failure creating the request offers to try again', async () => {
    const client = phoneClient({ requestPhoneSignature: vi.fn(async () => ({ ok: false, reason: 'rate_limited' })) });
    const { send } = setup({ client });
    const el = panel();
    send.phoneTab(el, vi.fn());
    await vi.advanceTimersByTimeAsync(0);
    expect(el.querySelector('[role="alert"]').textContent).toContain('límite');
    expect(el.querySelector('#phoneQr')).toBeNull();
    expect(client.collectPhoneSignature).not.toHaveBeenCalled();
  });

  test('a signature that is not a PNG is not used', async () => {
    const client = phoneClient({ collectPhoneSignature: vi.fn(async () => ({ ok: true, png: btoa('<svg onload=x>') })) });
    const { send } = setup({ client });
    const onSignature = vi.fn();
    const el = panel();
    signedOnce(client);
    send.phoneTab(el, onSignature);
    await vi.advanceTimersByTimeAsync(2000);
    expect(onSignature).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]').textContent).toContain('no se puede usar');
  });
});

describe('the certificate goes last', () => {
  test('with the document signed with a certificate, Enviar is blocked and nothing is called', () => {
    const { send, client } = setup({ host: { hasCert: () => true } });
    expect(send.blockedByCertificate()).toBe(true);
    expect(client.sendForSignature).not.toHaveBeenCalled();
  });

  test('without a certificate, or with the send already made, it is not blocked', () => {
    expect(setup().send.blockedByCertificate()).toBe(false);
    const { send, store } = setup({ host: { hasCert: () => true } });
    store.save('file-1', sent);
    expect(send.blockedByCertificate()).toBe(false);
  });
});

describe('while the API wakes', () => {
  const SENT = { ok: true, signerToken: 'SIGNER', senderToken: 'SENDER', expiresAt: 'e' };
  const CODE = { ok: true, signerToken: 'PHONE-SIGNER', senderToken: 'PHONE-SENDER', expiresAt: 'e' };
  const slow = result => vi.fn(() => new Promise(resolve => setTimeout(() => resolve(result), 6000)));
  const phoneClient = () => ({ sendForSignature: vi.fn(), requestPhoneSignature: slow(CODE), collectPhoneSignature: vi.fn(async () => ({ ok: false, reason: 'not_signed' })) });
  const panel = () => { const el = document.createElement('div'); layer.appendChild(el); return el; };
  beforeEach(() => resetApiWake());

  test('Enviando… becomes «Despertando…» after 4 s while the API has not answered, then the link comes as usual', async () => {
    const { send } = setup({ client: { sendForSignature: slow(SENT) } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(3900);
    expect($('#sendGo').textContent).toBe('Enviando…');
    await vi.advanceTimersByTimeAsync(200);
    expect($('#sendGo').textContent).toBe('Despertando…');
    expect(SEND_EN['Despertando…']).toBe('Waking up…');
    await vi.advanceTimersByTimeAsync(2000);
    expect($('#sendGo').textContent).toBe('Listo');
    expect($('#sendLink').value).toBe('https://lite.clipito.app/firmar/#SIGNER');
    expect(isApiAwake()).toBe(true);
    send.watch(null);
  });

  test('stays on Enviando… when the API already answered on this page', async () => {
    markApiAwake();
    const { send } = setup({ client: { sendForSignature: slow(SENT) } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(5000);
    expect($('#sendGo').textContent).toBe('Enviando…');
    await vi.advanceTimersByTimeAsync(1000);
    expect($('#sendGo').textContent).toBe('Listo');
    send.watch(null);
  });

  test('a network failure leaves the API unknown; any other answer, even an error, marks it awake', async () => {
    const { send, client } = setup({ client: { sendForSignature: vi.fn(async () => ({ ok: false, reason: 'network' })) } });
    send.open('Laura');
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(isApiAwake()).toBe(false);
    client.sendForSignature.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendGo').textContent).toBe('Copiar enlace');
    expect(isApiAwake()).toBe(true);
  });

  test('the tab Móvil says «Despertando…» after 4 s while the code is made, then shows the QR', async () => {
    const { send } = setup({ client: phoneClient() });
    const el = panel();
    const tab = send.phoneTab(el, vi.fn());
    await vi.advanceTimersByTimeAsync(3900);
    expect(el.textContent).toBe('Preparando el código…');
    await vi.advanceTimersByTimeAsync(200);
    expect(el.textContent).toBe('Despertando…');
    await vi.advanceTimersByTimeAsync(2000);
    expect(el.textContent).toContain('Esperando a tu móvil');
    expect(isApiAwake()).toBe(true);
    tab.stop();
  });

  test('the tab Móvil keeps «Preparando el código…» when the API is awake', async () => {
    markApiAwake();
    const { send } = setup({ client: phoneClient() });
    const el = panel();
    const tab = send.phoneTab(el, vi.fn());
    await vi.advanceTimersByTimeAsync(5000);
    expect(el.textContent).toBe('Preparando el código…');
    await vi.advanceTimersByTimeAsync(1000);
    expect(el.textContent).toContain('Esperando a tu móvil');
    tab.stop();
  });
});

describe('Solo enviar', () => {
  const shared = (extra = {}) => ({ ok: true, token: 'VIEW', expiresAt: '2099-01-01T00:00:00Z', ...extra });
  const noOtherSite = { signSites: vi.fn(async () => ({ spots: [{ page: 0, x: 20, y: 80 }], mine: { page: 0, x: 20, y: 80 } })) };
  const mode = () => layer.querySelector('.sd-seg [aria-checked="true"]')?.textContent;

  test('the window has the two ways and opens on «Para que firme» when the document has a site for someone else', async () => {
    const { send } = setup();
    send.open('Laura');
    expect([...layer.querySelectorAll('.sd-seg [role="radio"]')].map(b => b.textContent)).toEqual(['Para que firme', 'Solo enviar']);
    await vi.advanceTimersByTimeAsync(0);
    expect(mode()).toBe('Para que firme');
    expect(layer.querySelector('label[for="sendWho"]').textContent).toBe('Quién firma');
  });

  test('without a site for someone else it still opens on «Para que firme»; «Solo enviar» is one tap away', async () => {
    const { send } = setup({ host: noOtherSite });
    send.open('Laura');
    await vi.advanceTimersByTimeAsync(0);
    expect(mode()).toBe('Para que firme');
    layer.querySelector('[data-mode="share"]').click();
    expect(layer.querySelector('label[for="sendWho"]').textContent).toBe('Para quién');
    expect($('#sendNote').textContent).toContain('7 días');
  });

  test('the action send asks for a signature: «Para que firme» even without a site for someone else', async () => {
    const signSites = vi.fn(async () => ({ spots: [], mine: null }));
    const { send } = setup({ host: { signSites } });
    send.open('Lucía', 'sign');
    await vi.advanceTimersByTimeAsync(0);
    expect(mode()).toBe('Para que firme');
    expect(signSites).not.toHaveBeenCalled();
  });

  test('once the site is known (the main button looked) the window opens on the right way at once', async () => {
    const { send } = setup({ host: noOtherSite });
    await send.refresh();
    send.open('Laura');
    expect(mode()).toBe('Para que firme');
  });

  test('a choice she made is kept when the site is known later', async () => {
    const { send } = setup({ host: noOtherSite });
    send.open('Laura');
    layer.querySelector('[data-mode="sign"]').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(mode()).toBe('Para que firme');
  });

  test('uploads only the PDF, its name and who sends it, copies the /ver/ link and nothing is watched', async () => {
    const { send, client, store, copy, host } = setup({ client: { shareDocument: vi.fn(async () => shared()) } });
    send.open('Laura');
    layer.querySelector('[data-mode="share"]').click();
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.shareDocument).toHaveBeenCalledWith({ document: new Uint8Array([37, 80, 68, 70]), documentName: 'Contrato', senderName: 'Ana Pérez' });
    expect(client.sendForSignature).not.toHaveBeenCalled();
    expect(await copy.mock.calls[0][0]).toBe('https://lite.clipito.app/ver/#VIEW');
    expect($('#sendLink').value).toBe('https://lite.clipito.app/ver/#VIEW');
    expect(layer.querySelector('label[for="sendLink"]').textContent).toBe('Enlace para ver');
    expect($('#sendNote').textContent).toBe('Enlace copiado. Caduca en 7 días.');
    expect(store.find('file-1')).toMatchObject({ viewToken: 'VIEW', signer: 'Laura', status: 'shared', expiresAt: '2099-01-01T00:00:00Z' });
    expect(host.setTheirs).toHaveBeenLastCalledWith(null);
    expect(send.statusOf('file-1')).toBe('Enviado a Laura');
    expect(send.mainText()).toBe('Enviar');
    // nothing to look at: no polling for the open file or for Archivos
    send.watch('file-1');
    send.watchFiles(() => ['file-1']);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(client.findForSender).not.toHaveBeenCalled();
  });

  test('a name is needed, as for a signature', async () => {
    const { send, client } = setup({ client: { shareDocument: vi.fn(async () => shared()) } });
    send.open();
    layer.querySelector('[data-mode="share"]').click();
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.shareDocument).not.toHaveBeenCalled();
    expect($('#sendError').textContent).toBe('Escribe para quién es');
  });

  test.each([['too_large', '10 MB'], ['rate_limited', 'límite'], ['network', 'No se ha podido enviar']])('says why when it is %s, and nothing is kept', async (reason, text) => {
    const { send, store } = setup({ client: { shareDocument: vi.fn(async () => ({ ok: false, reason })) } });
    send.open('Laura');
    layer.querySelector('[data-mode="share"]').click();
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendError').textContent).toContain(text);
    expect(store.find('file-1')).toBeNull();
  });

  test('after the send the other way can still be picked: it starts again, unsent', async () => {
    const { send } = setup({ client: { shareDocument: vi.fn(async () => shared()) } });
    send.open('Laura');
    layer.querySelector('[data-mode="share"]').click();
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendLink').value).not.toBe('');
    layer.querySelector('[data-mode="sign"]').click();
    expect(mode()).toBe('Para que firme');
    expect($('#sendLink').value).toBe('');
    expect($('#sendWho').readOnly).toBe(false);
    expect($('#sendGo').textContent).toBe('Copiar enlace');
  });

  test('a document shared before opens the window again, so it can also be sent to sign', async () => {
    const { send, store } = setup();
    store.save('file-1', { viewToken: 'VIEW', signer: 'Laura', sentAt: 1, status: 'shared', expiresAt: '2099-01-01T00:00:00Z' });
    send.open();
    expect($('#sendWho').value).toBe('Laura');
    expect(layer.querySelector('.sd-seg')).not.toBeNull();
  });

  test('a document signed with a certificate can only be shared: «Para que firme» shows off, with why', async () => {
    const { send } = setup({ host: { hasCert: () => true } });
    expect(send.blockedByCertificate()).toBe(true);
    send.open('Laura');
    const sign = layer.querySelector('[data-mode="sign"]');
    expect(sign.disabled).toBe(true);
    expect(sign.title).toMatch(/firma digital/);
    sign.click();
    expect(mode()).toBe('Solo enviar');
    expect(layer.querySelector('h2').textContent).toBe('Enviar');
    expect(layer.querySelector('label[for="sendWho"]').textContent).toBe('Para quién');
  });

  test('arrows move between the two ways', async () => {
    const { send } = setup();
    send.open('Laura');
    await vi.advanceTimersByTimeAsync(0);
    layer.querySelector('[data-mode="sign"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(mode()).toBe('Solo enviar');
  });
});

describe('a signing link opened in the app on a computer', () => {
  const client = (info = {}) => ({
    findForSigner: vi.fn(async () => ({ ok: true, kind: 'document', status: 'waiting', senderName: 'Ana', spot: { page: 1, x: 70, y: 82 }, ...info })),
    findDocument: vi.fn(async () => ({ ok: true, bytes: new Uint8Array([1]) })),
    signDocument: vi.fn(async () => ({ ok: true })),
    declineToSign: vi.fn(async () => ({ ok: true })),
  });

  test('loads what the request says and the document, with the same calls as /firmar/', async () => {
    const c = client();
    const got = await startSigning('TOK', { client: c }).load();
    expect(got).toMatchObject({ ok: true, info: { senderName: 'Ana' }, bytes: new Uint8Array([1]) });
    expect(c.findForSigner).toHaveBeenCalledWith('TOK');
    expect(c.findDocument).toHaveBeenCalledWith('TOK');
  });

  test('an answered request or a phone pad does not open', async () => {
    expect(await startSigning('T', { client: client({ status: 'signed' }) }).load()).toEqual({ ok: false, reason: 'already_answered' });
    expect(await startSigning('T', { client: client({ kind: 'signature' }) }).load()).toEqual({ ok: false, reason: 'not_found' });
  });

  test('signs with the bytes and declines with the reason cleaned', async () => {
    const c = client();
    const signing = startSigning('TOK', { client: c });
    await signing.sign(new Uint8Array([9]), { consent: true });
    expect(c.signDocument).toHaveBeenCalledWith('TOK', new Uint8Array([9]), { consent: true });
    await signing.sign(new Uint8Array([9]));
    expect(c.signDocument).toHaveBeenLastCalledWith('TOK', new Uint8Array([9]), { consent: false });
    await signing.decline('  No me cuadra  ');
    expect(c.declineToSign).toHaveBeenCalledWith('TOK', 'No me cuadra');
  });

  test('without a page to read, her signature keeps the size it has on /firmar/', async () => {
    const signing = startSigning('TOK', { client: client() });
    const png = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACgAAAAQCAYAAABQrvyxAAAAEklEQVR42mNgGAWjYBSMgsEEAAAIEAABVhXvXAAAAABJRU5ErkJggg==', 'base64'));
    const item = await signing.signatureItem([], { page: 1, x: 50, y: 80 }, png);
    expect(item).toMatchObject({ kind: 'image', png, x: 0.5, y: 0.8 });
  });
});

describe('the code to sign', () => {
  const withChannels = (channels, extra = {}) => setup({ client: { codeChannels: vi.fn(async () => ({ ok: true, channels })), ...extra } });

  test('without channels the code row shows and can be ticked, but no code is asked for', async () => {
    const { send } = setup();
    send.open('Laura');
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendCode').hidden).toBe(false);
    expect($('#sendCode input[type="checkbox"]').disabled).toBe(false);
  });

  test('with channels: one row, off by default, with a tip that says when to use it; only for Para que firme', async () => {
    const { send } = withChannels(['sms', 'email']);
    send.open('Laura');
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendCode').hidden).toBe(false);
    expect($('#sendCode').textContent).toContain('Pedir un código para firmar');
    expect($('#sendCodeOn').checked).toBe(false);
    expect($('#sendCodeField').hidden).toBe(true);
    $('#sendCodeTip').click();
    expect($('#sendCodeTipText').hidden).toBe(false);
    expect($('#sendCodeTipText').textContent).toBe('Úsalo en contratos o documentos importantes: confirma que firma quien dice ser. La persona recibe un código por SMS o correo.');
    $('#sendCodeOn').click();
    expect($('#sendCodeField').hidden).toBe(false);
    expect($('label[for="sendCodeTo"]').textContent).toBe('Móvil o correo');
    layer.querySelector('[data-mode="share"]').click();
    expect($('#sendCode').hidden).toBe(true);
    expect($('#sendCodeField').hidden).toBe(true);
  });

  test('a wrong number sends nothing', async () => {
    const { send, client } = withChannels(['sms']);
    send.open('Laura');
    await vi.advanceTimersByTimeAsync(0);
    expect($('label[for="sendCodeTo"]').textContent).toBe('Móvil');
    $('#sendCodeOn').click();
    $('#sendCodeTo').value = '912 345 678';
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.sendForSignature).not.toHaveBeenCalled();
    expect($('#sendError').textContent).toBe('Revisa el móvil o el correo.');
  });

  test('with a mobile, the request asks for the code and the send remembers where it went', async () => {
    const { send, client, store } = withChannels(['sms', 'email']);
    send.open('Laura');
    await vi.advanceTimersByTimeAsync(0);
    $('#sendCodeOn').click();
    $('#sendCodeTo').value = '612 345 678';
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.requireCode).toHaveBeenCalledWith('SENDER', { channel: 'sms', to: '+34612345678' });
    expect(store.find('file-1')).toMatchObject({ status: 'waiting', code: { channel: 'sms', to: '···678' } });
    expect($('#sendLink').value).toBe('https://lite.clipito.app/firmar/#SIGNER');
    expect($('#sendCodeOn').disabled).toBe(true);
    send.watch(null);
  });

  test('if the API does not take the code, nothing is kept and she can try again', async () => {
    const { send, store } = withChannels(['email'], { requireCode: vi.fn(async () => ({ ok: false, reason: 'bad_destination' })) });
    send.open('Laura');
    await vi.advanceTimersByTimeAsync(0);
    $('#sendCodeOn').click();
    $('#sendCodeTo').value = 'laura@example.com';
    $('#sendGo').click();
    await vi.advanceTimersByTimeAsync(0);
    expect($('#sendError').textContent).toBe('Revisa el móvil o el correo.');
    expect(store.find('file-1')).toBeNull();
  });

  test('the record of a signature with a code has its events', async () => {
    const signed = await makePdf({ pages: 1 });
    const events = [
      { type: 'code_sent', at: '2026-12-16T10:00:00+00:00', channel: 'sms', to: '···678' },
      { type: 'code_verified', at: '2026-12-16T10:01:00+00:00', channel: 'sms', to: '···678' },
    ];
    const { send, store, client } = setup({
      client: {
        findForSender: vi.fn(async () => ({ ok: true, status: 'signed', record })),
        findSignedDocument: vi.fn(async () => ({ ok: true, bytes: signed })),
        findCodeRecord: vi.fn(async () => ({ ok: true, channel: 'sms', to: '···678', events })),
      },
    });
    store.save('file-1', { ...sent, code: { channel: 'sms', to: '···678' } });
    send.watch('file-1');
    await vi.advanceTimersByTimeAsync(0);
    expect(client.findCodeRecord).toHaveBeenCalledWith('SENDER');
    expect(store.find('file-1').record.code).toEqual(events);
    send.open();
    expect($('.sd-record').textContent).toContain('Código enviado');
    expect($('.sd-record').textContent).toContain('Código verificado');
    expect($('.sd-record').textContent).toContain('SMS a ···678');
  });
});
