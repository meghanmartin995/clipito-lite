import 'fake-indexeddb/auto';
import './test-support/test-env.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, test, vi } from 'vitest';
import { asFile } from './test-support/fixtures.js';

vi.mock('./pdf/pdf.worker.js?worker&url', async () => {
  const { pathToFileURL } = await import('node:url');
  const { resolve: at } = await import('node:path');
  return { default: pathToFileURL(at(process.cwd(), 'src/pdf/pdf.worker.js')).href };
});
// jsdom has no canvas: the view and the handwriting render are replaced
vi.mock('./pdf/view.js', () => ({
  mountPage: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
  mountMini: (el, page) => { el.dataset.real = `${page.src}:${page.n}`; },
}));
vi.mock('./pdf/images.js', async importActual => ({ ...(await importActual()), pagePng: async () => new Blob(['png'], { type: 'image/png' }) }));
vi.mock('./sign/render.js', async importActual => {
  const { PNG } = await import('pngjs');
  const png = new Uint8Array(PNG.sync.write(new PNG({ width: 4, height: 1 })));
  return { ...(await importActual()), handPng: async () => ({ png, w: 4, h: 1 }), textPng: async () => ({ png, w: 4, h: 1 }) };
});

const root = resolve(__dirname, '../..');
const idsOf = html => {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return [...doc.querySelectorAll('[id]')].map(e => e.id).sort();
};
const indexHtml = readFileSync(resolve(root, 'web/app/index.html'), 'utf8');
const protoHtml = readFileSync(resolve(root, 'prototype.html'), 'utf8');
// ids that live in the static markup, ignoring the <script> content
const staticIds = html => idsOf(html.replace(/<script[\s\S]*?<\/script>/g, ''));
// the simulated phone of the signer was retired: whoever signs uses /firmar/
const RETIRED = ['juanDone', 'juanNo', 'juanPad', 'signer', 'signerFoot', 'signerHead', 'signerScroll'];

let actions;
const $ = sel => document.querySelector(sel);
const $$ = sel => [...document.querySelectorAll(sel)];

beforeAll(async () => {
  const doc = new DOMParser().parseFromString(indexHtml, 'text/html');
  doc.body.querySelectorAll('script').forEach(s => s.remove());
  document.body.innerHTML = doc.body.innerHTML;
  window.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  localStorage.setItem('clipito.signing', JSON.stringify({ signature: { text: 'Ana Pérez', png: null, ink: '#1f2a6b' }, initials: 'AP' }));
  actions = await import('./actions.js');
  const { start } = await import('./prototype/app.js');
  start();
});

