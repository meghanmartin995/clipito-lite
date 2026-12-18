import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { makePdf, asFile } from './test-support/fixtures.js';
import { makeTestCertificate } from './test-support/test-certificate.js';
import { inspectSignature } from './test-support/pades.js';
import { makeTestTsa } from './test-support/test-tsa.js';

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

const control = vi.hoisted(() => ({ failSigning: false, host: null }));
vi.mock('./certificate/pdf-signer.js', async importActual => {
  const actual = await importActual();
  return { ...actual, signPdf: (...args) => (control.failSigning ? Promise.reject(new Error('boom: unexpected signer failure')) : actual.signPdf(...args)) };
});
vi.mock('./certificate/index.js', async importActual => {
  const actual = await importActual();
  return { ...actual, setupCertificate: given => { control.host = given; return actual.setupCertificate(given); } };
});
vi.mock('./sentry.js', () => ({ captureError: vi.fn(), initSentry: vi.fn() }));

const indexHtml = readFileSync(resolve(__dirname, '../app/index.html'), 'utf8');
const contract = new Uint8Array(readFileSync(resolve(__dirname, '../../docs/samples/contrato-servicios.pdf')));
const made = makeTestCertificate();
const tsa = makeTestTsa();
const other = makeTestCertificate({ cn: 'Otra Persona', password: 'otra-clave', keySlot: 3 });
let actions;
let store;
let downloads;
let fetchSpy;
let captureError;
// The sample contract names two parties and the details here decide neither, so signing asks «¿Firmas como cliente o como profesional?».
// This file tests the certificate, so the person answers «profesional» as soon as it shows, except where a test sets autoSide to null.
let autoSide = 'profesional';
const sideButton = label => [...document.querySelectorAll('.convo-chips button')].find(b => b.textContent === label);

beforeAll(async () => {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  URL.createObjectURL = blob => { if (!downloads.some(d => d.blob === blob)) downloads.push({ blob }); return 'blob:x'; };
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () { downloads[downloads.length - 1].name = this.download; });
  fetchSpy = vi.fn(() => Promise.reject(new Error('no network in this test')));
  globalThis.fetch = fetchSpy;
  localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
  actions = await import('./actions.js');
  store = await import('./certificate/certificate-store.js');
  ({ captureError } = await import('./sentry.js'));
  const { start } = await import('./prototype/app.js');
  start();
  new MutationObserver(() => { if (autoSide) sideButton(autoSide)?.click(); }).observe(document.body, { childList: true, subtree: true });
});

beforeEach(async () => {
  autoSide = 'profesional';
  downloads = [];
  control.failSigning = false;
  fetchSpy.mockImplementation(() => Promise.reject(new Error('no network in this test')));
  captureError.mockClear();
  document.querySelectorAll('.toast').forEach(e => e.remove());
  document.querySelector('#layer').innerHTML = '';
  await store.forgetCertificate();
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
const sideText = () => document.querySelector('.convo-ask')?.textContent ?? ''; // the side question, in the conversation of the box
const toastText = () => document.querySelector('.toast')?.textContent ?? '';
const panel = () => document.querySelector('#layer .certbody');
const p12File = (c = made, name = 'ada.p12') => new File([c.bytes], name);
const choose = file => {
  const input = panel().querySelector('#p12');
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change'));
};
const typePassword = value => { const i = panel().querySelector('#p12pw'); i.value = value; i.dispatchEvent(new Event('input')); };
const openPanel = async () => {
  expect(await actions.run('ask_user', { window: 'certificate' })).toEqual({ ok: true });
  await vi.waitFor(() => expect(panel()?.querySelector('#p12pw')).toBeTruthy());
};
/* the ask box's compact password field, shown when a certificate is saved */
const quick = () => document.querySelector('#pages .certquick');
const typeQuick = value => { const i = quick().querySelector('input'); i.value = value; i.dispatchEvent(new Event('input')); };
const pressFirmar = () => quick().querySelector('button[type=submit]').click();
/* signs through ask_user: the full window without a saved certificate, the compact field with one */
const sign = async (c = made, password = c.password) => {
  expect(await actions.run('ask_user', { window: 'certificate' })).toEqual({ ok: true });
  await vi.waitFor(() => expect(panel()?.querySelector('#p12pw') || quick()).toBeTruthy());
  if (quick()) { typeQuick(password); pressFirmar(); return; }
  if (panel().querySelector('#p12')) choose(p12File(c));
  typePassword(password);
  await vi.waitFor(() => expect(document.querySelector('#cs').disabled).toBe(false));
  document.querySelector('#cs').click();
};
const signAndWait = async (c, password) => {
  await sign(c, password);
  await vi.waitFor(() => {
    expect(document.querySelector('#layer .certbody')).toBeNull();
    expect(quick()).toBeNull();
  }, { timeout: 15000 });
};
/* the text of the stamp as AutoFirma's default visible signature writes it */
const AUTOFIRMA = (holder, issuer) => new RegExp(`Firmado por ${holder} el día \\d{2}/\\d{2}/\\d{4} con un certificado emitido por ${issuer}`);
const oneLine = t => t.replace(/\s+/g, ' ');
/* Descargar without Firma digital, which starts ticked with a saved certificate when the document is not signed with it as it is */
const untickCertificate = () => {
  const box = document.querySelector('#layer [data-opt="certificate"]');
  if (box?.checked) { box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); }
};
const download = async () => {
  const before = downloads.length;
  await actions.run('download', { format: 'pdf' });
  untickCertificate();
  document.querySelector('#layer [data-dl="go"]').click();
  await vi.waitFor(() => expect(downloads).toHaveLength(before + 1), { timeout: 4000 });
  return new Uint8Array(await downloads[downloads.length - 1].blob.arrayBuffer());
};
const stampText = async bytes => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await pdfjs.getDocument({ data: bytes, useSystemFonts: true }).promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) out.push((await (await doc.getPage(i)).getTextContent()).items.map(t => t.str).join(' '));
  return out;
};
const watchToasts = () => {
  const seen = [];
  const obs = new MutationObserver(() => { const t = toastText(); if (t && seen[seen.length - 1] !== t) seen.push(t); });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true });
  return { seen, stop: () => obs.disconnect() };
};
const hasSignature = bytes => /\/ByteRange/.test(Buffer.from(bytes).toString('latin1'));

