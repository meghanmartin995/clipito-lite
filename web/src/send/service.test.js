import { describe, expect, test } from 'vitest';
import {
  MAX_BLANKS, blocksSend, blanksOf, buttonText, cardText, cleanName, cleanReason, firstEmptyBlank, fitSize, mainText, marksOfBlanks, offersSend, pendingSends, pickSignerSpot, signerSpotOf,
  momentText, phoneSignatureUrl, placeBlank, pngSize, recordRows, sendAction, sendContext, sendModes, shareAlive, signLink, signatureItem, signerRule, tokenOf, viewLink,
  NO_STAMP, STAMP_LABEL,
} from './service.js';

const png = (w, h) => {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  new DataView(bytes.buffer).setUint32(16, w);
  new DataView(bytes.buffer).setUint32(20, h);
  return bytes;
};

describe('link and names', () => {
  test('the token goes after the #', () => {
    expect(signLink('https://lite.clipito.app/', 'abc_-1')).toBe('https://lite.clipito.app/firmar/#abc_-1');
    expect(tokenOf('#abc')).toBe('abc');
    expect(tokenOf('')).toBe('');
    expect(tokenOf(undefined)).toBe('');
  });

  test('cleanName trims, collapses spaces and stops at 80', () => {
    expect(cleanName('  Laura   Martín ')).toBe('Laura Martín');
    expect(cleanName('   ')).toBe('');
    expect(cleanName('x'.repeat(100))).toHaveLength(80);
    expect(cleanReason('  no me convence ')).toBe('no me convence');
    expect(cleanReason('y'.repeat(600))).toHaveLength(500);
  });
});

describe('where the other person signs', () => {
  const spots = [{ page: 2, x: 30, y: 80 }, { page: 2, x: 70, y: 80, align: 'start', w: 20 }];

  test('the first site that is not mine, 1-based, with the centre of the signature', () => {
    expect(pickSignerSpot({ spots, mine: { page: 2, x: 30, y: 80 } })).toEqual({ page: 3, x: 80, y: 80 });
    expect(pickSignerSpot({ spots, mine: { page: 2, x: 70, y: 80 } })).toEqual({ page: 3, x: 30, y: 80 });
  });

  test('without my own site, or with no other site, there is none', () => {
    expect(pickSignerSpot({ spots, mine: null })).toBeNull();
    expect(pickSignerSpot({ spots: [spots[0]], mine: { page: 2, x: 30.4, y: 80.2 } })).toBeNull();
    expect(pickSignerSpot({ spots: [], mine: { page: 0, x: 1, y: 1 } })).toBeNull();
    expect(pickSignerSpot()).toBeNull();
  });
});

describe('blanks', () => {
  const pages = [{ id: 'a:0' }, { id: 'a:1' }];
  const fills = {
    'a:0': [{ id: 1, kind: 'gap', key: 'name', x: 50.123, base: 700, w: 120, size: 11, value: 'Ana' }],
    'a:1': [
      { id: 2, kind: 'field', key: 'dni', name: 'dni_f', x: 20, base: 400, w: 90, size: 10, value: '  ' },
      { id: 3, kind: 'gap', key: 'email', x: 20, base: 300, w: 90, size: 10, value: '' },
    ],
  };

  test('the empty ones, with the page 1-based and the baseline as y', () => {
    expect(blanksOf(pages, fills)).toEqual([
      { page: 2, kind: 'field', key: 'dni', name: 'dni_f', x: 20, y: 400, w: 90, size: 10 },
      { page: 2, kind: 'gap', key: 'email', x: 20, y: 300, w: 90, size: 10 },
    ]);
    expect(blanksOf(pages, undefined)).toEqual([]);
  });

  test('at most 20', () => {
    const many = { 'a:0': Array.from({ length: 30 }, (_, i) => ({ kind: 'gap', key: 'name', x: i, base: 1, w: 5, size: 9, value: '' })) };
    expect(blanksOf(pages, many)).toHaveLength(MAX_BLANKS);
  });

  test('the box of a blank over an upright page and over a turned one', () => {
    const blank = { x: 100, y: 700, w: 100, size: 10 };
    const up = placeBlank(blank, { w: 600, h: 800, rot: 0 });
    expect(up.left).toBeCloseTo(100 / 6, 5);
    expect(up.width).toBeCloseTo(100 / 6, 5);
    expect(up.height).toBeCloseTo((12 / 800) * 100, 5);
    expect(up.top).toBeCloseTo(((800 - 700 - 10) / 800) * 100, 5);
    const turned = placeBlank(blank, { w: 600, h: 800, rot: 90 });
    expect(turned.rotate).toBe(90);
    expect(turned.size).toBeCloseTo((10 / 800) * 100, 5);
  });

  test('a text that does not fit gets smaller, never under 6', () => {
    const blank = { w: 52, size: 10 };
    const measure = (text, size) => text.length * size * 0.5;
    expect(fitSize('abc', blank, measure)).toBe(10);
    expect(fitSize('a'.repeat(20), blank, measure)).toBe(6);
    expect(fitSize('a'.repeat(12), blank, measure)).toBeCloseTo(8.33, 1);
  });

  test('what she wrote: form values by name, the rest as text after the blank starts', () => {
    const blanks = [{ page: 1, kind: 'field', name: 'f1', x: 10, y: 20, w: 100, size: 10 }, { page: 2, kind: 'gap', x: 30, y: 40, w: 100, size: 10 }, { page: 2, kind: 'gap', x: 5, y: 6, w: 50, size: 10 }];
    const marks = marksOfBlanks(blanks, ['Ana', ' Calle 1 ', ''], () => 1);
    expect(marks.fields).toEqual({ f1: 'Ana' });
    expect(marks.texts).toEqual([{ page: 2, x: 31, y: 40, size: 10, text: 'Calle 1' }]);
    expect(firstEmptyBlank(blanks, ['Ana', 'x', ''])).toBe(2);
    expect(firstEmptyBlank(blanks, ['a', 'b', 'c'])).toBe(-1);
  });
});

