/* A screenshot, photo or file instead of typing the details in Rellenar por mí: the paperclip, ⌘V and a drop on the chat panel,
   the chip, the thread and the values filled. Fictional data only. */
import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { makePdf, asFile } from './test-support/fixtures.js';
import { stubCanvas } from './test-support/signature.js';
import { detailQuestion, pressUseWhile, typeInBox } from './test-support/details-chat.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve: at } = await import('node:path');
  return { default: pathToFileURL(at(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
vi.mock('./pdf/view.js', () => ({
  mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
  mountMini: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
}));
// jsdom draws no images: the photo is «made smaller» to a fixed JPEG, and its preview is a fixed data URL
vi.mock('./pdf/attached.js', async importOriginal => ({
  ...(await importOriginal()),
  attachedImage: async () => ({ media_type: 'image/jpeg', data: '/9j/AAAA', bytes: 6, width: 10, height: 10 }),
  attachedThumb: async () => 'data:image/jpeg;base64,/9j/AAAA',
}));

const LUCIA = { name: 'Lucía Gómez Pardo', dni: '48392716A', address: 'Calle Mayor 3 2ºB, 28013 Madrid', email: 'lucia@example.com' };
const indexHtml = readFileSync(resolve(__dirname, '../app/index.html'), 'utf8');
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const label = () => $('#main').textContent.trim();
const spots = () => $$('#pages .fillspot').map(b => [b.dataset.k, b.textContent]);
const clip = () => $('#askForm .attach-clip');
const picker = () => $('#askForm input[type=file]');
let docSeq = 0;
let api;

const LIST = 'Para rellenarlo necesito:\n· Nombre y apellidos\n· DNI o NIE\n· Dirección\n· Correo electrónico\nPégalo todo junto o adjunta una captura.';

beforeAll(async () => {
  stubCanvas();
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.scrollTo = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
  vi.stubGlobal('fetch', vi.fn(async (url, init) => api(String(url), init)));
  await import('./actions.js');
  const { start } = await import('./prototype/app.js');
  start();
  pressUseWhile(() => true); // «¿Lo guardo?» → Guardar
});

beforeEach(async () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); // a question a test left open ends
  api = async () => ({ status: 404, json: async () => ({}) }); // an API without the route (or no API)
  localStorage.removeItem('clipito.details');
  $('#layer').innerHTML = '';
  await new Promise(r => setTimeout(r, 450));
});

const open = async () => {
  const name = `doc${++docSeq}.pdf`;
  const bytes = await makePdf({ pages: 1, fields: ['nombre', 'dni', 'domicilio', 'correo'].map(n => ({ name: n })) });
  Object.defineProperty($('#fileIn'), 'files', { value: [asFile(bytes, name)], configurable: true });
  $('#fileIn').dispatchEvent(new Event('change'));
  await vi.waitFor(() => expect($('#fname').textContent).toBe(name.replace(/\.pdf$/, '')), { timeout: 4000 });
  await vi.waitFor(() => expect(label()).toBe('Rellenar por mí'));
  await new Promise(r => setTimeout(r, 500));
  $('#main').click();
  await vi.waitFor(() => expect(detailQuestion()).toBe(LIST));
};
const pick = file => {
  Object.defineProperty(picker(), 'files', { value: [file], configurable: true });
  picker().dispatchEvent(new Event('change'));
};
const send = () => $('#askForm').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
const thread = () => $$('.convo-list .convo-turn').map(t => t.textContent.trim());
const stop = () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

describe('attaching instead of typing the details', () => {
  test('the paperclip shows only while the chat asks for details, left of the field', async () => {
    expect(clip().hidden).toBe(true);
    await open();
    await vi.waitFor(() => expect(clip().hidden).toBe(false));
    expect(clip().getAttribute('aria-label')).toBe('Adjuntar');
    expect(clip().nextElementSibling).toBe($('#askIn'));
    expect(picker().accept).toContain('image/*');
    stop();
    await vi.waitFor(() => expect(clip().hidden).toBe(true));
  });

  test('a .txt with the details fills like a pasted text, without the API', async () => {
    await open();
    const text = `Nombre: ${LUCIA.name}\nDNI: ${LUCIA.dni}\nDomicilio: ${LUCIA.address}\nCorreo: ${LUCIA.email}`;
    pick(new File([text], 'datos.txt', { type: 'text/plain' }));
    await vi.waitFor(() => expect($('.attach-chip .attach-name')?.textContent).toBe('datos.txt'));
    expect($('#askForm .go').disabled).toBe(false); // the arrow sends the file with no text typed
    send();
    await vi.waitFor(() => expect(spots()).toEqual([['name', LUCIA.name], ['dni', LUCIA.dni], ['address', LUCIA.address], ['email', LUCIA.email]]));
    expect($('.convo-file span')?.textContent).toBe('datos.txt');
    expect($('.attach-chip')).toBeNull();
    expect(JSON.parse(localStorage.getItem('clipito.details')).dni).toBe(LUCIA.dni);
  });

  test('a PDF with text is read in the browser; one of more than 3 pages says only the first 3 are read', async () => {
    await open();
    const rows = [`Nombre: ${LUCIA.name}`, `DNI: ${LUCIA.dni}`, `Domicilio: ${LUCIA.address}`, `Correo: ${LUCIA.email}`];
    const pdf = await makePdf({ pages: 4, lines: rows.map((text, i) => ({ text, x: 10, y: 300 - i * 14, size: 9 })) });
    pick(new File([pdf], 'otro contrato.pdf', { type: 'application/pdf' }));
    await vi.waitFor(() => expect($('.attach-chip small')?.textContent).toBe('Solo leo las 3 primeras páginas'), { timeout: 4000 });
    send();
    await vi.waitFor(() => expect(spots()).toEqual([['name', LUCIA.name], ['dni', LUCIA.dni], ['address', LUCIA.address], ['email', LUCIA.email]]), { timeout: 4000 });
  });

  test('a photo pasted with ⌘V goes to the API, shows in her message and fills', async () => {
    const calls = [];
    api = async (url, init) => {
      if (!url.endsWith('/api/details/read')) return { status: 404, json: async () => ({}) };
      calls.push(JSON.parse(init.body));
      return { status: 200, json: async () => ({ details: LUCIA, text: '', model: 'claude-haiku-5-5' }) };
    };
    await open();
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    paste.clipboardData = { files: [new File(['x'], 'image.png', { type: 'image/png' })] };
    $('#askIn').dispatchEvent(paste);
    expect(paste.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect($('.attach-chip.pic img')?.src).toContain('data:image/jpeg'));
    $('#askIn').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(spots()).toEqual([['name', LUCIA.name], ['dni', LUCIA.dni], ['address', LUCIA.address], ['email', LUCIA.email]]));
    expect(calls).toEqual([{ images: [{ media_type: 'image/jpeg', data: '/9j/AAAA' }] }]);
    expect($('.convo-file.pic img').getAttribute('src')).toBe('data:image/jpeg;base64,/9j/AAAA');
    expect(spots()[0]).toEqual(['name', LUCIA.name]);
  });

  test('without the API route a photo says so in one line, the question stays, and typing still works', async () => {
    await open();
    pick(new File(['x'], 'dni.jpg', { type: 'image/jpeg' }));
    await vi.waitFor(() => expect($('.attach-chip.pic')).not.toBeNull());
    send();
    await vi.waitFor(() => expect(thread().at(-1)).toBe('Para leer imágenes falta actualizar el servidor. Escribe los datos.'));
    expect(detailQuestion()).toBe(LIST);
    expect($('#askOut .attach-reading')).toBeNull();
    typeInBox(`Nombre ${LUCIA.name}, DNI ${LUCIA.dni}, domicilio ${LUCIA.address}, correo ${LUCIA.email}`);
    await vi.waitFor(() => expect(spots()).toHaveLength(4));
  });

  test('nothing found in the image is one line', async () => {
    api = async url => (url.endsWith('/api/details/read') ? { status: 200, json: async () => ({ details: {}, text: '' }) } : { status: 404, json: async () => ({}) });
    await open();
    pick(new File(['x'], 'gato.jpg', { type: 'image/jpeg' }));
    await vi.waitFor(() => expect($('.attach-chip.pic')).not.toBeNull());
    send();
    await vi.waitFor(() => expect(thread().at(-1)).toBe('No encuentro datos en la imagen. Escríbelos o prueba con otra.'));
    expect(spots()).toEqual([]);
    stop();
  });

  test('too big, two at once or a kind it does not read: one short line, no chip; × takes a file away', async () => {
    await open();
    pick(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'grande.pdf', { type: 'application/pdf' }));
    expect($('.attach-error').textContent).toBe('Máximo 5 MB');
    expect($('.attach-chip')).toBeNull();
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    drop.dataTransfer = { files: [new File(['a'], 'a.txt'), new File(['b'], 'b.txt')], items: [{ kind: 'file' }, { kind: 'file' }] };
    $('.askpanel').dispatchEvent(drop);
    expect(drop.defaultPrevented).toBe(true);
    expect($('.attach-error').textContent).toBe('Un archivo cada vez');
    pick(new File(['x'], 'hoja.xlsx'));
    expect($('.attach-error').textContent).toBe('Adjunta una imagen, un PDF o un .txt');
    pick(new File(['Lucía'], 'datos.txt', { type: 'text/plain' }));
    await vi.waitFor(() => expect($('.attach-chip')).not.toBeNull());
    $('.attach-x').click();
    expect($('.attach-chip')).toBeNull();
    stop();
  });

  test('a file dropped on the chat panel attaches and does not open as a document', async () => {
    await open();
    const name = $('#fname').textContent;
    const pdf = await makePdf({ pages: 1, lines: [{ text: `DNI ${LUCIA.dni} ${LUCIA.name}`, x: 10, y: 200, size: 6 }] });
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    drop.dataTransfer = { files: [new File([pdf], 'otro.pdf', { type: 'application/pdf' })], items: [{ kind: 'file' }] };
    $('#askIn').dispatchEvent(drop);
    await vi.waitFor(() => expect($('.attach-chip .attach-name')?.textContent).toBe('otro.pdf'));
    await new Promise(r => setTimeout(r, 300));
    expect($('#fname').textContent).toBe(name);
    stop();
  });
});