describe('web app', () => {
  test('index has the same ids as the prototype', () => {
    expect(staticIds(indexHtml)).toEqual(staticIds(protoHtml).filter(id => !RETIRED.includes(id)));
    expect(staticIds(indexHtml)).not.toContain('signer');
  });

  test('título Clipito Lite y Archivos sin ejemplos', () => {
    expect(new DOMParser().parseFromString(indexHtml, 'text/html').title).toBe('Clipito Lite');
    expect($$('[data-open]')).toHaveLength(0);
  });

  test('el inicio sin archivos oculta Tus archivos y su aviso', () => {
    expect($('.files').hidden).toBe(true);
    expect($('#noFiles').hidden).toBe(true);
  });

  test('a file over 50 MB is refused before it is read, in one short line', async () => {
    const input = $('#fileIn');
    const big = new File([new Uint8Array(8)], 'enorme.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 126 * 1024 * 1024 });
    Object.defineProperty(input, 'files', { value: [big], configurable: true });
    input.dispatchEvent(new Event('change'));
    await vi.waitFor(() => expect($('.toast')?.textContent).toContain('Máximo 50 MB'));
    expect($$('#rail .thumb')).toHaveLength(0);
  });

  test('prototype registers valid tool names', () => {
    const names = actions.registered();
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(actions.TOOL_NAMES).toContain(n);
    expect(names).toEqual(expect.arrayContaining(['fill', 'sign', 'download']));
  });

  test('main button calls run with its mode', () => {
    const spy = vi.fn(() => ({ ok: true }));
    actions.register('fill', spy);
    const main = document.querySelector('#main');
    expect(main.textContent).toContain('Rellenar por mí');
    main.click();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  const fakeApi = toolCalls => vi.stubGlobal('fetch', vi.fn(async () => ({
    status: 200,
    json: async () => ({ blocked: false, message: '', tool_calls: toolCalls }),
  })));
  const askBox = async text => {
    document.querySelector('#askIn').value = text;
    document.querySelector('#askForm').dispatchEvent(new Event('submit', { cancelable: true }));
  };

  test('ask box: sends the request to the API and runs the returned calls with run', async () => {
    const spy = vi.fn(() => ({ ok: true }));
    actions.register('download', spy);
    fakeApi([{ name: 'download', input: { format: 'pdf' } }]);
    await askBox('descárgalo en pdf');
    await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(spy.mock.calls[0][0]).toEqual({ format: 'pdf' });
    expect(fetch.mock.calls[0][0]).toMatch(/\/api\/ask$/);
    vi.unstubAllGlobals();
  });

  test('ask box: an answer call shows its text with textContent', async () => {
    fakeApi([{ name: 'answer', input: { text: '<b>hola</b>' } }]);
    await askBox('qué es esto?');
    await vi.waitFor(() => expect(document.querySelector('#askOut .answer span')?.textContent).toBe('<b>hola</b>'), { timeout: 3000 });
    expect(document.querySelector('#askOut b')).toBeNull();
    vi.unstubAllGlobals();
  });

  const hashTo = async hash => {
    location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    await vi.waitFor(() => expect($('#start').classList.contains('on') || $('#doc').classList.contains('on')).toBe(true));
  };

  test('a doc hash without a real pdf shows the start view', async () => {
    for (const hash of ['#doc', '#nope']) {
      await hashTo(hash);
      expect($('#start').classList.contains('on')).toBe(true);
      expect($('#doc').classList.contains('on')).toBe(false);
      expect(location.hash).toBe('#start');
    }
  });

  describe('con un PDF real firmado', () => {
    const contract = new Uint8Array(readFileSync(resolve(root, 'docs/samples/contrato-servicios.pdf')));

    test('con un PDF real, Enviar se ve; el móvil no; el certificado sí', async () => {
      const input = $('#fileIn');
      Object.defineProperty(input, 'files', { value: [asFile(contract, 'contrato-servicios.pdf')], configurable: true });
      input.dispatchEvent(new Event('change'));
      await vi.waitFor(() => expect($$('#rail .thumb')).toHaveLength(3), { timeout: 4000 });
      expect($('#sendBtn').hidden).toBe(false);
      expect($('#sendBtn').textContent).toContain('Enviar');
      // the details do not decide the side: Firmar por mí asks, and the answer signs
      const signed = actions.run('sign', {});
      const side = () => [...document.querySelectorAll('.convo-chips button')].find(b => b.textContent === 'profesional');
      await vi.waitFor(() => expect(side()).toBeTruthy(), { timeout: 4000 });
      side().click();
      expect(await signed).toEqual({ ok: true });
      await vi.waitFor(() => expect($$('#pages .pl').length).toBeGreaterThan(0), { timeout: 4000 });
      // I signed and the contract has another site: Enviar is the main button; Descargar stays beside it
      await vi.waitFor(() => expect($('#main').textContent).toContain('Enviar'), { timeout: 4000 });
      expect($('#sendBtn').hidden).toBe(true);
      expect($('#dlSplit').hidden).toBe(false);
      expect($$('[data-act="send"], [data-act="remind"]')).toHaveLength(0);
      expect($('[data-add="cert"]').hidden).toBe(false);
      expect(actions.registered()).toEqual(expect.arrayContaining(['send', 'remind']));
      await actions.run('ask_user', { window: 'signature' });
      await vi.waitFor(() => expect($('#sigBody')).not.toBeNull());
      expect($('#layer .seg3').textContent).toContain('Escribir');
      expect($('#layer [data-m="phone"]')).not.toBeNull(); // a computer: jsdom has a fine pointer
      expect($('#layer [data-m="cert"]')).toBeNull();
      expect($('#layer').textContent).not.toMatch(/Certificado/);
      $('#px').click();
    });

    test('la pestaña Móvil solo está con puntero fino', async () => {
      const real = window.matchMedia;
      window.matchMedia = query => ({ matches: !query.includes('pointer: fine'), media: query });
      await actions.run('ask_user', { window: 'signature' });
      await vi.waitFor(() => expect($('#sigBody')).not.toBeNull());
      expect($('#layer [data-m="phone"]')).toBeNull();
      $('#px').click();
      window.matchMedia = real;
    });

    test('la pestaña Móvil muestra un QR real y guarda la firma que llega del móvil', async () => {
      const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
      let asked = 0;
      const calls = [];
      const statuses = [];
      const answer = (status, body) => { statuses.push(status); return { ok: status < 400, status, json: async () => body }; };
      vi.stubGlobal('fetch', vi.fn(async (url, init = {}) => {
        const path = new URL(url).pathname;
        const method = init.method ?? 'GET';
        calls.push(`${method} ${path}`);
        if (path.endsWith('/phone')) return answer(201, { signer_token: 'PHONE-SIGNER', sender_token: 'PHONE-SENDER', expires_at: 'e' });
        // while the phone has not signed the state answers 200 «waiting»; the signature is asked for only once it is «signed»
        if (method === 'GET' && path.endsWith('/sender')) {
          asked += 1;
          return answer(200, { kind: 'signature', status: asked < 2 ? 'waiting' : 'signed', signer_name: '', sent_at: 's', answered_at: null, reason: '', record: null, expires_at: 'e' });
        }
        if (path.endsWith('/sender/signature')) return asked >= 2 ? answer(200, { png: PNG_B64 }) : answer(409, { error: 'not_signed' });
        return answer(404, { error: 'not_found' });
      }));
      await actions.run('ask_user', { window: 'signature' });
      await vi.waitFor(() => expect($('#sigBody')).not.toBeNull());
      $('#layer [data-m="phone"]').click();
      await vi.waitFor(() => expect($('#phoneQr svg path')).not.toBeNull());
      expect($('#layer').innerHTML).not.toContain('PHONE-SIGNER');
      expect(calls).toEqual(['POST /api/sign-requests/phone']); // no document goes up
      $('#layer [data-m="write"]').click(); // another tab: nothing is asked any more
      const before = asked;
      await new Promise(resolve => setTimeout(resolve, 2300));
      expect(asked).toBe(before);
      $('#layer [data-m="phone"]').click();
      await vi.waitFor(() => expect($('#layer')).toBeTruthy());
      await vi.waitFor(() => expect($('.toast')?.textContent).toContain('Firma cambiada'), { timeout: 9000 });
      expect(JSON.parse(localStorage.getItem('clipito.signing')).signature.png).toBe(`data:image/png;base64,${PNG_B64}`); // saved as my signature
      expect($('#layer').children).toHaveLength(0);
      expect(calls.every(c => c.includes('/api/sign-requests/'))).toBe(true);
      expect(calls.filter(c => c.endsWith('/sender/signature'))).toEqual(['POST /api/sign-requests/sender/signature']);
      expect(statuses.every(status => status < 400)).toBe(true); // nothing answered with an error while it waited
      vi.unstubAllGlobals();
    }, 20000);

    test('la caja abre Enviar con el nombre y no envía nada hasta pulsar Copiar enlace', async () => {
      const fetchSpy = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({ error: 'not_found' }) }));
      vi.stubGlobal('fetch', fetchSpy);
      expect(await actions.run('send', { signer: 'Laura' })).toEqual({ ok: true });
      await vi.waitFor(() => expect($('#sendWho')).not.toBeNull());
      expect($('#sendWho').value).toBe('Laura');
      expect(await actions.run('ask_user', { window: 'signer' })).toEqual({ ok: true });
      // only the question of which channels the code to sign has: nothing is uploaded
      expect(fetchSpy.mock.calls.filter(([, init]) => init?.method !== 'GET')).toEqual([]);
      $('#sendCancel').click();
      expect($('#layer').children).toHaveLength(0);
      vi.unstubAllGlobals();
    });

    test('sin nombre, Copiar enlace no sube nada y lleva al campo', async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      await actions.run('send', {});
      await vi.waitFor(() => expect($('#sendWho')).not.toBeNull());
      $('#sendWho').value = '   ';
      $('#sendGo').click();
      expect(document.activeElement).toBe($('#sendWho'));
      expect($('#sendError').hidden).toBe(false);
      expect(fetchSpy.mock.calls.filter(([, init]) => init?.method !== 'GET')).toEqual([]);
      $('#sendCancel').click();
      vi.unstubAllGlobals();
    });

    test('las tarjetas de Archivos llevan solo el nombre', () => {
      const cards = $$('[data-open]').filter(c => !c.hidden);
      expect(cards).toHaveLength(1);
      expect(cards[0].querySelector('b').textContent).toBe('contrato-servicios');
      expect(cards[0].querySelector('.fst')).toBeNull();
      expect(cards[0].textContent).not.toMatch(/irmado|Esperando|falta tu firma/);
    });

    describe('enviar a firmar', () => {
      const answers = {};
      const apiStub = () => vi.fn(async (url, init = {}) => {
        const path = new URL(url).pathname;
        const key = `${init.method ?? 'GET'} ${path}`;
        const reply = answers[key];
        if (!reply) return { ok: false, status: 404, json: async () => ({ error: 'not_found' }) };
        return { ok: true, status: 200, json: async () => reply, arrayBuffer: async () => reply.bytes.buffer.slice(reply.bytes.byteOffset, reply.bytes.byteOffset + reply.bytes.byteLength) };
      });
      const sendAs = async name => {
        await actions.run('send', { signer: name });
        await vi.waitFor(() => expect($('#sendWho')).not.toBeNull());
        $('#sendGo').click();
        await vi.waitFor(() => expect($('#sendLink')?.value).toMatch(/\/firmar\/#SIGNER-TOKEN$/), { timeout: 8000 });
      };

      test('Copiar enlace sube el documento y deja Esperando a Laura', async () => {
        const writeText = vi.fn(async () => {});
        Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
        answers['POST /api/sign-requests'] = { signer_token: 'SIGNER-TOKEN', sender_token: 'SENDER-TOKEN', expires_at: '2027-01-14T00:00:00Z' };
        const fetchSpy = apiStub();
        vi.stubGlobal('fetch', fetchSpy);
        await sendAs('Laura');
        const [url, init] = fetchSpy.mock.calls.find(([u]) => new URL(u).pathname === '/api/sign-requests');
        expect(init.method).toBe('POST');
        expect(init.headers['X-Client-Id']).toBeTruthy();
        const body = JSON.parse(init.body);
        expect(body).toMatchObject({ document_name: 'contrato-servicios', signer_name: 'Laura' });
        expect(body.spot).toMatchObject({ page: expect.any(Number) });
        expect(atob(body.document).startsWith('%PDF-')).toBe(true);
        expect(url).not.toContain('SIGNER-TOKEN');
        expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\/firmar\/#SIGNER-TOKEN$/));
        $('#sendGo').click();
        expect($('#sendBtn').hidden).toBe(false);
        expect($('#sendBtn').textContent).toBe('Enviar');
        expect($('#main').textContent).not.toContain('Enviar');
        expect(JSON.parse(localStorage.getItem('clipito.sends'))).toBeTruthy();
        vi.unstubAllGlobals();
      });

      test('la tarjeta del archivo dice que espera', async () => {
        answers['GET /api/sign-requests/sender'] = { kind: 'document', status: 'waiting', signer_name: 'Laura', sent_at: 'x', answered_at: null, reason: null, record: null, expires_at: 'z' };
        const fetchSpy = apiStub();
        vi.stubGlobal('fetch', fetchSpy);
        $('[data-go="start"]').click();
        await vi.waitFor(() => expect($('#start').classList.contains('on')).toBe(true));
        expect($('[data-open] .fst').textContent).toBe('Esperando a Laura');
        // Archivos asks for the state of the send at once. Its answer is in before the next test opens the file: while Archivos
        // asks, the open file does not ask for the same send, and would only ask again 20 s later.
        await vi.waitFor(() => expect(fetchSpy.mock.settledResults.some(r => r.type === 'fulfilled')).toBe(true));
        await new Promise(resolve => { setTimeout(resolve, 0); }); // the rest of that look runs on promises alone
        vi.unstubAllGlobals();
      });

      test('cuando Laura firma, tu copia es el PDF firmado, sin la hoja del registro, y Deshacer no lo quita', async () => {
        const record = { signer_name: 'Laura', signed_at: '2026-12-15T10:00:00Z', document_sha256: 'a'.repeat(64), signed_sha256: 'b'.repeat(64) };
        answers['GET /api/sign-requests/sender'] = { kind: 'document', status: 'signed', signer_name: 'Laura', sent_at: 'x', answered_at: 'y', reason: null, record, expires_at: 'z' };
        answers['GET /api/sign-requests/sender/document'] = { bytes: contract };
        vi.stubGlobal('fetch', apiStub());
        const before = 3;
        const files = await import('./files/index.js');
        const [saved] = await files.listFiles();
        const replaced = saved.sources;
        expect(replaced.length).toBeGreaterThan(0);
        expect(await files.findSource(replaced[0])).toBeDefined();
        // opening the file asks for the state of its send
        $('[data-open]').click();
        await vi.waitFor(() => expect($('#sendBtn').dataset.send).toBe('signed'), { timeout: 8000 });
        expect($('#sendBtn').hidden).toBe(false);
        await vi.waitFor(() => expect($('.toast')?.textContent).toContain('Laura ha firmado. Ya están las dos firmas.'));
        // the file is saved with the signed original and the one it replaced is gone from IndexedDB
        await vi.waitFor(async () => {
          const [now] = await files.listFiles();
          expect(now.sources).not.toContain(replaced[0]);
          expect(await files.findSource(replaced[0])).toBeUndefined();
          expect(await files.findSource(now.sources[0])).toBeDefined();
        });
        await actions.run('undo', {});
        await actions.run('redo', {});
        expect($('#sendBtn').textContent).toBe('Enviar');
        expect($$('#pages .sheet')).toHaveLength(before); // the record is not a page of the signed copy
        $('#sendBtn').click();
        expect($('#layer h2').textContent).toBe('Registro de firma');
        expect($('#layer').textContent).toContain('b'.repeat(64));
        expect($('#recordDownload').textContent).toBe('Descargar registro');
        $('#recordClose').click();
        $('[data-go="start"]').click();
        await vi.waitFor(() => expect($('[data-open] .fst').textContent).toBe('Firmado'));
        vi.unstubAllGlobals();
      });

      test('quitar el archivo borra su envío y Deshacer lo trae de vuelta', () => {
        const sends = () => Object.keys(JSON.parse(localStorage.getItem('clipito.sends') ?? '{}'));
        expect(sends()).toHaveLength(1);
        expect($('[data-open] .frm').getAttribute('aria-label')).toBe('Eliminar');
        $('[data-open] .frm').click();
        expect(sends()).toHaveLength(0);
        $('.toast button').click();
        expect(sends()).toHaveLength(1);
      });
    });
  });
});

describe('the answers of the box', () => {
  test('an answer the box replaces stays in the thread (an answer given while the fill asked, then «Rellenado.»)', async () => {
    await actions.run('answer', { text: 'La renta es de 420 € al mes.' });
    await actions.run('answer', { text: 'Rellenado.' });
    expect($('#convoList').textContent).toContain('La renta es de 420 € al mes.');
    expect($('#askOut').textContent).toContain('Rellenado.');
  });

});

describe('forgetting', () => {
  test('forget removes the own key', async () => {
    localStorage.setItem('clipito.own-key', 'sk-ant-propia-123456');
    localStorage.setItem('clipito.details', JSON.stringify({ name: 'Ana', dni: '', address: '', email: '', phone: '', iban: '' }));
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 204 })));
    $('#myData').click();
    await vi.waitFor(() => expect($('#dForget')).not.toBeNull());
    $('#dForget').click(); $('#dForgetYes').click(); // Olvidar asks first
    await vi.waitFor(() => expect(localStorage.getItem('clipito.details')).toBeNull());
    expect(localStorage.getItem('clipito.own-key')).toBeNull();
    expect($('#askForm .ownkey-btn')?.classList.contains('on') ?? false).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('the focus of the windows', () => {
  const frames = n => new Promise(done => { const tick = left => (left ? requestAnimationFrame(() => tick(left - 1)) : done()); tick(n); });
  const open = async () => {
    localStorage.setItem('clipito.details', JSON.stringify({ name: '', dni: '', address: '', email: '', phone: '', iban: '' }));
    $('#myData').click();
    await vi.waitFor(() => expect($('#d_name')).not.toBeNull());
  };
  const close = () => { $('#dx')?.click(); };

  test('the modal focuses its first field once and never after the person types', async () => {
    await open();
    await vi.waitFor(() => expect(document.activeElement.id).toBe('d_name'));
    // the person moves to the DNI and types while the window is drawn again
    $('#d_dni').focus();
    $('#d_dni').value = '12345678Z';
    $('#d_dni').dispatchEvent(new Event('input', { bubbles: true }));
    await frames(3);
    expect(document.activeElement.id).toBe('d_dni');
    expect($('#d_name').value).toBe('');
    expect($('#d_dni').value).toBe('12345678Z');
    close();
  });

  // the shortcuts window has no field and nothing focused by its own view: only modal() decides its focus
  const shortcuts = () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })); return $('#kx'); };

  test('untouched, the modal focuses its main button once, a frame after opening', async () => {
    const button = shortcuts();
    expect(document.activeElement).not.toBe(button);
    await vi.waitFor(() => expect(document.activeElement).toBe(button));
    button.click();
  });

  test.each(['pointerdown', 'focusin', 'input'])('a %s before the first frame cancels the initial focus', async type => {
    const button = shortcuts();
    button.dispatchEvent(new Event(type, { bubbles: true }));
    await frames(3);
    expect(document.activeElement).not.toBe(button);
    button.click();
  });

  test('coming back from another tab, the first click on the backdrop keeps the window and what was typed; the next one closes it (#220)', async () => {
    const now = vi.spyOn(Date, 'now');
    await open();
    $('#d_name').value = 'Laura';
    now.mockReturnValue(Date.now() + 1000); // past the first 400 ms, when a click on the backdrop closes the window
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
    const scrim = $('#layer .scrim');
    scrim.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    scrim.click();
    expect($('#d_name')?.value).toBe('Laura');
    scrim.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    scrim.click();
    expect($('#layer .modal')).toBeNull();
    now.mockRestore();
  });

  test('the initial focus does not move a field that already has it', async () => {
    await open();
    $('#d_address').focus();
    await frames(3);
    expect(document.activeElement.id).toBe('d_address');
    close();
  });
});