describe('the signature image', () => {
  test('reads the size of a PNG', () => {
    expect(pngSize(png(200, 80))).toEqual({ w: 200, h: 80 });
    expect(pngSize(new Uint8Array([1, 2, 3]))).toEqual({ w: 0, h: 0 });
  });

  test('centre in fractions of the page and a size in fractions of its width', () => {
    const item = signatureItem({ x: 25, y: 80 }, png(300, 100));
    expect(item).toMatchObject({ kind: 'image', x: 0.25, y: 0.8 });
    expect(item.h).toBeCloseTo(0.09, 5);
    expect(item.w).toBeCloseTo(0.27, 5);
    const wide = signatureItem({ x: 50, y: 50 }, png(1000, 100));
    expect(wide.w).toBeCloseTo(0.35, 5);
    expect(wide.h).toBeCloseTo(0.035, 5);
    expect(signatureItem({ x: 1, y: 1 }, new Uint8Array(3))).toBeNull();
  });

  // the last page of the storage-unit sample as the signer gets it: the site of «Fdo. La arrendadora» and its line, A4 (595 x 842)
  const A4 = { w: 595.28, h: 841.89 };
  const tall = h => h * (A4.w / A4.h) * 100; // a height in page widths, in % of the page height
  const text = (t, x, x1, y) => ({ page: 2, x, x1, y, y0: y - 1.3, y1: y + 0.4, text: t });
  const trastero = [
    text('En Valladolid, a ____ de ______________ de 2026.', 10.1, 50.8, 11.9),
    text('Fdo. La arrendadora', 10.1, 26.2, 17.4), text('Fdo. El arrendatario', 43.8, 59.4, 17.4),
    text('______________________', 10.1, 31.7, 22.9), text('______________________', 44.4, 66, 22.9),
  ];
  const site = { page: 3, x: 20.88, y: 20.17 };
  const rule = trastero[3];
  const boxOf = item => ({ x0: (item.x - item.w / 2) * 100, x1: (item.x + item.w / 2) * 100, y0: item.y * 100 - tall(item.h) / 2, y1: item.y * 100 + tall(item.h) / 2 });

  test('the line of the signer\'s site: the underscores under it, in its column, on its page', () => {
    expect(signerRule(site, trastero).line).toBe(rule);
    expect(signerRule({ ...site, x: 55 }, trastero).line).toBe(trastero[4]);
    expect(signerRule({ ...site, page: 2 }, trastero)).toBeNull();
    expect(signerRule({ ...site, x: 38 }, trastero)).toBeNull(); // between the two columns
    expect(signerRule({ ...site, y: 5 }, trastero)).toBeNull(); // more than 12 % above the line
    // a label with its blanks on the same line: the underlined part after it
    const own = { page: 0, x: 10, x1: 60, y: 50, y0: 49, y1: 50.5, text: 'Firma del titular: ______________' };
    expect(signerRule({ page: 1, x: 50, y: 50 }, [own])).toMatchObject({ x: 10 + 50 * 19 / 33, x1: 60, line: own });
    expect(signerRule({ page: 1, x: 20, y: 50 }, [own])).toBeNull();
  });

  test('the signer\'s signature fits its line: no wider, centred, its lower edge on it, clear of the label, inside the page', () => {
    // the live retest: a wide drawing came out 208 x 34 pt from x 20 pt, wider than the 128 pt line and past the margin
    for (const [w, h] of [[1040, 170], [600, 240], [300, 200]]) {
      const item = signatureItem(site, png(w, h), { lines: trastero, size: A4 });
      const box = boxOf(item);
      const where = `${w}x${h}`;
      expect(item.w * 100, where).toBeLessThanOrEqual(rule.x1 - rule.x + 1e-9);
      expect(Math.abs(item.x * 100 - (rule.x + rule.x1) / 2), where).toBeLessThanOrEqual(1);
      expect(box.x0, where).toBeGreaterThanOrEqual(rule.x - 1e-9);
      expect(box.y1, where).toBeGreaterThanOrEqual(rule.y0);
      expect(box.y1, where).toBeLessThanOrEqual(rule.y1 + tall(item.h) / 2 + 1e-9);
      const label = trastero[1];
      expect(box.y0 >= label.y1 || box.x0 >= label.x1, `${where} over the label`).toBe(true);
      const start = signatureItem({ x: 50, y: 50 }, png(w, h));
      expect(item.w / start.w, where).toBeLessThanOrEqual(2.5);
      expect(item.w / start.w, where).toBeGreaterThanOrEqual(0.3);
    }
  });

  test('a small signature grows to its line, never more than 2.5 times', () => {
    const wide = [text('______________________________________________', 10, 90, 60)];
    const at = { page: 3, x: 50, y: 57 };
    const start = signatureItem(at, png(200, 100));
    const item = signatureItem(at, png(200, 100), { lines: wide, size: A4 });
    expect(item.w / start.w).toBeCloseTo(2.5, 5);
    expect(item.w * 100).toBeLessThanOrEqual(80);
    expect(item.x).toBeCloseTo(0.5, 5);
    const short = [text('__________', 40, 60, 60)];
    const fit = signatureItem(at, png(200, 100), { lines: short, size: A4 });
    expect(fit.w * 100).toBeLessThanOrEqual(20 + 1e-9);
    expect(fit.w * 100).toBeGreaterThan(19);
  });

  test('with no room above the line the signature is centred on it', () => {
    const crowded = [text('Fdo. La arrendadora', 10, 40, 59.6), text('______________________', 10, 40, 60.5)];
    const item = signatureItem({ page: 3, x: 25, y: 60 }, png(600, 200), { lines: crowded, size: A4 });
    expect(item.y * 100).toBeCloseTo(60.5, 5);
  });

  test('without a line, or without the lines of the page, it keeps its size inside the page', () => {
    const item = signatureItem({ page: 3, x: 1, y: 99 }, png(1000, 100), { lines: [], size: A4 });
    expect(item.w).toBeCloseTo(0.35, 5);
    expect(item.x - item.w / 2).toBeGreaterThanOrEqual(0);
    expect(item.y * 100 + tall(item.h) / 2).toBeLessThanOrEqual(100);
    const noSize = signatureItem(site, png(1000, 100), { lines: trastero });
    expect(noSize.w).toBeCloseTo(0.35, 5);
    expect(noSize.x - noSize.w / 2).toBeGreaterThanOrEqual(0);
  });
});

