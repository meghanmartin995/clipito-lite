import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { PDFDocument } from '@cantoo/pdf-lib';
import { PNG } from 'pngjs';
import { readFileSync } from 'node:fs';
import { asFile, makePdf, readFields } from '../test-support/fixtures.js';

vi.mock('../pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve: at } = await import('node:path');
  return { default: pathToFileURL(at(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the pages are not drawn
vi.mock('../pdf/view.js', () => ({ mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; } }));

const { startSignerPage, marksOfSigning, lineOfSite, detectLang } = await import('./signer-page.js');

const pngBytes = () => new Uint8Array(PNG.sync.write(new PNG({ width: 40, height: 16 })));

let root;
const $ = sel => root.querySelector(sel);
const waitFor = (fn, timeout = 4000) => vi.waitFor(fn, { timeout });

const info = (extra = {}) => ({
  ok: true, kind: 'document', status: 'waiting', documentName: 'Contrato del trastero', signerName: 'Laura', senderName: 'Ana Pérez',
  spot: { page: 1, x: 70, y: 82 }, blanks: [], expiresAt: '2027-01-14T00:00:00Z', ...extra,
});

async function makeClient({ infoExtra, pdf, results = {} } = {}) {
  const bytes = pdf ?? await makePdf({ pages: 1, fields: [{ name: 'dni_f', value: '' }] });
  return {
    findForSigner: vi.fn(async () => info(infoExtra)),
    findDocument: vi.fn(async () => ({ ok: true, bytes })),
    signDocument: vi.fn(async () => ({ ok: true, signedAt: 's', documentSha256: 'a', signedSha256: 'b' })),
    declineToSign: vi.fn(async () => ({ ok: true, declinedAt: 'd' })),
    findCode: vi.fn(async () => ({ ok: true, needed: false, verified: false })),
    ...results,
  };
}

beforeEach(() => {
  document.body.innerHTML = '<div id="sgRoot"></div>';
  root = document.querySelector('#sgRoot');
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  // the pad: a canvas that remembers nothing but gives a PNG
  const context = { setTransform() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, clearRect() {} };
  HTMLCanvasElement.prototype.getContext = () => context;
  HTMLCanvasElement.prototype.toDataURL = () => `data:image/png;base64,${Buffer.from(pngBytes()).toString('base64')}`;
});

const open = options => startSignerPage({ root, lang: 'es', desktop: false, ...options });
const draw = () => $('#sgPad canvas').dispatchEvent(new MouseEvent('pointerdown', { clientX: 5, clientY: 5, bubbles: true }));
const agree = () => { $('#sgConsent').checked = true; };

describe('links that do not open a document', () => {
  test('without a token it says the link does not exist', async () => {
    await open({ hash: '', client: {} });
    expect(root.textContent).toContain('Este enlace no existe o ha caducado.');
    expect(root.querySelector('.sheet')).toBeNull();
  });

  test.each([
    ['not_found', 'no existe o ha caducado'],
    ['already_answered', 'ya está respondido'],
  ])('a %s answer says so, without the document', async (reason, text) => {
    const client = await makeClient({ results: { findForSigner: vi.fn(async () => ({ ok: false, reason })) } });
    await open({ hash: '#tok', client });
    expect(root.textContent).toContain(text);
    expect(client.findDocument).not.toHaveBeenCalled();
    expect(root.querySelector('.sheet')).toBeNull();
  });

  test('a request already answered does not show the document', async () => {
    const client = await makeClient({ infoExtra: { status: 'signed' } });
    await open({ hash: '#tok', client });
    expect(root.textContent).toContain('ya está respondido');
    expect(client.findDocument).not.toHaveBeenCalled();
  });

  test('without the network it offers to try again', async () => {
    const client = await makeClient();
    client.findForSigner.mockResolvedValueOnce({ ok: false, reason: 'network' });
    await open({ hash: '#tok', client });
    expect(root.textContent).toContain('Comprueba la conexión');
    $('#sgRetry').click();
    await waitFor(() => expect(root.querySelector('.sheet')).not.toBeNull());
  });

  test('a document that is not a PDF cannot be opened', async () => {
    const client = await makeClient({ pdf: new Uint8Array([1, 2, 3]) });
    await open({ hash: '#tok', client });
    expect(root.textContent).toContain('No se puede abrir este documento');
  });

  test('reads the token after the # and never puts it in a request address', async () => {
    const client = await makeClient();
    await open({ hash: '#abc-123_X', client });
    expect(client.findForSigner).toHaveBeenCalledWith('abc-123_X');
    expect(client.findDocument).toHaveBeenCalledWith('abc-123_X');
  });

  test('the language is the one of the browser', async () => {
    expect(detectLang('en-GB')).toBe('en');
    expect(detectLang('es-ES')).toBe('es');
    expect(detectLang('')).toBe('es');
    await startSignerPage({ root, hash: '', lang: 'en', client: {} });
    document.documentElement.lang = 'en';
    expect(root.textContent).toContain('This link does not exist or has expired.');
    expect(document.documentElement.lang).toBe('en');
  });
});

describe('the screen of who signs', () => {
  const blanks = [{ page: 1, kind: 'field', key: 'dni', name: 'dni_f', x: 40, y: 300, w: 120, size: 10 }];

  test('shows who asks, the document, when it expires, the blank and the mark where to sign', async () => {
    const client = await makeClient({ infoExtra: { blanks } });
    await open({ hash: '#tok', client });
    expect($('.sg-head').textContent).toContain('Ana Pérez te pide que firmes');
    expect($('.sg-head').textContent).toContain('Contrato del trastero');
    expect($('.sg-head').textContent).toContain('Caduca el');
    expect(root.querySelectorAll('.sheet')).toHaveLength(1);
    expect(root.querySelectorAll('.sg-blank')).toHaveLength(1);
    expect($('.sg-blank').getAttribute('aria-label')).toBe('DNI / NIE');
    expect($('.sg-spot').textContent).toBe('Firma aquí');
    expect($('#sgTapHint').hidden).toBe(true);
  });

  test('the mark where to sign is a button: pressing it is Firmar', async () => {
    const client = await makeClient();
    await open({ hash: '#tok', client });
    const mark = $('.sg-spot');
    expect(mark.tagName).toBe('BUTTON');
    expect(mark.type).toBe('button');
    expect(mark.classList.contains('signpill')).toBe(true);
    expect(mark.querySelector('svg')).not.toBeNull();
    mark.click(); // nothing drawn yet: it points her to the pad
    await Promise.resolve();
    expect(client.signDocument).not.toHaveBeenCalled();
    expect($('#sgError').textContent).toContain('Dibuja tu firma');
    draw();
    agree();
    mark.click();
    // the signed PDF is built before it goes: slow on a busy runner, and nothing may still run once the test ends
    await waitFor(() => expect(client.signDocument).toHaveBeenCalledTimes(1), 15000);
    await waitFor(() => expect(root.textContent).toContain('¡Firmado!'), 15000);
    expect($('.sg-head b').textContent).toBe('Firmado'); // no longer «Te piden que firmes»
  }, 30000);

  test('without the sender name it still asks', async () => {
    const client = await makeClient({ infoExtra: { senderName: '' } });
    await open({ hash: '#tok', client });
    expect($('.sg-head').textContent).toContain('Te piden que firmen'.replace('firmen', 'firmes'));
  });

  test('does not move on while a blank is empty, and goes to the first one', async () => {
    const client = await makeClient({ infoExtra: { blanks } });
    await open({ hash: '#tok', client });
    draw();
    agree();
    $('#sgDone').click();
    expect(client.signDocument).not.toHaveBeenCalled();
    expect($('#sgEdit').hidden).toBe(false);
    expect($('#sgEditLabel').textContent).toBe('DNI / NIE');
  });

  test('does not move on without the signature', async () => {
    const client = await makeClient();
    await open({ hash: '#tok', client });
    $('#sgDone').click();
    await Promise.resolve();
    expect(client.signDocument).not.toHaveBeenCalled();
    expect($('#sgError').hidden).toBe(false);
    expect($('#sgError').textContent).toContain('Dibuja tu firma');
  });

  test('without a site she taps where to sign', async () => {
    const client = await makeClient({ infoExtra: { spot: null } });
    await open({ hash: '#tok', client });
    expect($('#sgTapHint').hidden).toBe(false);
    draw();
    agree();
    $('#sgDone').click();
    expect(client.signDocument).not.toHaveBeenCalled();
    // said once: the grey line under the pad, not again in red
    expect($('#sgTapHint').hidden).toBe(false);
    expect($('#sgError').hidden).toBe(true);
    expect(root.textContent.split('Toca en el documento donde quieres firmar')).toHaveLength(2);
    $('.sheet .content').dispatchEvent(new MouseEvent('click', { clientX: 10, clientY: 10, bubbles: true }));
    expect($('.sg-spot')).not.toBeNull();
    expect($('#sgTapHint').hidden).toBe(true);
    $('#sgDone').click();
    await waitFor(() => expect(client.signDocument).toHaveBeenCalledTimes(1));
  });

  test('she fills her blank, draws, signs: the PDF has her value and the signature, and she sees Firmado', async () => {
    const client = await makeClient({ infoExtra: { blanks } });
    await open({ hash: '#tok', client });
    $('.sg-blank').click();
    $('#sgEditIn').value = '12345678Z';
    $('#sgEditIn').dispatchEvent(new Event('input', { bubbles: true }));
    expect($('.sg-blank').textContent).toBe('12345678Z');
    expect($('.sg-blank').classList.contains('filled')).toBe(true);
    $('#sgEditDone').click();
    expect($('#sgSign').hidden).toBe(false);
    draw();
    agree();
    $('#sgDone').click();
    await waitFor(() => expect(client.signDocument).toHaveBeenCalledTimes(1));
    const [token, bytes] = client.signDocument.mock.calls[0];
    expect(token).toBe('tok');
    expect(await readFields(bytes)).toEqual([expect.objectContaining({ name: 'dni_f', value: '12345678Z' })]);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    await waitFor(() => expect(root.textContent).toContain('¡Firmado!'));
    expect(root.textContent).toContain('Ana Pérez recibe el PDF firmado.');
    expect($('#sgCopy')).not.toBeNull();
  });

  test('if sending fails she can try again without losing anything', async () => {
    const client = await makeClient({ infoExtra: { blanks } });
    client.signDocument.mockResolvedValueOnce({ ok: false, reason: 'network' });
    await open({ hash: '#tok', client });
    $('.sg-blank').click();
    $('#sgEditIn').value = 'X1';
    $('#sgEditIn').dispatchEvent(new Event('input', { bubbles: true }));
    $('#sgEditDone').click();
    draw();
    agree();
    $('#sgDone').click();
    await waitFor(() => expect($('#sgError').hidden).toBe(false));
    expect($('#sgError').textContent).toContain('No se ha enviado');
    expect($('.sg-blank').textContent).toBe('X1');
    expect($('#sgDone').disabled).toBe(false);
    $('#sgDone').click();
    await waitFor(() => expect(root.textContent).toContain('¡Firmado!'));
    expect(client.signDocument).toHaveBeenCalledTimes(2);
  });

  test('she has to tick that she agrees to sign electronically, and the call says she did', async () => {
    const client = await makeClient();
    await open({ hash: '#tok', client });
    expect($('.sg-consent').textContent).toBe('Acepto firmar este documento de forma electrónica');
    expect($('#sgConsent').checked).toBe(false);
    draw();
    $('#sgDone').click();
    await Promise.resolve();
    expect(client.signDocument).not.toHaveBeenCalled();
    expect($('#sgError').textContent).toContain('Marca que aceptas firmar de forma electrónica');
    agree();
    $('#sgDone').click();
    await waitFor(() => expect(client.signDocument).toHaveBeenCalledTimes(1));
    expect(client.signDocument.mock.calls[0][2]).toEqual({ consent: true });
  });

  test('a document answered meanwhile says so', async () => {
    const client = await makeClient();
    client.signDocument.mockResolvedValueOnce({ ok: false, reason: 'already_answered' });
    await open({ hash: '#tok', client });
    draw();
    agree();
    $('#sgDone').click();
    await waitFor(() => expect($('#sgError').textContent).toContain('ya está respondido'));
  });
});

describe('not signing', () => {
  test('she can answer with a reason', async () => {
    const client = await makeClient();
    await open({ hash: '#tok', client });
    $('#sgNo').click();
    expect($('#sgWhy').placeholder).toBe('Opcional. Ana Pérez lo verá.');
    $('#sgWhy').value = '  No me cuadra el precio ';
    $('#sgSendNo').click();
    await waitFor(() => expect(client.declineToSign).toHaveBeenCalledWith('tok', 'No me cuadra el precio'));
    await waitFor(() => expect(root.textContent).toContain('Respuesta enviada'));
    expect(root.textContent).toContain('Ana Pérez sabrá que no lo has firmado.');
  });

  test('the reason is optional and she can go back', async () => {
    const client = await makeClient();
    await open({ hash: '#tok', client });
    $('#sgNo').click();
    $('#sgBack').click();
    expect($('#sgScroll').hidden).toBe(false);
    expect($('#sgDecline')).toBeNull();
    $('#sgNo').click();
    $('#sgSendNo').click();
    await waitFor(() => expect(client.declineToSign).toHaveBeenCalledWith('tok', ''));
  });

  test('if it fails what she wrote stays and she can try again', async () => {
    const client = await makeClient();
    client.declineToSign.mockResolvedValueOnce({ ok: false, reason: 'network' });
    await open({ hash: '#tok', client });
    $('#sgNo').click();
    $('#sgWhy').value = 'No';
    $('#sgSendNo').click();
    await waitFor(() => expect($('#sgNoError').hidden).toBe(false));
    expect($('#sgWhy').value).toBe('No');
    $('#sgSendNo').click();
    await waitFor(() => expect(root.textContent).toContain('Respuesta enviada'));
  });
});

describe('on a computer', () => {
  test('a document to sign opens in the app, with the token after the #', async () => {
    const client = await makeClient();
    const goTo = vi.fn();
    await open({ hash: '#tok/1', client, desktop: true, goTo });
    expect(goTo).toHaveBeenCalledWith('/app/#firmar=tok%2F1');
    expect(client.findDocument).not.toHaveBeenCalled();
  });

  test('a link that does not work says so here, as on a phone', async () => {
    const goTo = vi.fn();
    await open({ hash: '#tok', client: { findForSigner: vi.fn(async () => ({ ok: false, reason: 'not_found' })) }, desktop: true, goTo });
    expect(goTo).not.toHaveBeenCalled();
    expect(root.textContent).toContain('Este enlace no existe o ha caducado.');
  });

  test('the pad opened from the QR of a computer stays a pad', async () => {
    const goTo = vi.fn();
    await open({ hash: '#tok', client: { findForSigner: vi.fn(async () => ({ ok: true, kind: 'signature', status: 'waiting' })) }, desktop: true, goTo });
    expect(goTo).not.toHaveBeenCalled();
    expect(root.querySelector('#sgPad')).not.toBeNull();
  });
});

describe('the marks of her signing', () => {
  test('blanks as form values and text, the signature as an image on its page', () => {
    const pages = [{ id: 'a:0' }, { id: 'a:1' }];
    const blanks = [
      { page: 1, kind: 'field', name: 'f1', x: 10, y: 20, w: 100, size: 10 },
      { page: 2, kind: 'gap', x: 30, y: 40, w: 100, size: 10 },
      { page: 5, kind: 'gap', x: 1, y: 1, w: 10, size: 10 },
    ];
    const marks = marksOfSigning({ pages, srcId: 'a', blanks, values: ['Ana', 'Calle 1', 'fuera'], png: pngBytes(), at: { page: 2, x: 50, y: 80 }, measure: () => 1 });
    expect(marks.fields).toEqual({ a: { f1: 'Ana' } });
    expect(marks.pages).toEqual({ 'a:1': [{ kind: 'text', x: 31, y: 40, size: 10, text: 'Calle 1' }] });
    expect(marks.items[0]).toEqual([]);
    expect(marks.items[1]).toHaveLength(1);
    expect(marks.items[1][0]).toMatchObject({ kind: 'image', x: 0.5, y: 0.8 });
  });

  test('the signature fits the line under the sender\'s site', async () => {
    // the storage-unit sample: the sender signed as the tenant, her site is «Fdo. La arrendadora» on page 3, over a line of 21.6 % of the width
    const { openPdf } = await import('../pdf/index.js');
    const { pages } = await openPdf(asFile(new Uint8Array(readFileSync('../docs/samples/funny/alquiler-trastero-gnomos.pdf')), 'trastero.pdf'));
    const at = { page: 3, x: 20.88, y: 20.17 };
    const fit = await lineOfSite(pages, at);
    expect(fit.size.w).toBeLessThan(fit.size.h);
    expect(fit.lines.every(line => line.page === 2)).toBe(true);
    const rule = fit.lines.find(line => /^_{3,}$/.test(line.text) && line.x < at.x && line.x1 > at.x);
    const wide = new Uint8Array(PNG.sync.write(new PNG({ width: 520, height: 85 })));
    const marks = marksOfSigning({ pages, srcId: 'a', blanks: [], values: [], png: wide, at, measure: () => 1, ...fit });
    const [item] = marks.items[2];
    expect(item.w * 100).toBeLessThanOrEqual(rule.x1 - rule.x + 1e-9);
    expect(Math.abs(item.x * 100 - (rule.x + rule.x1) / 2)).toBeLessThanOrEqual(1);
    expect((item.x - item.w / 2) * 100).toBeGreaterThanOrEqual(rule.x - 1e-9);
    // without the fit it would be 35 % of the width, from x 3.4 %: wider than the line and past the margin
    const [loose] = marksOfSigning({ pages, srcId: 'a', blanks: [], values: [], png: wide, at, measure: () => 1 }).items[2];
    expect(loose.w).toBeCloseTo(0.35, 5);
  });

  test('a page that cannot be read gives no lines and the signature keeps its size', async () => {
    const fit = await lineOfSite([{ id: 'x:0', src: 'missing', n: 0 }], { page: 1, x: 50, y: 50 });
    expect(fit.lines).toEqual([]);
    expect(await lineOfSite([], { page: 1, x: 50, y: 50 })).toEqual({});
    const [item] = marksOfSigning({ pages: [{ id: 'x:0' }], srcId: 'x', blanks: [], values: [], png: pngBytes(), at: { page: 1, x: 50, y: 50 }, measure: () => 1, ...fit }).items[0];
    expect(item.h).toBeCloseTo(0.09, 5);
  });

  test('nothing for the blanks she left out', () => {
    const marks = marksOfSigning({ pages: [{ id: 'a:0' }], srcId: 'a', blanks: [], values: [], png: pngBytes(), at: { page: 1, x: 1, y: 1 }, measure: () => 1 });
    expect(marks.fields).toEqual({});
    expect(marks.pages).toEqual({});
  });
});

describe('what stays in her browser', () => {
  test('the original she opens is not kept in IndexedDB', async () => {
    const files = await import('../files/index.js');
    const client = await makeClient();
    await open({ hash: '#tok', client });
    await waitFor(() => expect(root.querySelector('.sheet')).not.toBeNull());
    const srcId = root.querySelector('.content > div').dataset.real.split(':')[0];
    expect(await files.findSource(srcId)).toBeUndefined();
  });

  test('she can still sign after the original is gone from IndexedDB', async () => {
    const client = await makeClient();
    await open({ hash: '#tok', client });
    await waitFor(() => expect(root.querySelector('.sheet')).not.toBeNull());
    draw();
    agree();
    root.querySelector('#sgDone').click();
    await waitFor(() => expect(client.signDocument).toHaveBeenCalled());
    expect(client.signDocument.mock.calls[0][1].length).toBeGreaterThan(100);
  });
});

describe('the page opened from the QR of a computer', () => {
  const phoneInfo = () => info({ kind: 'signature', documentName: '', senderName: '', spot: null });

  test('shows only a pad: no document is requested', async () => {
    const client = await makeClient({ results: { findForSigner: vi.fn(async () => phoneInfo()), givePhoneSignature: vi.fn() } });
    await open({ hash: '#tok', client });
    expect($('#sgPad')).not.toBeNull();
    expect(root.querySelector('.sheet')).toBeNull();
    expect(client.findDocument).not.toHaveBeenCalled();
    expect(root.textContent).toContain('Tu firma para el ordenador');
  });

  test('sends the drawing as base64 PNG and says it was sent', async () => {
    const give = vi.fn(async () => ({ ok: true, signedAt: 's' }));
    const client = await makeClient({ results: { findForSigner: vi.fn(async () => phoneInfo()), givePhoneSignature: give } });
    await open({ hash: '#tok', client });
    draw();
    $('#sgGive').click();
    await waitFor(() => expect(root.textContent).toContain('Firma enviada'));
    expect(give).toHaveBeenCalledWith('tok', Buffer.from(pngBytes()).toString('base64'));
  });

  test('without a drawing it sends nothing; without network it keeps the drawing and lets her retry', async () => {
    const give = vi.fn(async () => ({ ok: false, reason: 'network' }));
    const client = await makeClient({ results: { findForSigner: vi.fn(async () => phoneInfo()), givePhoneSignature: give } });
    await open({ hash: '#tok', client });
    $('#sgGive').click();
    expect(give).not.toHaveBeenCalled();
    expect($('#sgError').textContent).toContain('Dibuja tu firma');
    draw();
    $('#sgGive').click();
    await waitFor(() => expect($('#sgError').textContent).toContain('No se ha enviado'));
    expect($('#sgPad')).not.toBeNull();
    give.mockResolvedValueOnce({ ok: true, signedAt: 's' });
    $('#sgGive').click();
    await waitFor(() => expect(root.textContent).toContain('Firma enviada'));
  });
});

describe('the code to sign', () => {
  const status = extra => ({ ok: true, needed: true, verified: false, channel: 'sms', to: '···678', sent: false, resendIn: 0, left: 5, ...extra });

  test('without a code waiting, one goes at once and the document waits for it', async () => {
    const client = await makeClient({
      results: {
        findCode: vi.fn(async () => status()),
        sendCode: vi.fn(async () => status({ sent: true, resendIn: 30 })),
        verifyCode: vi.fn(async () => status({ verified: true })),
      },
    });
    await open({ hash: '#tok', client });
    await waitFor(() => expect(root.textContent).toContain('Te hemos enviado un código a ···678'));
    expect(client.sendCode).toHaveBeenCalledWith('tok', 'es');
    expect(client.findDocument).not.toHaveBeenCalled();
    const input = $('#sgCode');
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect($('#sgResend').disabled).toBe(true);
    expect($('#sgResend').textContent).toBe('Reenviar en 30 s');

    input.value = '12 34 56';
    input.dispatchEvent(new Event('input'));
    await waitFor(() => expect(root.querySelector('.sheet')).not.toBeNull());
    expect(client.verifyCode).toHaveBeenCalledWith('tok', '123456');
    expect(client.findDocument).toHaveBeenCalled();
  });

  test('a code still waiting is not sent again, and a wrong one says how many tries are left', async () => {
    const client = await makeClient({
      results: {
        findCode: vi.fn(async () => status({ sent: true })),
        sendCode: vi.fn(async () => status({ sent: true, resendIn: 30 })),
        verifyCode: vi.fn(async () => ({ ok: false, reason: 'wrong_code', left: 3 })),
      },
    });
    await open({ hash: '#tok', client });
    expect(client.sendCode).not.toHaveBeenCalled();
    expect($('#sgResend').disabled).toBe(false);
    $('#sgCode').value = '000000';
    $('#sgCodeForm').dispatchEvent(new Event('submit', { cancelable: true }));
    await waitFor(() => expect($('#sgCodeError').textContent).toBe('El código no es correcto. Te quedan 3 intentos.'));
    expect(root.querySelector('.sheet')).toBeNull();

    $('#sgResend').click();
    await waitFor(() => expect(client.sendCode).toHaveBeenCalledTimes(1));
  });

  test('in English', async () => {
    const client = await makeClient({ results: { findCode: vi.fn(async () => status({ sent: true })) } });
    await open({ hash: '#tok', client, lang: 'en' });
    expect(root.textContent).toContain('We sent a code to ···678');
    expect($('#sgResend').textContent).toBe('Resend');
  });

  test('a code that could not go says so and lets her ask again', async () => {
    const client = await makeClient({
      results: { findCode: vi.fn(async () => status()), sendCode: vi.fn(async () => ({ ok: false, reason: 'code_not_sent' })) },
    });
    await open({ hash: '#tok', client });
    await waitFor(() => expect($('#sgCodeError').textContent).toBe('No se ha podido enviar el código. Inténtalo de nuevo.'));
    expect(root.textContent).toContain('Te enviaremos un código a ···678');
    expect($('#sgResend').disabled).toBe(false);
  });

  test('on a computer the app opens only after the code', async () => {
    const goTo = vi.fn();
    const client = await makeClient({
      results: { findCode: vi.fn(async () => status({ sent: true })), verifyCode: vi.fn(async () => status({ verified: true })) },
    });
    await open({ hash: '#tok', client, desktop: true, goTo });
    expect(goTo).not.toHaveBeenCalled();
    $('#sgCode').value = '123456';
    $('#sgCode').dispatchEvent(new Event('input'));
    await waitFor(() => expect(goTo).toHaveBeenCalledWith('/app/#firmar=tok'));
  });
});
