import { describe, expect, test, vi } from 'vitest';
import { ATTACH, MAX_IMAGE_BYTES, MAX_PDF_BYTES, MAX_TEXT_BYTES, checkAttachment, cleanText, detailsLine, fitImages, kindOf, readAttachment } from './attach.js';
import { labeledDetails, readAll } from './details-chat.js';

// Fictional data only.
const LUCIA = { name: 'Lucía Gómez Pardo', dni: '48392716A', address: 'Calle Mayor 3 2ºB, 28013 Madrid', phone: '612 345 678' };
const file = (name, size, type = '') => ({ name, size, type, text: async () => '' });

describe('what can be attached', () => {
  test.each([
    ['dni.jpg', 'image/jpeg', 'image'], ['captura.PNG', '', 'image'], ['foto.heic', '', 'image'], ['otro contrato.pdf', 'application/pdf', 'pdf'],
    ['datos.txt', 'text/plain', 'text'], ['hoja.xlsx', '', null], ['nota.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', null],
  ])('%s is %s', (name, type, kind) => {
    expect(kindOf({ name, type })).toBe(kind);
  });

  test('each kind has its own maximum and says it in one short line', () => {
    expect(checkAttachment([file('a.jpg', MAX_IMAGE_BYTES, 'image/jpeg')])).toEqual({ ok: true, kind: 'image' });
    expect(checkAttachment([file('a.jpg', MAX_IMAGE_BYTES + 1, 'image/jpeg')])).toEqual({ ok: false, error: 'Máximo 10 MB' });
    expect(checkAttachment([file('a.pdf', MAX_PDF_BYTES)])).toEqual({ ok: true, kind: 'pdf' });
    expect(checkAttachment([file('a.pdf', MAX_PDF_BYTES + 1)])).toEqual({ ok: false, error: 'Máximo 5 MB' });
    expect(checkAttachment([file('a.txt', MAX_TEXT_BYTES)])).toEqual({ ok: true, kind: 'text' });
    expect(checkAttachment([file('a.txt', MAX_TEXT_BYTES + 1)])).toEqual({ ok: false, error: 'Máximo 100 KB' });
  });

  test('one file at a time, of a kind it reads, not empty', () => {
    expect(checkAttachment([file('a.jpg', 10), file('b.jpg', 10)]).error).toBe(ATTACH.one);
    expect(checkAttachment([file('a.zip', 10)]).error).toBe(ATTACH.wrongType);
    expect(checkAttachment([file('a.jpg', 0, 'image/jpeg')]).error).toBe(ATTACH.unreadable);
    expect(checkAttachment([]).error).toBe(ATTACH.wrongType);
  });
});

describe('the text of a file', () => {
  test('loses its question marks and extra spaces, and is cut at 2000 characters', () => {
    expect(cleanText('¿Nombre?   Lucía\r\n\n  DNI\t48392716A ')).toBe('Nombre Lucía\nDNI 48392716A');
    expect(cleanText('x'.repeat(5000))).toHaveLength(2000);
  });

  test('the details read in an image become one labelled line the chat reads back the same', () => {
    const line = detailsLine(LUCIA);
    expect(line).toBe('Nombre Lucía Gómez Pardo, DNI 48392716A, Domicilio Calle Mayor 3 2ºB, 28013 Madrid, Teléfono 612 345 678');
    expect(labeledDetails(line).values).toEqual(LUCIA);
    expect(readAll(line).values).toMatchObject({ name: LUCIA.name, dni: LUCIA.dni });
    expect(detailsLine({ name: ' ', email: 'lucia@example.com' })).toBe('Correo lucia@example.com');
  });

  test('a scanned PDF sends the pages that fit in one request, at least the first', () => {
    const page = size => ({ data: 'x'.repeat(size) });
    expect(fitImages([page(800_000), page(800_000), page(800_000)])).toHaveLength(2);
    expect(fitImages([page(2_500_000), page(10)])).toHaveLength(1);
  });
});