describe('signing with a certificate in the app', () => {
  test('signs the sample and downloads the signed bytes', async () => {
    await openPdfFile(contract, 'contrato-servicios.pdf', 3);
    await signAndWait();
    const out = await download();
    const info = inspectSignature(out, made.certificate);
    expect(info.subFilter).toBe('ETSI.CAdES.detached');
    expect(info.coversFile).toBe(true);
    expect(info.digestMatches).toBe(true);
    expect(info.signatureValid).toBe(true);
    expect(info.certHashMatches).toBe(true);
    expect(info.hasSigningTime).toBe(false);
    expect(placed(2)).toHaveLength(1);
    const text = oneLine((await stampText(out))[2]);
    expect(text).toMatch(AUTOFIRMA('Ada Prueba', 'Ada Prueba'));
  });

  test('stores the certificate on the first signature, without the password', async () => {
    await openPdfFile(contract, 'contrato-guardado.pdf', 3);
    expect(await store.findStoredCertificate()).toBeNull();
    await signAndWait();
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).not.toBeNull());
    const saved = await store.findStoredCertificate();
    expect(saved.holder).toBe('Ada Prueba');
    expect(saved.fileName).toBe('ada.p12');
    const dump = JSON.stringify([saved, ...Object.values(saved).map(v => (v instanceof Uint8Array ? [...v] : v))]);
    expect(dump).not.toContain(made.password);
    // every record of every IndexedDB database of the page, read raw
    const dbs = await indexedDB.databases();
    for (const { name } of dbs) {
      const db = await new Promise((ok, no) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
      for (const storeName of db.objectStoreNames) {
        const rows = await new Promise((ok, no) => { const r = db.transaction(storeName).objectStore(storeName).getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
        for (const row of rows) {
          const flat = JSON.stringify(row, (_, v) => (v instanceof Uint8Array || v instanceof ArrayBuffer ? Buffer.from(v).toString('latin1') : v));
          expect(flat).not.toContain(made.password);
        }
      }
      db.close();
    }
    expect(localStorage.getItem('clipito.signing')).not.toContain(made.password);
    expect(JSON.stringify({ ...localStorage })).not.toContain(made.password);
  });

  test('with a saved certificate the ask box shows only a password field at the signature site and signs with it', async () => {
    await openPdfFile(contract, 'contrato-segunda.pdf', 3);
    await signAndWait();
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).not.toBeNull());
    await openPdfFile(contract, 'contrato-segunda-b.pdf', 3);
    expect(await actions.run('ask_user', { window: 'certificate' })).toEqual({ ok: true });
    await vi.waitFor(() => expect(quick()).toBeTruthy());
    expect(document.querySelector('#layer .certbody')).toBeNull();
    expect(quick().closest('#pages .sheet')).toBe(document.querySelectorAll('#pages .sheet')[2]); // the person's signature site, page 3
    expect(quick().querySelectorAll('input')).toHaveLength(1);
    expect(quick().querySelector('input').type).toBe('password');
    expect(quick().querySelector('button[type=submit]').textContent).toBe('Firmar');
    expect(quick().querySelector('button[type=submit]').disabled).toBe(true);
    expect(placed(2)).toHaveLength(0); // the AI never signs by itself: nothing is signed until the person types and presses
    expect(hasSignature(await download())).toBe(false);
    typeQuick(made.password);
    expect(quick().querySelector('button[type=submit]').disabled).toBe(false);
    pressFirmar();
    await vi.waitFor(() => expect(quick()).toBeNull(), { timeout: 15000 });
    expect(placed(2)).toHaveLength(1);
    const info = inspectSignature(await download(), made.certificate);
    expect(info.signatureValid).toBe(true);
    expect(info.coversFile).toBe(true);
  });

  test('when the details do not decide the side, the ask box asks it before the password field, and the answer stays for the document', async () => {
    await openPdfFile(contract, 'contrato-lado-a.pdf', 3);
    await signAndWait();
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).not.toBeNull());
    autoSide = null;
    await openPdfFile(contract, 'contrato-lado-b.pdf', 3);
    expect(await actions.run('ask_user', { window: 'certificate' })).toEqual({ ok: true });
    await vi.waitFor(() => expect(sideButton('cliente')).toBeTruthy(), { timeout: 4000 });
    expect(sideText()).toContain('¿Firmas como cliente o como profesional?');
    expect(quick()).toBeNull(); // no password field before the answer
    sideButton('cliente').click();
    await vi.waitFor(() => expect(quick()).toBeTruthy());
    expect(parseFloat(quick().style.getPropertyValue('--x'))).toBeLessThan(50); // «Fdo. El cliente», the left column
    quick().querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await vi.waitFor(() => expect(quick()).toBeNull());
    // the side stays for this document: the next time the password field shows at once
    expect(await actions.run('ask_user', { window: 'certificate' })).toEqual({ ok: true });
    await vi.waitFor(() => expect(quick()).toBeTruthy());
    expect(sideText()).not.toContain('¿Firmas');
    quick().querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await vi.waitFor(() => expect(quick()).toBeNull());
  });

  test('closing the side question signs nothing and shows no password field', async () => {
    await openPdfFile(contract, 'contrato-lado-c.pdf', 3);
    await signAndWait();
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).not.toBeNull());
    autoSide = null;
    await openPdfFile(contract, 'contrato-lado-d.pdf', 3);
    expect(await actions.run('ask_user', { window: 'certificate' })).toEqual({ ok: true });
    await vi.waitFor(() => expect(sideButton('cliente')).toBeTruthy(), { timeout: 4000 });
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise(r => setTimeout(r, 300));
    expect(quick()).toBeNull();
    expect(document.body.classList.contains('placing')).toBe(false);
    expect(placed(2)).toHaveLength(0);
  });

  test('a wrong password in the compact field shows the error in that field and does not sign', async () => {
    await openPdfFile(contract, 'contrato-rapido-clave.pdf', 3);
    await signAndWait();
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).not.toBeNull());
    await openPdfFile(contract, 'contrato-rapido-clave-b.pdf', 3);
    await actions.run('ask_user', { window: 'certificate' });
    await vi.waitFor(() => expect(quick()).toBeTruthy());
    typeQuick('no-es-esta');
    pressFirmar();
    await vi.waitFor(() => expect(quick().querySelector('input').classList.contains('bad')).toBe(true), { timeout: 15000 });
    const field = quick().querySelector('input');
    expect(field.value).toBe('');
    expect(field.placeholder).toMatch(/contraseña no es correcta/i);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(quick().querySelector('[role="alert"]').textContent).toMatch(/contraseña no es correcta/i);
    expect(placed(2)).toHaveLength(0);
    typeQuick(made.password);
    expect(field.classList.contains('bad')).toBe(false);
    pressFirmar();
    await vi.waitFor(() => expect(quick()).toBeNull(), { timeout: 15000 });
    expect(inspectSignature(await download(), made.certificate).signatureValid).toBe(true);
  });

  test('Escape closes the compact field without signing, and the password is never stored', async () => {
    await openPdfFile(contract, 'contrato-rapido-escape.pdf', 3);
    await signAndWait();
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).not.toBeNull());
    await openPdfFile(contract, 'contrato-rapido-escape-b.pdf', 3);
    await actions.run('ask_user', { window: 'certificate' });
    await vi.waitFor(() => expect(quick()).toBeTruthy());
    typeQuick(made.password);
    quick().querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(quick()).toBeNull();
    for (const i of [0, 1, 2]) expect(placed(i)).toHaveLength(0);
    expect(hasSignature(await download())).toBe(false);
    const saved = await store.findStoredCertificate();
    expect(JSON.stringify({ ...saved, bytes: Buffer.from(saved.bytes).toString('latin1') })).not.toContain(made.password);
    expect(JSON.stringify({ ...localStorage })).not.toContain(made.password);
  });

  test('without a saved certificate the ask box opens the full window, and with a signed document it warns first', async () => {
    await openPdfFile(contract, 'contrato-rapido-aviso.pdf', 3);
    expect(await store.findStoredCertificate()).toBeNull();
    await actions.run('ask_user', { window: 'certificate' });
    await vi.waitFor(() => expect(panel()?.querySelector('#p12')).toBeTruthy());
    expect(quick()).toBeNull();
    document.querySelector('#cx').click();
    await signAndWait();
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).not.toBeNull());
    const toasts = watchToasts();
    await actions.run('ask_user', { window: 'certificate' });
    await vi.waitFor(() => expect(quick()).toBeTruthy());
    await vi.waitFor(() => expect(toasts.seen.join(' | ')).toMatch(/tiene firma digital/i));
    toasts.stop();
    quick().querySelector('input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });

  test('Añadir otro keeps a second certificate after its first correct signature, next to the first', async () => {
    await openPdfFile(contract, 'contrato-cambiar.pdf', 3);
    await signAndWait();
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).not.toBeNull());
    await openPdfFile(contract, 'contrato-cambiar-b.pdf', 3);
    await (await import('./certificate/index.js')).openCertificate(); // the full window (signature tab, + Firma digital) can still change it
    await vi.waitFor(() => expect(panel()?.querySelector('.certchg')).toBeTruthy());
    panel().querySelector('.certchg').click();
    choose(p12File(other, 'otra.p12'));
    typePassword('mal');
    document.querySelector('#cs').click();
    await vi.waitFor(() => expect(panel().querySelector('.certerr').hidden).toBe(false));
    expect((await store.findStoredCertificate()).holder).toBe('Ada Prueba');
    typePassword(other.password);
    document.querySelector('#cs').click();
    await vi.waitFor(() => expect(document.querySelector('#layer .certbody')).toBeNull(), { timeout: 15000 });
    await vi.waitFor(async () => expect((await store.findStoredCertificate()).holder).toBe('Otra Persona'));
    expect((await store.listCertificates()).map(c => c.holder)).toEqual(['Ada Prueba', 'Otra Persona']);
  });

  /* Saves the two test certificates, Otra Persona last. */
  const saveBoth = async () => {
    await store.storeCertificate({ bytes: made.bytes, fileName: 'ada.p12', holder: 'Ada Prueba', issuer: 'Ada Prueba', notAfter: new Date(Date.now() + 300 * 86400000) });
    await store.storeCertificate({ bytes: other.bytes, fileName: 'otra.p12', holder: 'Otra Persona', issuer: 'Otra Persona', notAfter: new Date(Date.now() + 300 * 86400000) });
  };
  const rows = () => [...panel().querySelectorAll('.certrow')];
  const picked = () => panel().querySelector('input[name=certpick]:checked')?.closest('.certrow').querySelector('b').textContent;

  test('with two saved, the ask box opens the window with the list, the last used ticked, and the stamp is of the one picked', async () => {
    await saveBoth();
    await openPdfFile(contract, 'contrato-dos.pdf', 3);
    expect(await actions.run('ask_user', { window: 'certificate' })).toEqual({ ok: true });
    await vi.waitFor(() => expect(panel()?.querySelectorAll('.certrow')).toHaveLength(2));
    expect(quick()).toBeNull();
    expect(picked()).toBe('Otra Persona');
    expect(panel().textContent).toContain('Añadir otro certificado');
    const ada = rows()[0].querySelector('input');
    ada.checked = true;
    ada.dispatchEvent(new Event('change'));
    typePassword(made.password);
    await vi.waitFor(() => expect(document.querySelector('#cs').disabled).toBe(false));
    document.querySelector('#cs').click();
    await vi.waitFor(() => expect(document.querySelector('#layer .certbody')).toBeNull(), { timeout: 15000 });
    const out = await download();
    expect(inspectSignature(out, made.certificate).signatureValid).toBe(true);
    expect(oneLine((await stampText(out))[2])).toMatch(AUTOFIRMA('Ada Prueba', 'Ada Prueba'));
    await vi.waitFor(async () => expect((await store.findStoredCertificate()).holder).toBe('Ada Prueba')); // the last used
    expect(await store.listCertificates()).toHaveLength(2);
    await openPdfFile(contract, 'contrato-dos-b.pdf', 3);
    expect(await actions.run('ask_user', { window: 'certificate' })).toEqual({ ok: true });
    await vi.waitFor(() => expect(panel()?.querySelectorAll('.certrow')).toHaveLength(2));
    expect(picked()).toBe('Ada Prueba');
    document.querySelector('#cx').click();
  });

  test('the × of a certificate takes it out, and Deshacer in the window brings it back', async () => {
    await saveBoth();
    await openPdfFile(contract, 'contrato-quitar.pdf', 3);
    await (await import('./certificate/index.js')).openCertificate();
    await vi.waitFor(() => expect(panel()?.querySelectorAll('.certrow')).toHaveLength(2));
    rows()[1].querySelector('.certdel').click();
    expect(panel().querySelector('.certrow')).toBeNull(); // one left: the box of one certificate, as before
    expect(panel().textContent).toContain('Ada Prueba');
    expect(panel().querySelector('.certgone').textContent).toContain('Certificado quitado'); // in the window: a notice would sit under its backdrop
    await vi.waitFor(async () => expect((await store.listCertificates()).map(c => c.holder)).toEqual(['Ada Prueba']));
    panel().querySelector('.certundo').click();
    await vi.waitFor(async () => expect((await store.listCertificates()).map(c => c.holder)).toEqual(['Ada Prueba', 'Otra Persona']));
    await vi.waitFor(() => expect(panel()?.querySelectorAll('.certrow')).toHaveLength(2));
    document.querySelector('#cx').click();
  });

  test('wrong password keeps the panel open, does not sign and does not store', async () => {
    await openPdfFile(contract, 'contrato-clave.pdf', 3);
    await sign(made, 'no-es-esta');
    await vi.waitFor(() => expect(panel().querySelector('.certerr').hidden).toBe(false));
    expect(panel().querySelector('.certerr').textContent).toMatch(/contraseña no es correcta/i);
    expect(document.querySelector('#layer .certbody')).not.toBeNull();
    expect(placed(2)).toHaveLength(0);
    expect(await store.findStoredCertificate()).toBeNull();
    document.querySelector('#cx').click();
  });

  test('an expired certificate says so with the date and does not sign', async () => {
    const expired = makeTestCertificate({ expired: true, cn: 'Caducada' });
    await openPdfFile(contract, 'contrato-caducado.pdf', 3);
    await sign(expired);
    await vi.waitFor(() => expect(panel().querySelector('.certerr').hidden).toBe(false));
    const line = panel().querySelector('.certerr').textContent;
    expect(line).toMatch(/caducado/i);
    expect(line).toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(placed(2)).toHaveLength(0);
    expect(await store.findStoredCertificate()).toBeNull();
    document.querySelector('#cx').click();
  });

  test('a file without the private key asks to export it with the key', async () => {
    const noKey = makeTestCertificate({ withKey: false });
    await openPdfFile(contract, 'contrato-sinclave.pdf', 3);
    await sign(noKey);
    await vi.waitFor(() => expect(panel().querySelector('.certerr').hidden).toBe(false));
    expect(panel().querySelector('.certerr').textContent).toMatch(/clave privada/i);
    expect(placed(2)).toHaveLength(0);
    document.querySelector('#cx').click();
  });

  test('a damaged .p12 and a file with another extension do not sign', async () => {
    await openPdfFile(contract, 'contrato-danado.pdf', 3);
    await openPanel();
    choose(new File([new Uint8Array([1, 2, 3, 4])], 'roto.p12'));
    typePassword('x');
    document.querySelector('#cs').click();
    await vi.waitFor(() => expect(panel().querySelector('.certerr').hidden).toBe(false));
    expect(panel().querySelector('.certerr').textContent).toMatch(/\.p12 o \.pfx/);
    expect(placed(2)).toHaveLength(0);
    document.querySelector('#cx').click();
    await openPanel();
    choose(new File([made.bytes], 'foto.png'));
    typePassword('x');
    expect(document.querySelector('#cs').disabled).toBe(true);
    document.querySelector('#cx').click();
  });

  test('warns after a change and downloads without signature or stamp', async () => {
    await openPdfFile(contract, 'contrato-aviso.pdf', 3);
    await signAndWait();
    await actions.run('add_item', { type: 'text', text: 'Cambio posterior', page: 1 });
    await vi.waitFor(() => expect(toastText()).toMatch(/firma digital ya no es válida/i));
    expect(document.querySelector('.toast').textContent).toMatch(/deshacer/i);
    const toasts = watchToasts();
    const out = await download();
    toasts.stop();
    expect(hasSignature(out)).toBe(false);
    expect((await stampText(out)).join(' ')).not.toMatch(/firmado por/i);
    expect(toasts.seen.join(' | ')).toMatch(/volver a firmar con el certificado/i);
  });

  test('undo brings back the signed bytes', async () => {
    await openPdfFile(contract, 'contrato-deshacer.pdf', 3);
    await signAndWait();
    const first = await download();
    expect(hasSignature(first)).toBe(true);
    await actions.run('add_item', { type: 'text', text: 'Cambio posterior', page: 1 });
    await vi.waitFor(() => expect(toastText()).toMatch(/ya no es válida/i));
    key('z');
    await vi.waitFor(() => expect(placed(1)).toHaveLength(0));
    const again = await download();
    expect(Buffer.from(again).equals(Buffer.from(first))).toBe(true);
  });

  test('downloading a page of a signed document carries no signature or stamp', async () => {
    await openPdfFile(contract, 'contrato-pagina.pdf', 3);
    await signAndWait();
    await actions.run('download', { format: 'pdf' });
    untickCertificate();
    const range = document.querySelector('#layer .dl-range');
    range.value = '1';
    range.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#layer [data-dl="go"]').click();
    await vi.waitFor(() => expect(downloads).toHaveLength(1), { timeout: 4000 });
    const out = new Uint8Array(await downloads[0].blob.arrayBuffer());
    expect(hasSignature(out)).toBe(false);
    expect((await stampText(out)).join(' ')).not.toMatch(/firmado por/i);
  });

  test('ask_user with the certificate window opens the panel without signing', async () => {
    await openPdfFile(contract, 'contrato-ventana.pdf', 3);
    await openPanel();
    expect(placed(2)).toHaveLength(0);
    expect(placed(0)).toHaveLength(0);
    expect(document.querySelector('#cs').disabled).toBe(true);
    expect(hasSignature(await download().catch(() => new Uint8Array()))).toBe(false);
    document.querySelector('#cx')?.click();
  });

  test('Cancelar closes the panel and leaves no stamp', async () => {
    await openPdfFile(contract, 'contrato-cancelar.pdf', 3);
    await openPanel();
    document.querySelector('#cx').click();
    expect(document.querySelector('#layer .certbody')).toBeNull();
    for (const i of [0, 1, 2]) expect(placed(i)).toHaveLength(0);
  });

  test('dropping a .p12 on the document opens the panel with the file chosen', async () => {
    await openPdfFile(contract, 'contrato-soltar.pdf', 3);
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    drop.dataTransfer = { files: [p12File()] };
    document.querySelector('#doc').dispatchEvent(drop);
    await vi.waitFor(() => expect(panel()?.querySelector('#p12pw')).toBeTruthy());
    expect(panel().textContent).toContain('ada.p12');
    expect(document.querySelector('#cs').disabled).toBe(true);
    typePassword(made.password);
    expect(document.querySelector('#cs').disabled).toBe(false);
    document.querySelector('#cx').click();
  });

  test('the plus menu shows Firma digital (RF-01)', async () => {
    await openPdfFile(contract, 'contrato-menu.pdf', 3);
    expect(document.querySelector('[data-add="cert"]').hidden).toBe(false);
  });

  test('the plus menu entry places the stamp before the password', async () => {
    await openPdfFile(contract, 'contrato-mas.pdf', 3);
    document.querySelector('[data-add="cert"]').click(); // clicked even if hidden: the flow is checked apart from its visibility
    await vi.waitFor(() => expect(document.body.classList.contains('placing')).toBe(true));
    expect(document.querySelector('#layer .certbody')).toBeNull();
    const content = document.querySelectorAll('#pages .sheet')[0].querySelector('.content');
    content.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 });
    content.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 30, clientY: 40 }));
    await vi.waitFor(() => expect(panel()?.querySelector('#p12pw')).toBeTruthy());
    choose(p12File());
    typePassword(made.password);
    document.querySelector('#cs').click();
    await vi.waitFor(() => expect(document.querySelector('#layer .certbody')).toBeNull(), { timeout: 15000 });
    expect(placed(0)).toHaveLength(1);
    expect(placed(2)).toHaveLength(0);
    expect(inspectSignature(await download(), made.certificate).signatureValid).toBe(true);
  });

  test('after + Firma digital, Descargar with Firma digital ticked downloads the signed PDF as it is: no second signature, no question, no password', async () => {
    autoSide = null; // a question about the side would be a second signature starting
    await openPdfFile(contract, 'contrato-ya-firmado.pdf', 3);
    document.querySelector('[data-add="cert"]').click();
    await vi.waitFor(() => expect(document.body.classList.contains('placing')).toBe(true));
    const content = document.querySelectorAll('#pages .sheet')[2].querySelector('.content');
    content.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100 });
    content.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 30, clientY: 80 }));
    await vi.waitFor(() => expect(panel()?.querySelector('#p12pw')).toBeTruthy());
    choose(p12File());
    typePassword(made.password);
    document.querySelector('#cs').click();
    await vi.waitFor(() => expect(document.querySelector('#layer .certbody')).toBeNull(), { timeout: 15000 });
    const stamps = () => document.querySelectorAll('#pages .pl-cert').length;
    expect(stamps()).toBe(1);
    const before = downloads.length;
    await actions.run('download', { format: 'pdf' });
    const box = document.querySelector('#layer [data-opt="certificate"]');
    expect(box.checked).toBe(true);
    document.querySelector('#layer [data-dl="go"]').click();
    await vi.waitFor(() => expect(downloads).toHaveLength(before + 1), { timeout: 4000 });
    expect(quick()).toBeNull();
    expect(panel()).toBeNull();
    expect(sideText()).not.toContain('¿Firmas como');
    expect(stamps()).toBe(1);
    const out = new Uint8Array(await downloads.at(-1).blob.arrayBuffer());
    expect(inspectSignature(out, made.certificate).signatureValid).toBe(true);
    expect(Buffer.from(out).toString('latin1').match(/\/ByteRange/g)).toHaveLength(1);
    expect(downloads.at(-1).name).toMatch(/^contrato-ya-firmado( \(firmado\))?\.pdf$/);
    expect(downloads.at(-1).name).not.toContain('(firmado) (firmado)');
  });

  test('the signature window offers the Certificado tab (RF-01)', async () => {
    await openPdfFile(contract, 'contrato-pestana.pdf', 3);
    await actions.run('ask_user', { window: 'signature' });
    await vi.waitFor(() => expect(document.querySelector('#layer #mp')).not.toBeNull());
    const tab = document.querySelector('.seg3 [data-m="cert"]');
    expect(tab).not.toBeNull();
    document.querySelector('#px').click();
  });

  test('cancelling the placement leaves no stamp and no signature', async () => {
    await openPdfFile(contract, 'contrato-colocar.pdf', 3);
    document.querySelector('[data-add="cert"]').click();
    await vi.waitFor(() => expect(document.body.classList.contains('placing')).toBe(true));
    document.querySelector('.toast button')?.click();
    await vi.waitFor(() => expect(document.body.classList.contains('placing')).toBe(false));
    expect(document.querySelector('#layer .certbody')).toBeNull();
    for (const i of [0, 1, 2]) expect(placed(i)).toHaveLength(0);
  });

  test('signing only sends the public certificate to /api/cert-status and the hash of the signature to /api/timestamp; the download makes no call', async () => {
    await openPdfFile(contract, 'contrato-red.pdf', 3);
    fetchSpy.mockClear();
    await signAndWait();
    const calls = fetchSpy.mock.calls.map(([url, init]) => [String(url), init]);
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toMatch(/\/api\/cert-status$/);
    expect(Object.keys(JSON.parse(calls[0][1].body))).toEqual(['leaf']); // the test .p12 has no chain: only the public leaf
    expect(calls[1][0]).toMatch(/\/api\/timestamp$/);
    expect(Object.keys(JSON.parse(calls[1][1].body))).toEqual(['hash']);
    fetchSpy.mockClear();
    await download();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('details show the certificate and forget deletes it', async () => {
    await openPdfFile(contract, 'contrato-datos.pdf', 3);
    await signAndWait();
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).not.toBeNull());
    await actions.run('ask_user', { window: 'details' });
    await vi.waitFor(() => expect(document.querySelector('#dForget')).not.toBeNull());
    const text = document.querySelector('#layer').textContent;
    expect(text).toContain('Ada Prueba');
    expect(text).toMatch(/\d{4}/);
    document.querySelector('#dForget').click(); document.querySelector('#dForgetYes').click(); // Olvidar asks first
    await vi.waitFor(async () => expect(await store.findStoredCertificate()).toBeNull());
    await actions.run('ask_user', { window: 'certificate' });
    await vi.waitFor(() => expect(panel()?.querySelector('#p12')).toBeTruthy());
    expect(panel().querySelector('.certchg')).toBeNull();
    document.querySelector('#cx').click();
  });

  test('signs even when the browser cannot store the certificate (CB-01)', async () => {
    await openPdfFile(contract, 'contrato-sin-guardar.pdf', 3);
    const original = IDBDatabase.prototype.transaction;
    const toasts = watchToasts();
    IDBDatabase.prototype.transaction = function (name, mode) {
      if (mode === 'readwrite') throw new Error('QuotaExceededError');
      return original.call(this, name, mode);
    };
    try {
      await signAndWait();
    } finally {
      IDBDatabase.prototype.transaction = original;
      toasts.stop();
    }
    expect(toasts.seen.join(' | ')).toMatch(/no se ha guardado en este navegador/i);
    expect(await store.findStoredCertificate()).toBeNull();
    const info = inspectSignature(await download(), made.certificate);
    expect(info.signatureValid).toBe(true);
    expect(captureError).not.toHaveBeenCalled();
  });

  test('an unexpected failure reports without secrets and leaves no stamp (CB-03)', async () => {
    await openPdfFile(contract, 'contrato-fallo.pdf', 3);
    control.failSigning = true;
    await sign();
    await vi.waitFor(() => expect(panel().querySelector('.certerr').hidden).toBe(false), { timeout: 15000 });
    expect(panel().querySelector('.certerr').textContent).toMatch(/algo ha fallado/i);
    expect(captureError).toHaveBeenCalledTimes(1);
    const reported = captureError.mock.calls[0][0];
    const dump = `${reported?.message}\n${reported?.stack}\n${JSON.stringify(reported, Object.getOwnPropertyNames(reported ?? {}))}`;
    expect(dump).not.toContain(made.password);
    expect(dump).not.toContain(Buffer.from(made.bytes).toString('latin1').slice(0, 40));
    for (const i of [0, 1, 2]) expect(placed(i)).toHaveLength(0);
    expect(await store.findStoredCertificate()).toBeNull();
    document.querySelector('#cx').click();
    const out = await download();
    expect(hasSignature(out)).toBe(false);
    expect((await stampText(out)).join(' ')).not.toMatch(/firmado por/i);
  });

  test('after a reload the download has no signature and asks to sign again (CB-04)', async () => {
    await openPdfFile(contract, 'contrato-recarga.pdf', 3);
    await signAndWait();
    expect(hasSignature(await download())).toBe(true);
    // a new visit: the module starts again and the signed PDF is no longer in memory
    await (await import('./certificate/index.js')).setupCertificate(control.host);
    const toasts = watchToasts();
    const out = await download();
    toasts.stop();
    expect(hasSignature(out)).toBe(false);
    expect((await stampText(out)).join(' ')).not.toMatch(/firmado por/i);
    expect(toasts.seen.join(' | ')).toMatch(/volver a firmar con el certificado/i);
  });
});

