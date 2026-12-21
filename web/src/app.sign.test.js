import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { answerDetails, pressUseWhile } from './test-support/details-chat.js';
import { makePdf, asFile } from './test-support/fixtures.js';
import { DRAWN_PNG, drawSignature, stubCanvas } from './test-support/signature.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve } = await import('node:path');
  return { default: pathToFileURL(resolve(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the view and the handwriting render are replaced
vi.mock('./pdf/view.js', () => ({
  mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
  mountMini: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
}));
vi.mock('./pdf/images.js', async importActual => ({ ...(await importActual()), pagePng: async () => new Blob(['png'], { type: 'image/png' }) }));
vi.mock('./sign/render.js', async importActual => ({ ...(await importActual()), handPng: async () => ({ png: new Uint8Array([1]), w: 4, h: 1 }), textPng: async () => ({ png: new Uint8Array([1]), w: 4, h: 1 }) }));

const indexHtml = readFileSync(resolve(__dirname, '../app/index.html'), 'utf8');
const contract = new Uint8Array(readFileSync(resolve(__dirname, '../../docs/samples/contrato-servicios.pdf')));
let actions;
let downloads;

beforeAll(async () => {
  stubCanvas();
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  URL.createObjectURL = blob => { if (!downloads.some(d => d.blob === blob)) downloads.push({ blob }); return 'blob:x'; }; // the download module makes a second address of the same file for Abrir
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { downloads[downloads.length - 1].name = this.download; });
  localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
  actions = await import('./actions.js');
  const { start } = await import('./prototype/app.js');
  start();
  pressUseWhile(); // saved details show in the box first («Voy a usar»): these tests press Usar at once
});

beforeEach(async () => {
  downloads = [];
  document.querySelectorAll('.toast').forEach(e => e.remove());
  document.querySelector('#layer').innerHTML = '';
  await new Promise(r => setTimeout(r, 450));
});

const thumbs = () => [...document.querySelectorAll('#rail .thumb')];
const openPdfFile = async (bytes, name, pages) => {
  const input = document.querySelector('#fileIn');
  Object.defineProperty(input, 'files', { value: [asFile(bytes, name)], configurable: true });
  input.dispatchEvent(new Event('change'));
  await vi.waitFor(() => {
    expect(document.querySelector('#fname').textContent).toBe(name.replace(/\.pdf$/, ''));
    expect(thumbs()).toHaveLength(pages);
  }, { timeout: 4000 });
};
const placed = page => [...document.querySelectorAll('#pages .sheet')[page].querySelectorAll('.pl')];
const key = (k, extra = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key: k, metaKey: true, bubbles: true, ...extra }));
const ANA = { name: 'Ana García López', dni: '00000000T', address: 'Calle Mayor 1, Madrid', email: 'ana@example.com', phone: '600123123', iban: 'ES9121000418450200051332' };
const sideText = () => document.querySelector('.convo-ask')?.textContent ?? ''; // the side question, in the conversation of the box
const toastText = () => document.querySelector('.toast')?.textContent ?? '';
const sideButton = label => [...document.querySelectorAll('.convo-chips button')].find(b => b.textContent === label);
const sideButtons = () => [...document.querySelectorAll('.convo-chips button')].map(b => b.textContent);
/* Firmar por mí on a document whose details do not decide the side: it waits for the question and answers it with role */
const signAs = async role => {
  const out = actions.run('sign', {});
  await vi.waitFor(() => expect(sideButton(role)).toBeTruthy(), { timeout: 4000 });
  sideButton(role).click();
  return out;
};