describe('reading an attached file', () => {
  const deps = (over = {}) => ({
    readText: vi.fn(async () => 'Lucía Gómez Pardo, 48392716A'),
    readPdf: vi.fn(async () => ({ pageCount: 1, text: 'Contrato. Lucía Gómez Pardo, DNI 48392716A', images: [] })),
    image: vi.fn(async () => ({ media_type: 'image/jpeg', data: 'abc', bytes: 3 })),
    client: { read: vi.fn(async () => ({ ok: true, values: LUCIA, text: 'Lucía Gómez Pardo' })) },
    ...over,
  });

  test('a .txt and a PDF with text are read here, without the API', async () => {
    const d = deps();
    expect(await readAttachment(file('datos.txt', 40, 'text/plain'), d)).toEqual({ ok: true, kind: 'text', text: 'Lucía Gómez Pardo, 48392716A' });
    expect(await readAttachment(file('otro.pdf', 4000, 'application/pdf'), d)).toEqual({ ok: true, kind: 'pdf', text: 'Contrato. Lucía Gómez Pardo, DNI 48392716A' });
    expect(d.client.read).not.toHaveBeenCalled();
  });

  test('a PDF the chip already read is not read again', async () => {
    const d = deps();
    await readAttachment(file('otro.pdf', 4000), { ...d, pre: { pageCount: 5, text: 'DNI 48392716A', images: [] } });
    expect(d.readPdf).not.toHaveBeenCalled();
  });

  test('a photo goes to the API made smaller, and a very heavy one smaller still', async () => {
    const d = deps();
    expect(await readAttachment(file('dni.jpg', 3_000_000, 'image/jpeg'), d)).toEqual({ ok: true, kind: 'image', text: 'Lucía Gómez Pardo', values: LUCIA });
    expect(d.client.read).toHaveBeenCalledWith([{ media_type: 'image/jpeg', data: 'abc', bytes: 3 }]);
    const heavy = deps({ image: vi.fn(async (f, opts) => ({ data: 'x', bytes: opts ? 900_000 : 1_500_000 })) });
    await readAttachment(file('dni.png', 9_000_000, 'image/png'), heavy);
    expect(heavy.image).toHaveBeenLastCalledWith(expect.anything(), { side: 1100 });
  });

  test('a scanned PDF sends its pages as images', async () => {
    const d = deps({ readPdf: vi.fn(async () => ({ pageCount: 2, text: '', images: [{ data: 'p1' }, { data: 'p2' }] })) });
    await readAttachment(file('escaneo.pdf', 4000), d);
    expect(d.client.read).toHaveBeenCalledWith([{ data: 'p1' }, { data: 'p2' }]);
  });

  test.each([
    ['missing', ATTACH.noServer], ['too_big', 'Máximo 10 MB'], ['limited', ATTACH.limited], ['paused', ATTACH.limited], ['unavailable', ATTACH.failed],
  ])('the API answering %s says it in one line', async (reason, line) => {
    const d = deps({ client: { read: async () => ({ ok: false, reason }) } });
    expect(await readAttachment(file('dni.jpg', 100, 'image/jpeg'), d)).toEqual({ ok: false, error: line });
  });

  test('without the API, a .txt and a PDF with text still work', async () => {
    const d = deps({ client: { read: async () => ({ ok: false, reason: 'missing' }) } });
    expect((await readAttachment(file('datos.txt', 40), d)).ok).toBe(true);
    expect((await readAttachment(file('otro.pdf', 4000), d)).ok).toBe(true);
    expect((await readAttachment(file('dni.jpg', 100), d)).error).toBe('Para leer imágenes falta actualizar el servidor. Escribe los datos.');
  });

  test('nothing found, or a file it cannot open, is one line', async () => {
    expect(await readAttachment(file('dni.jpg', 100), deps({ client: { read: async () => ({ ok: true, values: {}, text: '' }) } })))
      .toEqual({ ok: false, error: 'No encuentro datos en la imagen. Escríbelos o prueba con otra.' });
    expect((await readAttachment(file('vacío.txt', 10), deps({ readText: async () => '  ¿? ' }))).error).toBe(ATTACH.nothing.file);
    expect((await readAttachment(file('roto.pdf', 10), deps({ readPdf: async () => { throw new Error('damaged'); } }))).error).toBe(ATTACH.unreadable);
    expect((await readAttachment(file('a.heic', 10), deps({ image: async () => { throw new Error('heic'); } }))).error).toBe(ATTACH.unreadable);
    expect((await readAttachment(file('enorme.pdf', MAX_PDF_BYTES + 1), deps())).error).toBe('Máximo 5 MB');
  });
});