describe('texts of the state', () => {
  const entry = status => ({ signer: 'Laura', status });

  test('the button, the main button and the card', () => {
    expect(buttonText(null)).toBe('Enviar');
    expect(buttonText(entry('waiting'))).toBe('Esperando a Laura');
    expect(buttonText(entry('signed'))).toBe('Firmado por Laura');
    expect(buttonText(entry('declined'))).toBe('No firmado · Enviar de nuevo');
    expect(mainText(null)).toBe('Enviar');
    expect(mainText(entry('waiting'))).toBe('Enviar a Laura');
    expect(mainText({ status: 'declined' })).toBe('No firmado · Enviar de nuevo');
    expect(mainText(entry('declined'))).toBe('No firmado · Enviar de nuevo');
    expect(cardText(null)).toBe('');
    expect(cardText(entry('waiting'))).toBe('Esperando a Laura');
    expect(cardText(entry('signed'))).toBe('Firmado');
    expect(cardText(entry('declined'))).toBe('No firmado');
  });

  test('Enviar is the main button only when I signed and there is another site, and it was not sent', () => {
    const base = { isReal: true, hasCert: false, signed: true, hasSite: true, entry: null };
    expect(offersSend(base)).toBe(true);
    expect(offersSend({ ...base, entry: entry('declined') })).toBe(true);
    for (const off of [{ isReal: false }, { hasCert: true }, { signed: false }, { hasSite: false }, { entry: entry('waiting') }, { entry: entry('signed') }]) {
      expect(offersSend({ ...base, ...off })).toBe(false);
    }
  });

  test('a document only sent to read: «Enviado a Laura» on its card until the link expires, Enviar on the buttons', () => {
    const now = Date.parse('2026-12-16T10:00:00Z');
    const shared = { signer: 'Laura', status: 'shared', expiresAt: '2026-12-23T10:00:00Z' };
    expect(cardText(shared, now)).toBe('Enviado a Laura');
    expect(cardText(shared, Date.parse('2026-12-23T10:00:00Z'))).toBe('');
    expect(shareAlive(shared, now)).toBe(true);
    expect(shareAlive({ ...shared, expiresAt: undefined }, now)).toBe(true);
    expect(shareAlive(entry('waiting'), now)).toBe(false);
    expect(buttonText(shared)).toBe('Enviar');
    expect(mainText(shared)).toBe('Enviar');
    expect(sendAction(shared)).toBe('window');
    expect(pendingSends(['f'], () => shared)).toEqual([]);
  });

  test('Enviar is never the main button without a site for someone else, also after only sending it to read', () => {
    const base = { isReal: true, hasCert: false, signed: true, hasSite: true, entry: { signer: 'Laura', status: 'shared' } };
    expect(offersSend(base)).toBe(true);
    expect(offersSend({ ...base, hasSite: false })).toBe(false);
    expect(offersSend({ ...base, hasSite: false, entry: null })).toBe(false);
  });

  test('the window opens on «Para que firme» with a site for someone else, also without one, and only shares a certified document', () => {
    expect(sendModes({ hasSite: true })).toEqual({ modes: ['sign', 'share'], mode: 'sign' });
    expect(sendModes({ hasSite: false })).toEqual({ modes: ['sign', 'share'], mode: 'sign' });
    expect(sendModes({ hasSite: true, certified: true })).toEqual({ modes: ['share'], mode: 'share' });
  });

  test('what pressing Enviar does', () => {
    expect(sendAction(null)).toBe('window');
    expect(sendAction(entry('declined'))).toBe('window');
    expect(sendAction(entry('waiting'))).toBe('copy');
    expect(sendAction(entry('signed'))).toBe('record');
  });
});