describe('signing a real pdf in the app', () => {
  test('sign for me asks the side on the sample contract and signs on the one chosen', async () => {
    await openPdfFile(contract, 'contrato-servicios.pdf', 3);
    expect(placed(2)).toHaveLength(0);
    const out = actions.run('sign', {});
    await vi.waitFor(() => expect(sideText()).toContain('¿Firmas como cliente o como profesional?'), { timeout: 4000 });
    expect(sideButtons()).toEqual(['cliente', 'profesional']);
    expect(document.querySelectorAll('#pages .signprev')).toHaveLength(2); // the signature shows at each side
    expect(placed(2)).toHaveLength(0); // nothing is signed before the answer
    sideButton('profesional').click();
    expect(await out).toEqual({ ok: true });
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(parseFloat(placed(2)[0].style.left)).toBeGreaterThan(50); // «Fdo. El profesional» is the right column
    expect(document.querySelectorAll('#pages .signprev')).toHaveLength(0);
    expect(placed(0)).toHaveLength(0);
    expect(placed(1)).toHaveLength(0);
    expect(document.querySelector('#main').textContent).toContain('Descargar');
  });

  test('the side chosen stays for the document: after undo, Firmar por mí and the ask box sign there without asking', async () => {
    await openPdfFile(contract, 'contrato-lado.pdf', 3);
    expect(await signAs('cliente')).toEqual({ ok: true });
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(parseFloat(placed(2)[0].style.left)).toBeLessThan(50);
    key('z');
    await vi.waitFor(() => expect(placed(2)).toHaveLength(0));
    expect(await actions.run('sign', {})).toEqual({ ok: true });
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(parseFloat(placed(2)[0].style.left)).toBeLessThan(50);
    expect(sideText()).not.toContain('¿Firmas');
  });

  test('pressing the signature shown at a side answers the question too, and the side stays', async () => {
    await openPdfFile(contract, 'contrato-vista.pdf', 3);
    const out = actions.run('sign', {});
    await vi.waitFor(() => expect(document.querySelectorAll('#pages .signprev')).toHaveLength(2), { timeout: 4000 });
    const right = [...document.querySelectorAll('#pages .signprev')].find(b => parseFloat(b.style.left) > 50);
    // each preview carries its «Firma aquí» flag, and pressing the flag is pressing the preview
    expect([...document.querySelectorAll('#pages .signprev .signtab')].map(t => t.textContent)).toEqual(['Firma aquí', 'Firma aquí']);
    expect(right.querySelector('.signtab').getAttribute('aria-hidden')).toBe('true');
    expect(right.querySelector('.signtab').classList.contains('signpill')).toBe(true); // a solid button with a pen, not a paper flag
    expect(right.querySelector('.signtab svg')).not.toBeNull();
    right.querySelector('.signtab').click();
    expect(await out).toEqual({ ok: true });
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(sideText()).not.toContain('¿Firmas');
    key('z');
    await vi.waitFor(() => expect(placed(2)).toHaveLength(0));
    expect(await actions.run('sign', {})).toEqual({ ok: true });
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(parseFloat(placed(2)[0].style.left)).toBeGreaterThan(50);
  });

  test('Esc closes the question: nothing is signed and the step answers cancelled', async () => {
    await openPdfFile(contract, 'contrato-esc.pdf', 3);
    const out = actions.run('sign', {});
    await vi.waitFor(() => expect(sideButton('cliente')).toBeTruthy(), { timeout: 4000 });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await out).toEqual({ ok: false, reason: 'cancelled' });
    expect(document.querySelector('.toast')).toBeNull();
    expect(document.querySelectorAll('#pages .signprev')).toHaveLength(0);
    expect(placed(2)).toHaveLength(0);
    // nothing was chosen: the next Firmar por mí asks again
    const again = actions.run('sign', {});
    await vi.waitFor(() => expect(sideButton('cliente')).toBeTruthy(), { timeout: 4000 });
    sideButton('cliente').click();
    expect(await again).toEqual({ ok: true });
  });

  test('your details next to a side decide it: it signs there without asking', async () => {
    expect(await actions.run('set_detail', { key: 'id', value: '12345678Z' })).toEqual({ ok: true }); // the client's DNI in the contract
    try {
      await openPdfFile(contract, 'contrato-datos.pdf', 3);
      expect(await actions.run('sign', {})).toEqual({ ok: true });
      await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
      expect(parseFloat(placed(2)[0].style.left)).toBeLessThan(50);
      expect(sideText()).not.toContain('¿Firmas');
    } finally {
      await actions.run('set_detail', { key: 'id', value: '00000000T' }); // a DNI the contract does not have: it decides nothing
    }
  });

  test('Rellenar por mí asks the side before writing, and the answer stays for Firmar por mí', async () => {
    for (const [k, v] of Object.entries(ANA)) await actions.run('set_detail', { key: k, value: v });
    await openPdfFile(contract, 'contrato-rellenar.pdf', 3);
    const filling = actions.run('fill', {});
    await vi.waitFor(() => expect(sideText()).toContain('¿Rellenas como cliente o como profesional?'), { timeout: 4000 });
    expect(sideButtons()).toEqual(['cliente', 'profesional']);
    expect(document.querySelectorAll('#pages .fillspot')).toHaveLength(0); // nothing is written before the answer
    expect(document.querySelectorAll('#pages .signprev')).toHaveLength(0); // filling shows no signature
    sideButton('profesional').click();
    expect(await filling).toEqual({ ok: true });
    await vi.waitFor(() => expect([...document.querySelectorAll('#pages .fillspot')].map(b => b.textContent)).toContain('Ana García López'));
    expect(await actions.run('sign', {})).toEqual({ ok: true });
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(parseFloat(placed(2)[0].style.left)).toBeGreaterThan(50); // «Fdo. El profesional»
    expect(sideText()).not.toContain('¿Firmas');
  }, 20000);

  test('a request typed while ¿Rellenas como…? is open goes with one Enter: the question ends and the request runs', async () => {
    for (const [k, v] of Object.entries(ANA)) await actions.run('set_detail', { key: k, value: v });
    await openPdfFile(contract, 'contrato-enter-una-vez.pdf', 3);
    document.querySelector('#main').click(); // Rellenar por mí, through the box
    await vi.waitFor(() => expect(sideText()).toContain('¿Rellenas como cliente o como profesional?'), { timeout: 4000 });
    const input = document.querySelector('#askIn');
    input.value = '¿qué fecha tiene?';
    document.querySelector('#askForm').requestSubmit();
    await vi.waitFor(() => expect(input.value).toBe(''), { timeout: 4000 });
    expect(sideText()).not.toContain('¿Rellenas');
    expect([...document.querySelectorAll('.convo-req')].map(p => p.textContent)).toContain('¿qué fecha tiene?');
  }, 20000);

  test('Firmar por mí first: its answer stays for Rellenar por mí, which leaves the other party\'s blanks empty and not missing', async () => {
    for (const [k, v] of Object.entries(ANA)) await actions.run('set_detail', { key: k, value: v });
    await openPdfFile(contract, 'contrato-firmar-antes.pdf', 3);
    expect(await signAs('cliente')).toEqual({ ok: true });
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(await actions.run('fill', {})).toEqual({ ok: true });
    expect(sideText()).not.toContain('¿Rellenas');
    await vi.waitFor(() => expect(document.querySelectorAll('#pages .fillspot').length).toBeGreaterThan(0));
    const values = [...document.querySelectorAll('#pages .fillspot')].filter(b => b.dataset.k !== 'date').map(b => b.textContent);
    expect(values.every(v => v === '')).toBe(true); // the professional's blanks are someone else's
    expect(document.querySelectorAll('#pages .fillspot.missing')).toHaveLength(0);
    expect(document.querySelector('#main').textContent).not.toContain('Falta');
  }, 20000);

  test('closing the question of Rellenar por mí writes nothing and the step answers cancelled', async () => {
    for (const [k, v] of Object.entries(ANA)) await actions.run('set_detail', { key: k, value: v });
    await openPdfFile(contract, 'contrato-rellenar-esc.pdf', 3);
    const filling = actions.run('fill', {});
    await vi.waitFor(() => expect(sideButton('cliente')).toBeTruthy(), { timeout: 4000 });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await filling).toEqual({ ok: false, reason: 'cancelled' });
    expect(document.querySelectorAll('#pages .fillspot')).toHaveLength(0);
    expect(document.querySelector('#main').textContent).toContain('Rellenar por mí');
  }, 20000);

  /* Every way the question ends takes its previews away and answers cancelled. */
  const closings = {
    'going back to Archivos': () => document.querySelector('[data-go="start"]').click(),
    'Deshacer': () => key('z'),
    'a request sent from the ask box': () => document.querySelector('#askForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
    'another message': () => actions.run('undo', {}),
  };
  for (const [how, close] of Object.entries(closings)) {
    test(`${how} closes the side question and leaves no preview on the page`, async () => {
      await openPdfFile(contract, `contrato-cierre-${Object.keys(closings).indexOf(how)}.pdf`, 3);
      const out = actions.run('sign', {});
      await vi.waitFor(() => expect(document.querySelectorAll('#pages .signprev')).toHaveLength(2), { timeout: 4000 });
      close();
      expect(await out).toEqual({ ok: false, reason: 'cancelled' });
      await new Promise(r => setTimeout(r, 50));
      expect(document.querySelectorAll('.signprev')).toHaveLength(0);
      expect(sideText()).not.toContain('¿Firmas');
      expect(placed(2)).toHaveLength(0);
      document.querySelector('[data-go="doc"]')?.click();
    });
  }

  test('a click outside the question in the chat (the page, the dark area) leaves it open; Esc then closes it', async () => {
    await openPdfFile(contract, 'contrato-clic-fuera.pdf', 3);
    const out = actions.run('sign', {});
    await vi.waitFor(() => expect(document.querySelectorAll('#pages .signprev')).toHaveLength(2), { timeout: 4000 });
    document.querySelector('#pages .sheet').click();
    document.body.click();
    await new Promise(r => setTimeout(r, 50));
    expect(sideText()).toContain('¿Firmas');
    expect(document.querySelectorAll('#pages .signprev')).toHaveLength(2);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await out).toEqual({ ok: false, reason: 'cancelled' });
  });

  test('after the signature is removed or undone, no preview stays at its site', async () => {
    await openPdfFile(contract, 'contrato-quitar.pdf', 3);
    expect(await signAs('profesional')).toEqual({ ok: true });
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(placed(2)[0].classList.contains('sel')).toBe(true); // Firmar por mí leaves it selected
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    await vi.waitFor(() => expect(placed(2)).toHaveLength(0), { timeout: 4000 });
    await new Promise(r => setTimeout(r, 100));
    expect(document.querySelectorAll('#pages .signprev')).toHaveLength(0);
    expect(document.querySelector('#main').textContent).toContain('Firmar por mí');
    key('z'); // the removal is undone: the signature comes back
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1));
    key('z'); // and the signature itself is undone
    await vi.waitFor(() => expect(placed(2)).toHaveLength(0));
    await new Promise(r => setTimeout(r, 100));
    expect(document.querySelectorAll('#pages .signprev')).toHaveLength(0);
  });

  test('before any signature, the one clear site shows the preview: no element of the page, and pressing it signs; once undone it does not come back', async () => {
    for (const [k, v] of Object.entries(ANA)) await actions.run('set_detail', { key: k, value: v });
    await openPdfFile(contract, 'contrato-previa.pdf', 3);
    const filling = actions.run('fill', {});
    await vi.waitFor(() => expect(sideButton('profesional')).toBeTruthy(), { timeout: 4000 });
    sideButton('profesional').click();
    expect(await filling).toEqual({ ok: true });
    await vi.waitFor(() => expect(document.querySelectorAll('#pages .signprev')).toHaveLength(1), { timeout: 4000 });
    const preview = document.querySelector('#pages .signprev');
    expect(preview.closest('.pl')).toBeNull();
    expect(placed(2)).toHaveLength(0);
    preview.click();
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    expect(parseFloat(placed(2)[0].style.left)).toBeGreaterThan(50);
    key('z');
    await vi.waitFor(() => expect(placed(2)).toHaveLength(0));
    await new Promise(r => setTimeout(r, 100));
    expect(document.querySelectorAll('#pages .signprev')).toHaveLength(0);
  }, 20000);

  test('clicking a selected signature changes every placed signature', async () => {
    await openPdfFile(contract, 'contrato-cambio.pdf', 3);
    await signAs('profesional');
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    const click = () => {
      const el = placed(2)[0];
      el.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
      window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 5, clientY: 5 }));
    };
    click(); // a signature just placed is already selected
    await vi.waitFor(() => expect(document.querySelector('#layer #mp')).not.toBeNull());
    drawSignature();
    await vi.waitFor(() => expect(placed(2)[0].querySelector('img')?.getAttribute('src')).toBe(DRAWN_PNG));
    expect(JSON.parse(localStorage.getItem('clipito.signing')).signature.png).toBe(DRAWN_PNG);
    // Borrar firma: the saved signature goes, the one on the page stays
    await vi.waitFor(() => { if (!document.querySelector('#layer #pdel')) click(); expect(document.querySelector('#layer #pdel')).not.toBeNull(); }); // one click selects, the next opens the window
    document.querySelector('#layer #pdel').click();
    await vi.waitFor(() => expect(document.querySelector('#layer #pdel')).toBeNull());
    expect(JSON.parse(localStorage.getItem('clipito.signing') || '{}').signature).toBeUndefined();
    expect(placed(2)).toHaveLength(1);
    expect(placed(2)[0].querySelector('img')?.getAttribute('src')).toBe(DRAWN_PNG);
    await vi.waitFor(() => { if (!document.querySelector('#layer #mp')) click(); expect(document.querySelector('#layer #mp')).not.toBeNull(); });
    drawSignature(); // a signature again for the tests that follow
    await vi.waitFor(() => expect(JSON.parse(localStorage.getItem('clipito.signing')).signature?.png).toBe(DRAWN_PNG));
    localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
  });

  test('without spots it asks to click and signs there', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'sin-sitios.pdf', 2);
    await actions.run('sign', {});
    await vi.waitFor(() => expect(document.body.classList.contains('placing')).toBe(true), { timeout: 4000 });
    expect(placed(0)).toHaveLength(0);
    // the click goes at 30 % × 40 % of the first page: the signature's left edge is there, not its centre
    const content = document.querySelectorAll('#pages .sheet')[0].querySelector('.content');
    content.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000, x: 0, y: 0 });
    content.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 300, clientY: 400, detail: 1 }));
    await vi.waitFor(() => expect(parseFloat(placed(0)[0]?.style.left)).toBeGreaterThan(30), { timeout: 4000 });
    expect(parseFloat(placed(0)[0].style.top)).toBeCloseTo(40, 1);
    expect(toastText()).toContain('Firmado');
  });

  test('the chat says «Firmado» only while her signature is on the document: not once the page with it is deleted', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'firma-borrada.pdf', 2);
    await actions.run('sign', {});
    await vi.waitFor(() => expect(document.body.classList.contains('placing')).toBe(true), { timeout: 4000 });
    const content = document.querySelectorAll('#pages .sheet')[0].querySelector('.content');
    content.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 1000, width: 1000, height: 1000, x: 0, y: 0 });
    content.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 300, clientY: 400, detail: 1 }));
    await vi.waitFor(() => expect(placed(0)).toHaveLength(1), { timeout: 4000 });
    const line = () => document.querySelector('#nextStep').textContent;
    await vi.waitFor(() => expect(line()).toMatch(/^Firmado\. ¿Lo descargas o lo envías\?/));
    await actions.run('delete_pages', { pages: [1] });
    await vi.waitFor(() => expect(thumbs()).toHaveLength(1));
    expect(document.querySelectorAll('#pages .pl-sig')).toHaveLength(0);
    expect(line()).not.toMatch(/Firmado/);
  });

  test('plus adds a date and a check that undo takes away', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'marcas.pdf', 2);
    expect(await actions.run('add_item', { type: 'date' })).toEqual({ ok: true });
    expect(placed(0)).toHaveLength(1);
    await actions.run('add_item', { type: 'text', text: 'Hola', page: 2 });
    expect(placed(1)).toHaveLength(1);
    key('z');
    expect(placed(1)).toHaveLength(0);
    key('z');
    expect(placed(0)).toHaveLength(0);
    key('z', { shiftKey: true });
    expect(placed(0)).toHaveLength(1);
  });

  test('forget in your details asks for the signature again', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'olvidar.pdf', 2);
    expect(JSON.parse(localStorage.getItem('clipito.signing')).signature.text).toBe('Ana Pérez');
    const { forgetSigning } = await import('./sign/index.js');
    forgetSigning();
    expect(localStorage.getItem('clipito.signing')).toBeNull();
    await actions.run('sign', {});
    await vi.waitFor(() => expect(document.querySelector('#layer #mp')).not.toBeNull());
    document.querySelector('#px').click();
  });

  test('ask_user with the signature window opens it', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'ventana.pdf', 1);
    expect(await actions.run('ask_user', { window: 'signature' })).toEqual({ ok: true });
    // it opens on Dibujar (#196)
    await vi.waitFor(() => expect(document.querySelector('#layer #mp')).not.toBeNull());
    expect([...document.querySelectorAll('#layer .seg3 button')].map(b => b.textContent).slice(0, 2)).toEqual(['Dibujar', 'Escribir']);
    expect(document.querySelector('#layer .seg3 .on').dataset.m).toBe('draw');
    document.querySelector('#px').click();
  });

  test('download passes the added items and keeps the page', async () => {
    await openPdfFile(await makePdf({ pages: 2 }), 'descarga.pdf', 2);
    await actions.run('add_item', { type: 'text', text: 'Hola mundo' });
    await actions.run('add_item', { type: 'date' });
    await actions.run('download', { format: 'pdf' });
    document.querySelector('#layer [data-dl="go"]').click();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 4000 });
    const out = new Uint8Array(await downloads[0].blob.arrayBuffer());
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const doc = await pdfjs.getDocument({ data: out, useSystemFonts: true }).promise;
    const text = (await (await doc.getPage(1)).getTextContent()).items.map(i => i.str).join(' ');
    expect(text).toContain('Hola mundo');
    expect(doc.numPages).toBe(2);
    expect(toastText()).not.toMatch(/fallado/i);
  });
});