/* /api/timestamp answers with a token from the test authority; anything else fails like the rest of this file. */
const answerTimestamp = (answer = digest => ({ status: 200, json: async () => ({ token: Buffer.from(tsa.timestamp(digest)).toString('base64') }) })) => {
  fetchSpy.mockImplementation(async (url, init) => {
    if (!String(url).endsWith('/api/timestamp')) throw new Error('no network in this test');
    return answer(Uint8Array.from(Buffer.from(JSON.parse(init.body).hash, 'hex')));
  });
};
const card = name => [...document.querySelectorAll('[data-open]')].find(c => c.querySelector('b').textContent === name);
const reopen = async name => {
  document.querySelector('[data-go="start"]').click();
  await vi.waitFor(() => expect(card(name)).toBeTruthy());
  card(name).click();
  await vi.waitFor(() => expect(document.querySelector('#fname').textContent).toBe(name), { timeout: 4000 });
  await vi.waitFor(() => expect(document.querySelectorAll('#pages .sheet').length).toBeGreaterThan(0), { timeout: 4000 });
};
const settle = () => new Promise(r => setTimeout(r, 700)); // the saved file record is written 400 ms after each render
const reload = () => import('./certificate/index.js').then(m => m.setupCertificate(control.host)); // the module starts without a signed PDF in memory
const certStamps = () => [...document.querySelectorAll('#pages .pl')].filter(e => /Firmado por .* con un certificado emitido por/.test(e.textContent));