describe('the link to read', () => {
  test('goes to /ver/ with the token after the #', () => {
    expect(viewLink('https://lite.clipito.app/', 'VIEW')).toBe('https://lite.clipito.app/ver/#VIEW');
  });
});

describe('sendContext: the state of the send for the ask box', () => {
  const sentAt = new Date(2026, 11, 15, 10, 30).getTime();
  const signedAt = new Date(2026, 11, 15, 10, 42).toISOString();

  test('a moment in local time, in words', () => {
    expect(momentText(sentAt)).toBe('15 de diciembre de 2026, a las 10:30');
    expect(momentText(signedAt)).toBe('15 de diciembre de 2026, a las 10:42');
    expect(momentText(undefined)).toBe('');
    expect(momentText('no es una fecha')).toBe('');
  });

  test('signed: to whom it went, when, and when she signed', () => {
    expect(sendContext({ signer: 'Laura', status: 'signed', sentAt, record: { signerName: 'Laura', signedAt } })).toBe([
      'Estado del envío a firmar de este documento:',
      'Enviado a Laura el 15 de diciembre de 2026, a las 10:30.',
      'Laura firmó el 15 de diciembre de 2026, a las 10:42.',
    ].join('\n'));
  });

  test('waiting and declined say so, with the reason', () => {
    expect(sendContext({ signer: 'Laura', status: 'waiting', sentAt })).toContain('Laura aún no ha firmado.');
    expect(sendContext({ signer: 'Laura', status: 'declined', sentAt, reason: 'El importe no es el acordado' }))
      .toContain('Laura no va a firmar. Motivo: «El importe no es el acordado».');
    expect(sendContext({ signer: 'Laura', status: 'declined', sentAt, reason: '' })).toMatch(/Laura no va a firmar\.$/);
    expect(sendContext({ signer: 'Laura', status: 'signed', sentAt, record: null })).toMatch(/Laura ya ha firmado\.$/);
  });

  test('CB-03: nothing when the document was not sent', () => {
    expect(sendContext(null)).toBe('');
    expect(sendContext({ signer: 'Laura', status: 'other' })).toBe('');
  });
});