describe('guardar lo añadido', () => {
  test('un archivo firmado y con un texto guarda y restaura su estado', async () => {
    const files = await import('./files/index.js');
    document.querySelector('#layer').innerHTML = '';
    await new Promise(r => setTimeout(r, 600));
    localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
    await openPdfFile(contract, 'contrato-guardado.pdf', 3);
    actions.run('sign', {});
    await new Promise(r => setTimeout(r, 300));
    if (document.querySelector('#layer #mp')) drawSignature(); // an earlier test forgot the signature: draw it again
    await vi.waitFor(() => expect(sideButton('profesional')).toBeTruthy(), { timeout: 4000 });
    sideButton('profesional').click();
    await vi.waitFor(() => expect(placed(2)).toHaveLength(1), { timeout: 4000 });
    await actions.run('add_item', { type: 'text', text: 'Nota guardada', page: 1 });
    await vi.waitFor(async () => {
      const rec = (await files.listFiles()).find(f => f.name === 'contrato-guardado');
      expect(rec?.stage).toBe('done');
      expect(rec.mine).toBe('sig');
      expect(rec.signedAt).toBeGreaterThan(0);
      expect(rec.pages[2].adds.some(a => a.t === 'sig')).toBe(true);
      expect(rec.pages[0].adds.some(a => a.text === 'Nota guardada')).toBe(true);
      expect(files.docOf(rec)).toMatchObject({ stage: 'done', mine: 'sig' });
    }, { timeout: 4000 });
  });
});