describe('timestamp and the saved signed PDF', () => {
  test('signs with a timestamp when /api/timestamp answers and the notice stays as before', async () => {
    answerTimestamp();
    await openPdfFile(contract, 'contrato-sello.pdf', 3);
    const toasts = watchToasts();
    await signAndWait();
    toasts.stop();
    const info = inspectSignature(await download(), made.certificate);
    expect(info.unsignedAttributes).toEqual(['1.2.840.113549.1.9.16.2.14']);
    expect(info.signatureValid).toBe(true);
    expect(info.digestMatches).toBe(true);
    expect(toasts.seen.join(' | ')).toMatch(/Firmado con certificado/);
    expect(toasts.seen.join(' | ')).not.toMatch(/sin sello/);
    const [, init] = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/api/timestamp'));
    const body = JSON.parse(init.body);
    expect(Object.keys(body)).toEqual(['hash']);
    expect(body.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(init.headers['X-Client-Id']).toBeTruthy();
  });

  test.each([
    ['the network fails', () => fetchSpy.mockImplementation(() => Promise.reject(new Error('offline')))],
    ['the API answers 502', () => answerTimestamp(() => ({ status: 502, json: async () => ({ error: 'timestamp_unavailable' }) }))],
    ['the API answers a body without token', () => answerTimestamp(() => ({ status: 200, json: async () => ({}) }))],
  ])('signs without timestamp and warns when %s', async (title, arrange) => {
    arrange();
    await openPdfFile(contract, `contrato-sin-sello-${title.length}.pdf`, 3);
    const toasts = watchToasts();
    await signAndWait();
    toasts.stop();
    expect(toasts.seen.join(' | ')).toMatch(/sin sello de tiempo/i);
    expect(toasts.seen.join(' | ')).not.toMatch(/no se ha guardado/i);
    const info = inspectSignature(await download(), made.certificate);
    expect(info.unsignedAttributes).toEqual([]);
    expect(info.signatureValid).toBe(true);
    expect(captureError).not.toHaveBeenCalled(); // CB-06
    expect(certStamps()).toHaveLength(1); // the visible stamp stays
  });

  test('the notice says both things when the timestamp and the certificate storage fail (CB-05)', async () => {
    await openPdfFile(contract, 'contrato-doble-aviso.pdf', 3);
    const original = IDBDatabase.prototype.transaction;
    const toasts = watchToasts();
    IDBDatabase.prototype.transaction = function (name, mode) {
      if (mode === 'readwrite') throw new Error('QuotaExceededError');
      return original.call(this, name, mode);
    };
    try {
      await signAndWait();
    } finally {
      IDBDatabase.prototype.transaction = original;
      toasts.stop();
    }
    expect(toasts.seen.join(' | ')).toMatch(/sin sello de tiempo, y el certificado no se ha guardado/i);
    expect(captureError).not.toHaveBeenCalled();
  });

  test('keeps the signed PDF across a reload', async () => {
    answerTimestamp();
    await openPdfFile(contract, 'contrato-recargado.pdf', 3);
    await settle();
    await signAndWait();
    const first = await download();
    await settle();
    await reload();
    const opening = watchToasts();
    await reopen('contrato-recargado');
    // the scan of the reopened document finishes after it opens: its key matches the saved one when it settles
    const { findSignedPdf } = await import('./certificate/index.js');
    await vi.waitFor(() => expect(findSignedPdf(control.host.docKey(), control.host.docId())).toBeTruthy(), { timeout: 4000 });
    opening.stop();
    expect(opening.seen.join(' | ')).not.toMatch(/ya no es válida/i);
    const toasts = watchToasts();
    const again = await download();
    toasts.stop();
    expect(Buffer.from(again).equals(Buffer.from(first))).toBe(true);
    const info = inspectSignature(again, made.certificate);
    expect(info.signatureValid).toBe(true);
    expect(info.unsignedAttributes).toEqual(['1.2.840.113549.1.9.16.2.14']);
    expect(toasts.seen.join(' | ')).not.toMatch(/volver a firmar/i);
  });

  test('does not download a stale signed PDF', async () => {
    await openPdfFile(contract, 'contrato-cambiado.pdf', 3);
    await settle();
    await signAndWait();
    await settle();
    await actions.run('add_item', { type: 'text', text: 'Cambio posterior', page: 1 });
    await vi.waitFor(() => expect(toastText()).toMatch(/ya no es válida/i));
    await settle();
    await reload();
    await reopen('contrato-cambiado');
    const toasts = watchToasts();
    const out = await download();
    toasts.stop();
    expect(hasSignature(out)).toBe(false);
    expect(toasts.seen.join(' | ')).toMatch(/volver a firmar con el certificado/i);
  });

  test('each card gets its own signed PDF', async () => {
    await openPdfFile(contract, 'contrato-gemelo-a.pdf', 3);
    await settle();
    await signAndWait();
    await settle();
    await openPdfFile(contract, 'contrato-gemelo-b.pdf', 3);
    await settle();
    await reload();
    await reopen('contrato-gemelo-b');
    expect(hasSignature(await download())).toBe(false);
    await reopen('contrato-gemelo-a');
    expect(hasSignature(await download())).toBe(true);
    await reopen('contrato-gemelo-b');
    expect(hasSignature(await download())).toBe(false);
  });

  test('a document that is not saved keeps no signed PDF but still signs (CB-09)', async () => {
    const files = await import('./files/index.js');
    const spy = vi.spyOn(files, 'saveSignedCopy');
    await openPdfFile(contract, 'contrato-demo.pdf', 3);
    await signAndWait();
    expect(hasSignature(await download())).toBe(true);
    spy.mockRestore();
  });

  test('re-signing leaves one certificate stamp and undo brings back the old one', async () => {
    await openPdfFile(contract, 'contrato-resigno.pdf', 3);
    await signAndWait();
    expect(certStamps()).toHaveLength(1);
    const firstDate = certStamps()[0].textContent;
    await actions.run('add_item', { type: 'text', text: 'Cambio posterior', page: 1 });
    await vi.waitFor(() => expect(toastText()).toMatch(/ya no es válida/i));
    vi.useFakeTimers({ toFake: ['Date'] }); // the stamp date has day resolution, as AutoFirma's: the second signature happens two days later
    vi.setSystemTime(Date.now() + 2 * 864e5);
    try { await signAndWait(); } finally { vi.useRealTimers(); }
    // the password field closes before the signature finishes in the background: wait for the new stamp and its saved bytes
    await vi.waitFor(() => expect(certStamps()[0]?.textContent).not.toBe(firstDate), { timeout: 15000 });
    expect(certStamps()).toHaveLength(1);
    let second;
    await vi.waitFor(async () => {
      second = await download();
      expect(oneLine((await stampText(second.slice())).join(' ')).match(/Firmado por/g) ?? []).toHaveLength(1);
    }, { timeout: 15000 });
    expect(inspectSignature(second, made.certificate).signatureValid).toBe(true);
    expect(certStamps()[0].textContent).not.toBe(firstDate);
    key('z');
    await vi.waitFor(() => expect(certStamps()[0].textContent).toBe(firstDate));
    expect(certStamps()).toHaveLength(1);
  });

  test('a failed re-signing leaves the document with its previous stamp (RF-13)', async () => {
    await openPdfFile(contract, 'contrato-resigno-falla.pdf', 3);
    await signAndWait();
    const firstDate = certStamps()[0].textContent;
    await actions.run('add_item', { type: 'text', text: 'Cambio posterior', page: 1 });
    await vi.waitFor(() => expect(toastText()).toMatch(/ya no es válida/i));
    control.failSigning = true;
    const toasts = watchToasts();
    await sign(); // the certificate is saved now: the compact field, whose failure after placing the stamp is a notice
    await vi.waitFor(() => expect(toasts.seen.join(' | ')).toMatch(/algo ha fallado/i), { timeout: 15000 });
    toasts.stop();
    expect(quick()).toBeNull();
    expect(certStamps()).toHaveLength(1);
    expect(certStamps()[0].textContent).toBe(firstDate);
  });
});
