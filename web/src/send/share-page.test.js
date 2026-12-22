import 'fake-indexeddb/auto';
import '../test-support/test-env.js';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { makePdf } from '../test-support/fixtures.js';

vi.mock('../pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve: at } = await import('node:path');
  return { default: pathToFileURL(at(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the pages are not drawn
vi.mock('../pdf/view.js', () => ({ mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; } }));

const { startSharePage, detectLang } = await import('./share-page.js');

let root;
const $ = sel => root.querySelector(sel);

const info = (extra = {}) => ({ ok: true, documentName: 'Contrato del trastero.pdf', senderName: 'Ana Pérez', expiresAt: '2027-01-14T12:00:00Z', ...extra });

async function makeClient(results = {}) {
  const bytes = await makePdf({ pages: 2 });
  return {
    bytes,
    findShared: vi.fn(async () => info()),
    findSharedDocument: vi.fn(async () => ({ ok: true, bytes })),
    ...results,
  };
}

beforeEach(() => {
  document.body.innerHTML = '<div id="svRoot"></div>';
  root = document.querySelector('#svRoot');
});

const open = options => startSharePage({ root, lang: 'es', ...options });

describe('/ver/: a document sent only to read', () => {
  test('shows who sent it, the pages and Descargar, which saves the PDF as it came', async () => {
    const client = await makeClient();
    const download = vi.fn();
    await open({ hash: '#VIEW-1', client, download });
    expect(client.findShared).toHaveBeenCalledWith('VIEW-1');
    expect(client.findSharedDocument).toHaveBeenCalledWith('VIEW-1');
    expect($('.sv-head b').textContent).toBe('Ana Pérez te ha enviado un documento');
    expect($('.sv-head small').textContent).toContain('Contrato del trastero.pdf');
    expect($('.sv-head small').textContent).toContain('Caduca el 14 de enero de 2027');
    expect(root.querySelectorAll('.sheet')).toHaveLength(2);
    // nothing to sign: no pad, no blanks, no signing buttons
    expect(root.querySelector('canvas, .sg-blank, .sg-spot')).toBeNull();
    expect(root.textContent).not.toContain('Firmar');
    const button = $('#svDownload');
    expect(button.textContent).toBe('Descargar');
    button.click();
    expect(download).toHaveBeenCalledWith(client.bytes, 'Contrato del trastero');
    // Abrir en Clipito: the same document in the whole app, as a new file of this browser
    expect($('#svApp').textContent).toBe('Abrir en Clipito');
    expect($('#svApp').getAttribute('href')).toBe('/app/#ver=VIEW-1');
    expect($('.sv-priv').getAttribute('href')).toBe('/privacidad');
    expect(document.title).toBe('Te han enviado un documento · Clipito Lite');
  });

  test('without the name of who sent it, it still says what it is', async () => {
    const client = await makeClient({ findShared: vi.fn(async () => info({ senderName: '' })) });
    await open({ hash: '#VIEW-1', client });
    expect($('.sv-head b').textContent).toBe('Te han enviado un documento');
  });

  test('in English', async () => {
    const client = await makeClient();
    await startSharePage({ root, lang: 'en', hash: '#VIEW-1', client });
    expect($('.sv-head b').textContent).toBe('Ana Pérez sent you a document');
    expect($('#svDownload').textContent).toBe('Download');
    expect($('.sv-priv').getAttribute('href')).toBe('/privacidad?lang=en');
  });

  test('without a token it says the link does not exist and asks nothing', async () => {
    const client = await makeClient();
    await open({ hash: '', client });
    expect(root.textContent).toContain('Este enlace no existe o ha caducado.');
    expect(client.findShared).not.toHaveBeenCalled();
  });

  test('an expired or unknown link shows the same message and no document', async () => {
    const client = await makeClient({ findShared: vi.fn(async () => ({ ok: false, reason: 'not_found' })) });
    await open({ hash: '#VIEW-OLD', client });
    expect(root.textContent).toContain('Este enlace no existe o ha caducado.');
    expect(root.querySelector('.sheet, #svDownload, #svRetry')).toBeNull();
    expect(client.findSharedDocument).not.toHaveBeenCalled();
  });

  test('without the network it offers to try again', async () => {
    const client = await makeClient({ findShared: vi.fn().mockResolvedValueOnce({ ok: false, reason: 'network' }).mockResolvedValue(info()) });
    await open({ hash: '#VIEW-1', client });
    expect(root.textContent).toContain('No se ha podido cargar el documento.');
    $('#svRetry').click();
    await vi.waitFor(() => expect(root.querySelectorAll('.sheet')).toHaveLength(2));
  });

  test('a file that is not a PDF says it cannot be opened', async () => {
    const client = await makeClient({ findSharedDocument: vi.fn(async () => ({ ok: true, bytes: new Uint8Array([1, 2, 3]) })) });
    await open({ hash: '#VIEW-1', client });
    expect(root.textContent).toContain('No se puede abrir este documento.');
  });

  test('the language follows the browser', () => {
    expect(detectLang('en-GB')).toBe('en');
    expect(detectLang('es-ES')).toBe('es');
  });
});