describe('clic en una zona vacía', () => {
  const sheetContent = (i = 0) => document.querySelectorAll('#pages .sheet')[i].querySelector('.content');
  const click = (el, init = {}) => {
    const r = { clientX: 40, clientY: 60, bubbles: true, cancelable: true };
    el.dispatchEvent(new MouseEvent('pointerdown', { ...r, ...init }));
    el.dispatchEvent(new MouseEvent('click', { ...r, detail: 1, ...init }));
  };
  const texts = () => placed(0).filter(e => e.querySelector('.pltext') || e.classList.contains('pltext') || e.dataset.t === 'text');

  test('un clic en una zona vacía no añade nada: el texto se añade solo con + › Texto', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'vacio.pdf', 1);
    expect(placed(0)).toHaveLength(0);
    click(sheetContent());
    await new Promise(r => setTimeout(r, 100));
    expect(placed(0)).toHaveLength(0);
  });

  test('un clic sobre un elemento añadido o un botón no añade texto', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'ocupado.pdf', 1);
    await actions.run('add_item', { type: 'date' });
    expect(placed(0)).toHaveLength(1);
    click(placed(0)[0]);
    await new Promise(r => setTimeout(r, 100));
    expect(placed(0)).toHaveLength(1);
    const btn = document.createElement('button');
    sheetContent().appendChild(btn);
    click(btn);
    await new Promise(r => setTimeout(r, 100));
    expect(placed(0)).toHaveLength(1);
    btn.remove();
  });

  test('un clic sobre un texto del documento, un hueco o un sitio de firma no añade texto', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'huecos.pdf', 1);
    const content = sheetContent();
    for (const html of ['<div class="pdftext"><span data-item="1">Texto</span></div>', '<span class="blank" data-k="d_name"></span>', '<div class="filllayer"><button class="fillspot">x</button></div>', '<div class="sigrow"><span class="sigbox"></span></div>']) {
      const holder = document.createElement('div');
      holder.innerHTML = html;
      content.appendChild(holder);
      click(holder.querySelector('span, button, .sigbox'));
      await new Promise(r => setTimeout(r, 60));
      expect(placed(0)).toHaveLength(0);
      expect(document.body.classList.contains('placing')).toBe(false);
      holder.remove();
    }
  });

  test('un clic doble, o con texto seleccionado, no añade texto', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'doble.pdf', 1);
    sheetContent().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2, clientX: 40, clientY: 60 }));
    await new Promise(r => setTimeout(r, 100));
    expect(placed(0)).toHaveLength(0);
    const p = document.createElement('span');
    p.textContent = 'seleccionado';
    document.body.appendChild(p);
    getSelection().selectAllChildren(p);
    click(sheetContent());
    await new Promise(r => setTimeout(r, 100));
    expect(placed(0)).toHaveLength(0);
    getSelection().removeAllRanges();
    p.remove();
  });

  test('con un texto en edición o un elemento seleccionado, el clic no añade otro', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'edicion.pdf', 1);
    await actions.run('add_item', { type: 'text', text: '' });
    await vi.waitFor(() => expect(placed(0)).toHaveLength(1));
    const edit = placed(0)[0].querySelector('.pltext');
    edit.textContent = 'a medias';
    edit.dispatchEvent(new Event('input', { bubbles: true }));
    // jsdom does not focus a contenteditable: the text in edition is the active element
    const focus = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(edit);
    click(sheetContent(), { clientX: 200, clientY: 200 });
    await new Promise(r => setTimeout(r, 100));
    focus.mockRestore();
    expect(placed(0)).toHaveLength(1);
    // an element selected: the click only deselects it
    placed(0)[0].dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    window.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, clientX: 5, clientY: 5 }));
    click(sheetContent(), { clientX: 220, clientY: 220 });
    await new Promise(r => setTimeout(r, 100));
    expect(placed(0)).toHaveLength(1);
  });

  test('con un elemento por colocar con + el clic coloca ese elemento, no un texto', async () => {
    await openPdfFile(await makePdf({ pages: 1 }), 'colocando.pdf', 1);
    await actions.run('add_item', { type: 'date', page: 1 });
    expect(placed(0)).toHaveLength(1);
    expect(document.body.classList.contains('placing')).toBe(false);
  });
});