describe('the signature from the phone', () => {
  const base64 = btoa(String.fromCharCode(...png(40, 20)));

  test('a PNG becomes an image address', () => {
    expect(phoneSignatureUrl(base64)).toBe(`data:image/png;base64,${base64}`);
  });

  test('anything that is not a PNG in base64 is refused', () => {
    expect(phoneSignatureUrl('')).toBeNull();
    expect(phoneSignatureUrl(null)).toBeNull();
    expect(phoneSignatureUrl(btoa('<svg onload=alert(1)>'))).toBeNull();
    expect(phoneSignatureUrl(`${base64}" onerror="x`)).toBeNull();
    expect(phoneSignatureUrl('data:image/png;base64,AAAA')).toBeNull();
  });

  test('a PNG over 300 KB is refused', () => {
    expect(phoneSignatureUrl(`iVBORw0KGgo${'A'.repeat(420_000)}`)).toBeNull();
  });
});

describe('the certificate goes last', () => {
  test('a document signed with a certificate is not sent, new or after a refusal', () => {
    expect(blocksSend({ hasCert: true, entry: null })).toBe(true);
    expect(blocksSend({ hasCert: true, entry: { status: 'declined' } })).toBe(true);
  });

  test('nothing blocks without a certificate, or when the send already exists', () => {
    expect(blocksSend({ hasCert: false, entry: null })).toBe(false);
    expect(blocksSend({ hasCert: true, entry: { status: 'waiting' } })).toBe(false);
    expect(blocksSend({ hasCert: true, entry: { status: 'signed' } })).toBe(false);
  });
});

describe('the record rows', () => {
  const record = { signerName: 'Laura', signedAt: '2026-12-15T10:00:00Z', documentSha256: 'a', signedSha256: 'b' };

  test('with a stamp, the last row carries the time and the authority', () => {
    const rows = recordRows({ ...record, timestamp: { time: '2026-12-15T10:00:01Z', authority: 'tsa.example.test' } });
    expect(rows.map(r => r.label)).toEqual(['Firmado por', 'Cuándo', 'Huella del documento enviado', 'Huella del documento firmado', 'Sello de tiempo RFC 3161 (no cualificado)']);
    expect(rows.at(-1)).toEqual({ label: STAMP_LABEL, value: '2026-12-15T10:00:01Z, tsa.example.test', time: '2026-12-15T10:00:01Z', authority: 'tsa.example.test' });
  });

  test('without a stamp, the row says there is none', () => {
    for (const timestamp of [null, undefined]) {
      const last = recordRows({ ...record, timestamp }).at(-1);
      expect(last).toEqual({ label: STAMP_LABEL, value: NO_STAMP });
      expect(last.time).toBeUndefined();
    }
  });
});

describe('pendingSends', () => {
  test('gives the files whose send waits, each once and in order', () => {
    const kept = { a: { status: 'waiting' }, b: { status: 'signed' }, c: { status: 'declined' }, d: { status: 'waiting' } };
    const find = id => kept[id] ?? null;
    expect(pendingSends(['d', 'a', 'b', 'c', 'x', 'd', '', null], find)).toEqual(['d', 'a']);
    expect(pendingSends(undefined, find)).toEqual([]);
  });
});

describe('signerSpotOf', () => {
  const line = { page: 0, x: 11, y: 60, align: 'start', w: 29 }; // the one line of an authorisation, from 11 % to 40 % of the width
  const mine = { page: 0, x: 11, y: 60, spot: line };
  test('the other site when there is one, as pickSignerSpot', () => {
    expect(signerSpotOf({ spots: [line, { page: 0, x: 70, y: 60 }], mine, signed: { page: 0, x: 25, y: 58 } })).toEqual({ page: 1, x: 70, y: 60 });
  });
  test('her signature on the only site: the other goes beside it, never on top', () => {
    expect(signerSpotOf({ spots: [line], mine, signed: { page: 0, x: 25.5, y: 58 } })).toEqual({ page: 1, x: 60.5, y: 58 });
  });
  test('no room to the right: under it', () => {
    expect(signerSpotOf({ spots: [line], mine, signed: { page: 0, x: 75, y: 58 } })).toEqual({ page: 1, x: 75, y: 68 });
  });
  test('her signature elsewhere on the page: her site is free, the signer chooses (as before)', () => {
    expect(signerSpotOf({ spots: [line], mine, signed: { page: 0, x: 25, y: 20 } })).toBeNull();
  });
  test('sent without her signature: no site, the signer chooses (as before)', () => {
    expect(signerSpotOf({ spots: [line], mine, signed: null })).toBeNull();
  });
});
