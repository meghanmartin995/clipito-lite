import { describe, expect, test, vi } from 'vitest';
import { askPages, askUntilAwake, changesDocument, clipAnswer, countAnswer, DAILY_LIMIT, documentText, HIDDEN_VALUE, isLimited, pageHeading, maskDetails, MAX_ANSWER_LENGTH, pageLines, rate, runAsk, runOnDevice, splitPages, stepsToUndo, translateDocument, unmaskDetails, withSendStatus } from './service.js';

const details = { name: 'Ana Pérez', dni: '12345678Z', address: '', email: 'ana@x.es' };

describe('masking', () => {
  test('masks saved details and skips empty ones', () => {
    expect(maskDetails('Ana Pérez, 12345678Z, ana@x.es, calle', details)).toBe('{{name}}, {{dni}}, {{email}}, calle');
    expect(maskDetails('texto', { name: '' })).toBe('texto');
  });

  test('masks the longest value first', () => {
    expect(maskDetails('ana@x.es', { name: 'ana', email: 'ana@x.es' })).toBe('{{email}}');
  });

  test('masks a saved detail whatever its case, accents and line breaks', () => {
    const saved = { name: 'Laura Martín Ruiz', address: 'Calle del Pez 14, 28004 Madrid' };
    expect(maskDetails('Firmado: LAURA MARTIN\nRUIZ.', saved)).toBe('Firmado: {{name}}.');
    expect(maskDetails('laura  martín ruiz y Laura Martín Ruiz', saved)).toBe('{{name}} y {{name}}');
    expect(maskDetails('Domicilio: Calle del Pez 14,\n28004 MADRID', saved)).toBe('Domicilio: {{address}}');
    // text already in decomposed form keeps the rest as it was
    expect(maskDetails('Sra. Lau\u0301ra Marti\u0301n Ruiz, vecina', saved)).toBe('Sra. {{name}}, vecina');
  });

  test('DNI, phone and IBAN are found with or without spaces, dots or dashes', () => {
    const saved = { dni: '12345678Z', phone: '600 111 222', iban: 'ES91 2100 0418 4502 0005 1332' };
    expect(maskDetails('DNI 12.345.678-z, tel. 600111222', saved)).toBe('DNI {{dni}}, tel. {{phone}}');
    expect(maskDetails('Móvil: 600-11-12-22', saved)).toBe('Móvil: {{phone}}');
    expect(maskDetails('IBAN: ES9121000418450200051332.', saved)).toBe('IBAN: {{iban}}.');
  });

  test('a detail glued to the next word is masked, and a marker already in the text is left alone', () => {
    expect(maskDetails('Ana Pérez RuizFdo. El profesional', { name: 'Ana Pérez Ruiz' })).toBe('{{name}}Fdo. El profesional');
    expect(maskDetails('DNI12345678Z', { dni: '12345678Z' })).toBe('DNI{{dni}}');
    expect(maskDetails('ema@x.es y Ema', { email: 'ema@x.es', name: 'Ema' })).toBe('{{email}} y {{name}}');
  });

  test('unmasks deeply without changing the input', () => {
    const input = { text: 'Hola {{name}}', list: ['{{dni}}', 3], other: '{{address}} {{iban}} {{nope}}' };
    const copy = JSON.parse(JSON.stringify(input));
    expect(unmaskDetails(input, details)).toEqual({
      text: 'Hola Ana Pérez', list: ['12345678Z', 3], other: '{{address}} {{iban}} {{nope}}',
    });
    expect(input).toEqual(copy);
  });
});

describe('counter', () => {
  test('the daily limit is 50 per person', () => {
    expect(DAILY_LIMIT).toBe(50);
  });

  test('only a 429 of the same day marks the day as limited, not the count', () => {
    expect(isLimited({ day: 'a', used: DAILY_LIMIT }, 'a')).toBe(false);
    expect(isLimited({ day: 'a', used: 1, limited: true }, 'a')).toBe(true);
    expect(isLimited({ day: 'a', used: 1, limited: true }, 'b')).toBe(false);
  });

  test('counts 200 not blocked and 502 only', () => {
    const usage = { day: 'a', used: 7 };
    expect(countAnswer(usage, 'a', { ok: true, blocked: false })).toEqual({ day: 'a', used: 8 });
    expect(countAnswer(usage, 'a', { ok: true, blocked: true })).toEqual({ day: 'a', used: 7 });
    expect(countAnswer(usage, 'a', { ok: false, reason: 'unavailable', counted: true })).toEqual({ day: 'a', used: 8 });
    expect(countAnswer(usage, 'a', { ok: false, reason: 'unavailable', counted: false })).toEqual({ day: 'a', used: 7 });
    expect(countAnswer(usage, 'b', { ok: true, blocked: false })).toEqual({ day: 'b', used: 1 });
  });

  test('a blocked answer counts only when the model planned it', () => {
    const usage = { day: 'a', used: 7 };
    expect(countAnswer(usage, 'a', { ok: true, blocked: true, route: 'llm' })).toEqual({ day: 'a', used: 8 });
    expect(countAnswer(usage, 'a', { ok: true, blocked: true, route: null })).toEqual({ day: 'a', used: 7 });
  });

  test('an answer planned by rules does not count, as in the API', () => {
    const usage = { day: 'a', used: 7 };
    expect(countAnswer(usage, 'a', { ok: true, blocked: false, route: 'rules' })).toEqual(usage);
    expect(countAnswer({ day: 'a', used: DAILY_LIMIT }, 'a', { ok: true, blocked: false, route: 'rules' })).toEqual({ day: 'a', used: DAILY_LIMIT });
    expect(countAnswer(usage, 'a', { ok: true, blocked: false, route: 'llm' })).toEqual({ day: 'a', used: 8 });
  });

  test('limited fills the day and marks it', () => {
    expect(countAnswer({ day: 'a', used: 1 }, 'a', { ok: false, reason: 'limited' })).toEqual({ day: 'a', used: DAILY_LIMIT, limited: true });
  });

  test('the mark stays for the rest of the day and goes the next day', () => {
    const limited = { day: 'a', used: DAILY_LIMIT, limited: true };
    expect(countAnswer(limited, 'a', { ok: true, blocked: false, route: 'llm' })).toEqual({ day: 'a', used: DAILY_LIMIT + 1, limited: true });
    expect(countAnswer(limited, 'b', { ok: true, blocked: false, route: 'llm' })).toEqual({ day: 'b', used: 1 });
  });
});

function setup(result, runImpl) {
  const order = [];
  const deps = {
    client: { ask: vi.fn(async () => result) },
    run: vi.fn(async (name, input) => { order.push(name); return runImpl ? runImpl(name, input) : { ok: true }; }),
    details: () => details,
    pageText: () => 'Ana Pérez vive aquí',
    pageCount: () => 2,
    isIdle: () => true,
    wait: vi.fn(async () => {}),
    onStep: vi.fn(),
    captureError: vi.fn(),
  };
  return { deps, order };
}
const ok = toolCalls => ({ ok: true, blocked: false, toolCalls });

describe('runAsk', () => {
  test('sends masked page text and runs the calls in order with unmasked input', async () => {
    const { deps, order } = setup(ok([
      { name: 'fill', input: {} },
      { name: 'add_item', input: { type: 'text', text: '{{name}}' } },
      { name: 'answer', input: { text: 'hecho' } },
    ]));
    const out = await runAsk('hazlo', deps);
    expect(deps.client.ask).toHaveBeenCalledWith({ request: 'hazlo', pageText: '{{name}} vive aquí', pageCount: 2 });
    expect(order).toEqual(['fill', 'add_item', 'answer']);
    expect(deps.run).toHaveBeenNthCalledWith(2, 'add_item', { type: 'text', text: 'Ana Pérez' });
    // each step comes with its tool and input, so the bar can say what it is doing while it runs
    expect(deps.onStep.mock.calls).toEqual([[1, 2, { name: 'fill', input: {} }], [2, 2, { name: 'add_item', input: { type: 'text', text: '{{name}}' } }]]);
    expect(out).toMatchObject({ kind: 'done', steps: 2 });
  });

  test('sends the saved signature state when the dependency exists', async () => {
    const { deps } = setup(ok([]));
    deps.hasSignature = () => false;
    await runAsk('x', deps);
    expect(deps.client.ask).toHaveBeenCalledWith({ request: 'x', pageText: '{{name}} vive aquí', pageCount: 2, hasSignature: false });
  });

  test('sends what the person added when the dependency exists', async () => {
    const { deps } = setup(ok([]));
    deps.items = () => [{ type: 'date', page: 1, id: 'k2', text: '16/12/2026' }];
    await runAsk('quita la fecha', deps);
    expect(deps.client.ask).toHaveBeenCalledWith(expect.objectContaining({ items: [{ type: 'date', page: 1, id: 'k2', text: '16/12/2026' }] }));
  });

  test('sends the pages, the current page and the state of the send when pages() exists, with the saved details masked', async () => {
    const { deps } = setup(ok([]));
    deps.pages = async () => ({ pages: [{ n: 1, text: 'Titular: Ana Pérez' }, { n: 2, text: 'Firma' }], current: 2, status: ' Enviado a Laura. ' });
    await runAsk('x', deps);
    expect(deps.client.ask).toHaveBeenCalledWith({
      request: 'x',
      pages: [{ n: 1, text: 'Titular: {{name}}' }, { n: 2, text: 'Firma' }],
      currentPage: 2,
      note: 'Enviado a Laura.',
      pageCount: 2,
    });
    // without a send there is no note
    deps.pages = async () => ({ pages: [{ n: 1, text: 'Uno' }], current: 1, status: '' });
    await runAsk('y', deps);
    expect(deps.client.ask).toHaveBeenLastCalledWith({ request: 'y', pages: [{ n: 1, text: 'Uno' }], currentPage: 1, pageCount: 2 });
  });

  test('masks the saved details in the request too', async () => {
    const { deps } = setup(ok([{ name: 'fill', input: {} }]));
    await runAsk('Rellena con ANA PEREZ y su teléfono', deps);
    expect(deps.client.ask).toHaveBeenCalledWith({ request: 'Rellena con {{name}} y su teléfono', pageText: '{{name}} vive aquí', pageCount: 2 });
  });

  test('tells which steps changed the document, with the model, for the AI mark', async () => {
    const { deps } = setup({ ...ok([
      { name: 'fill', input: {} },
      { name: 'find_text', input: { text: 'x' } },
      { name: 'add_item', input: { type: 'text', text: 'hola' } },
      { name: 'download', input: {} },
      { name: 'answer', input: { text: 'hecho' } },
    ]), model: 'claude-haiku-5-5' });
    deps.onChange = vi.fn();
    await runAsk('hazlo', deps);
    expect(deps.onChange.mock.calls).toEqual([[{ tool: 'fill', model: 'claude-haiku-5-5' }], [{ tool: 'add_item', model: 'claude-haiku-5-5' }]]);
  });

  test('a cancelled step stops the request, is not done and leaves no AI mark', async () => {
    const calls = [
      { name: 'rotate_pages', input: { pages: [1], degrees: 90 } },
      { name: 'fill', input: {} },
      { name: 'sign', input: {} },
    ];
    const { deps, order } = setup({ ...ok(calls), model: 'claude-haiku-5-5' }, name => (name === 'fill' ? { ok: false, reason: 'cancelled' } : { ok: true }));
    deps.onChange = vi.fn();
    const out = await runAsk('gira, rellena y firma', deps);
    expect(order).toEqual(['rotate_pages', 'fill']);
    expect(out).toMatchObject({ kind: 'stopped', ran: [calls[0]], cancelled: calls[1] });
    expect(deps.onChange.mock.calls).toEqual([[{ tool: 'rotate_pages', model: 'claude-haiku-5-5' }]]);
  });

  test('a step that fails for another reason stops without a cancelled step', async () => {
    const { deps } = setup(ok([{ name: 'fill', input: {} }]), () => ({ ok: false, reason: 'invalid_input' }));
    expect(await runAsk('rellena', deps)).toMatchObject({ kind: 'stopped', cancelled: null, ran: [] });
  });

  test('steps planned by rules leave no AI mark, the ones from the model do', async () => {
    const calls = [{ name: 'fill', input: {} }, { name: 'add_item', input: { type: 'text', text: 'hola' } }];
    const rules = setup({ ...ok(calls), route: 'rules', model: null });
    rules.deps.onChange = vi.fn();
    await runAsk('rellena', rules.deps);
    expect(rules.deps.onChange).not.toHaveBeenCalled();
    const llm = setup({ ...ok(calls), route: 'llm', model: 'claude-haiku-5-5' });
    llm.deps.onChange = vi.fn();
    await runAsk('rellena', llm.deps);
    expect(llm.deps.onChange).toHaveBeenCalledTimes(2);
  });

  test('a response without route is treated as an AI one', async () => {
    const { deps } = setup({ ...ok([{ name: 'fill', input: {} }]), model: 'claude-haiku-5-5' });
    deps.onChange = vi.fn();
    await runAsk('rellena', deps);
    expect(deps.onChange).toHaveBeenCalledTimes(1);
  });

  test('a step that fails does not count as a change', async () => {
    const { deps } = setup(ok([{ name: 'replace_text', input: { find: 'a', replace: 'b' } }]), async () => ({ ok: false, reason: 'invalid_input' }));
    deps.onChange = vi.fn();
    await runAsk('cambia', deps);
    expect(deps.onChange).not.toHaveBeenCalled();
  });

  test('only tools that leave the document as it was are not changes', () => {
    for (const name of ['answer', 'find_text', 'ask_user', 'translate', 'download', 'open_file', 'send', 'remind']) expect(changesDocument(name)).toBe(false);
    for (const name of ['delete_pages', 'rotate_pages', 'move_page', 'fill', 'set_detail', 'sign', 'add_item', 'replace_text', 'undo', 'redo']) expect(changesDocument(name)).toBe(true);
  });

  test('waits until nothing is open', async () => {
    const { deps } = setup(ok([{ name: 'fill', input: {} }]));
    let busy = 2;
    deps.isIdle = () => busy-- <= 0;
    await runAsk('x', deps);
    expect(deps.wait).toHaveBeenCalledTimes(2);
  });

  test('blocked shows the message and runs nothing else', async () => {
    const { deps, order } = setup({ ok: true, blocked: true, message: 'Solo puedo', toolCalls: [] });
    expect((await runAsk('x', deps)).kind).toBe('blocked');
    expect(order).toEqual(['answer']);
    expect(deps.run).toHaveBeenCalledWith('answer', { text: 'Solo puedo' });
  });

  test('empty tool calls answer not available', async () => {
    const { deps } = setup(ok([]));
    await runAsk('x', deps);
    expect(deps.run).toHaveBeenCalledWith('answer', { text: 'Aún no sé hacer eso' });
  });

  test('errors and limits run nothing', async () => {
    const limited = setup({ ok: false, reason: 'limited', message: 'Límite' });
    expect(await runAsk('x', limited.deps)).toMatchObject({ kind: 'limited', message: 'Límite' });
    const down = setup({ ok: false, reason: 'unavailable', counted: false });
    expect((await runAsk('x', down.deps)).kind).toBe('error');
    expect(limited.deps.run).not.toHaveBeenCalled();
    expect(down.deps.run).not.toHaveBeenCalled();
  });

  test('a call that is not available shows the message and stops', async () => {
    const { deps, order } = setup(ok([{ name: 'translate', input: {} }, { name: 'fill', input: {} }]),
      name => (name === 'translate' ? { ok: false, reason: 'not_available', message: 'Aún no sé hacer eso' } : { ok: true }));
    expect((await runAsk('x', deps)).kind).toBe('stopped');
    expect(order).toEqual(['translate', 'answer']);
  });

  test('invalid_input stops without extra answer', async () => {
    const { deps, order } = setup(ok([{ name: 'go_to_page', input: {} }, { name: 'fill', input: {} }]),
      () => ({ ok: false, reason: 'invalid_input' }));
    expect((await runAsk('x', deps)).kind).toBe('stopped');
    expect(order).toEqual(['go_to_page']);
  });

  test('an exception goes to captureError and stops', async () => {
    const boom = new Error('boom');
    const { deps, order } = setup(ok([{ name: 'fill', input: {} }, { name: 'sign', input: {} }]), () => { throw boom; });
    expect((await runAsk('x', deps)).kind).toBe('error');
    expect(deps.captureError).toHaveBeenCalledWith(boom);
    expect(order).toEqual(['fill']);
  });
});

describe('runAsk steps', () => {
  test('runs the steps one by one, each through run', async () => {
    const { deps, order } = setup(ok([{ name: 'fill', input: {} }, { name: 'sign', input: {} }]));
    expect(await runAsk('x', deps)).toMatchObject({ kind: 'done', steps: 2 });
    expect(order).toEqual(['fill', 'sign']);
  });

  test('tells the actions it ran, in order, without the answer calls', async () => {
    const { deps } = setup(ok([{ name: 'fill', input: {} }, { name: 'answer', input: { text: 'hi' } }, { name: 'sign', input: {} }]));
    expect(await runAsk('x', deps)).toMatchObject({ kind: 'done', steps: 2, ran: [{ name: 'fill', input: {} }, { name: 'sign', input: {} }] });
  });
});

describe('stepsToUndo', () => {
  test('undoes everything the request left', () => {
    expect(stepsToUndo({ start: 4, end: 7, now: 7 })).toBe(3);
  });

  test('after some steps were undone it undoes the rest', () => {
    expect(stepsToUndo({ start: 4, end: 7, now: 5 })).toBe(1);
  });

  test('with a change on top of the request it undoes nothing', () => {
    expect(stepsToUndo({ start: 4, end: 7, now: 8 })).toBe(0);
  });

  test('with all the steps already undone it undoes nothing', () => {
    expect(stepsToUndo({ start: 4, end: 7, now: 4 })).toBe(0);
    expect(stepsToUndo({ start: 4, end: 7, now: 2 })).toBe(0);
  });
});

describe('rate', () => {
  const fresh = { traceId: 'a'.repeat(32), value: null };

  test('rate keeps the first value', () => {
    const first = rate(fresh, 0);
    expect(first).toEqual({ traceId: 'a'.repeat(32), value: 0 });
    expect(rate(first, 1)).toBe(first);
    expect(fresh.value).toBeNull();
  });

  test('without feedback nothing changes', () => {
    expect(rate(null, 1)).toBeNull();
  });
});

describe('documentText', () => {
  const pages = [1, 2, 3].map(n => ({ n, text: `texto ${n}`.padEnd(100, '.') }));
  test('marks each page and the current one with the headings of the API', () => {
    const text = documentText(pages, 1);
    expect(text).toContain('[Página 1 (actual)]\ntexto 1');
    expect(text).toContain('[Página 2]\ntexto 2');
    expect(text).toContain('[Página 3]\ntexto 3');
    expect(pageHeading(2)).toBe('[Página 2]');
    expect(pageHeading(2, true)).toBe('[Página 2 (actual)]');
  });
  test('its pages split back as they were', () => {
    expect(splitPages(documentText(pages, 2))).toEqual(pages.map(({ n, text }) => ({ n, text })));
  });
  test('past the limit keeps the current page whole, the near ones, in order', () => {
    const text = documentText(pages, 3, 260);
    expect(text.length).toBeLessThanOrEqual(260);
    expect(text).toContain('Página 3 (actual)');
    expect(text).toContain('Página 2');
    expect(text).not.toContain('Página 1');
    expect(text.indexOf('Página 2')).toBeLessThan(text.indexOf('Página 3'));
  });
  test('a current page over the limit is cut', () => {
    expect(documentText(pages, 2, 50)).toHaveLength(50);
  });
});

describe('askPages', () => {
  const page = (n, size) => ({ n, text: String(n % 10).repeat(size) });

  test('sends every page when they fit', () => {
    const pages = [page(1, 10), page(2, 0), page(3, 10)];
    expect(askPages(pages, 2, 100)).toEqual(pages);
  });

  test('past the limit, the current page whole and the others by closeness, in page order', () => {
    const pages = [1, 2, 3, 4, 5, 6].map(n => page(n, 30));
    expect(askPages(pages, 4, 100).map(p => p.n)).toEqual([3, 4, 5]);
    expect(askPages(pages, 1, 100).map(p => p.n)).toEqual([1, 2, 3]);
  });

  test('cuts the current page when it alone does not fit', () => {
    expect(askPages([page(1, 10), page(2, 500)], 2, 100)).toEqual([{ n: 2, text: '2'.repeat(100) }]);
  });

  test('sends at most maxPages pages', () => {
    const pages = [1, 2, 3, 4, 5].map(n => page(n, 1));
    expect(askPages(pages, 3, 100, 3).map(p => p.n)).toEqual([2, 3, 4]);
  });
});

describe('withSendStatus', () => {
  const pages = text => vi.fn(async (max = 12000) => text.slice(0, max));

  test('with no send it is the text of the pages, as before', async () => {
    const pageText = pages('Página 1 (actual)\nContrato');
    expect(await withSendStatus(pageText, '')).toBe('Página 1 (actual)\nContrato');
    expect(pageText).toHaveBeenCalledWith(12000);
  });

  test('the state of the send goes after the pages, and the pages leave room for it', async () => {
    const status = 'Estado del envío a firmar de este documento:\nEnviado a Laura.\nLaura firmó.';
    const pageText = pages('x'.repeat(20000));
    const text = await withSendStatus(pageText, status, 12000);
    expect(text.length).toBeLessThanOrEqual(12000);
    expect(text.endsWith(`\n\n${status}`)).toBe(true);
    expect(pageText).toHaveBeenCalledWith(12000 - status.length - 2);
  });

  test('an empty document still carries the state of its send', async () => {
    expect(await withSendStatus(pages(''), 'Laura firmó.')).toBe('Laura firmó.');
  });
});

describe('pageLines', () => {
  test('joins items by line, top to bottom', () => {
    expect(pageLines([{ str: 'b', x: 50, y: 10, size: 10 }, { str: 'a', x: 0, y: 10, size: 10 }, { str: 'top', x: 0, y: 30, size: 10 }])).toBe('top\na b');
  });
});

describe('askUntilAwake', () => {
  const asleep = { ok: false, reason: 'asleep', counted: false };
  const setup = results => {
    let clock = 0;
    const sleeps = [];
    const timeouts = [];
    const ask = vi.fn(async (args, { timeoutMs }) => {
      timeouts.push(timeoutMs);
      return results.length > 1 ? results.shift() : results[0];
    });
    const deps = { now: () => clock, sleep: async ms => { sleeps.push(ms); clock += ms; }, onWaking: vi.fn() };
    return { ask, deps, sleeps, timeouts, tick: ms => { clock += ms; } };
  };

  test('returns the first answer that is not asleep without waiting', async () => {
    const { ask, deps, sleeps } = setup([{ ok: true }]);
    expect(await askUntilAwake(ask, {}, deps)).toEqual({ ok: true });
    expect(sleeps).toEqual([]);
    expect(deps.onWaking).not.toHaveBeenCalled();
  });

  test('waits 2 s and 4 s after two failures and returns the third answer', async () => {
    const { ask, deps, sleeps } = setup([asleep, asleep, { ok: true }]);
    expect(await askUntilAwake(ask, {}, deps)).toEqual({ ok: true });
    expect(sleeps).toEqual([2000, 4000]);
    expect(deps.onWaking).toHaveBeenCalledTimes(2);
  });

  test('stops inside the 60 s window with the waits 2, 4, 8, 16 and 16 s and returns the last asleep result', async () => {
    const { ask, deps, sleeps, timeouts } = setup([asleep]);
    expect(await askUntilAwake(ask, {}, deps)).toEqual(asleep);
    expect(sleeps).toEqual([2000, 4000, 8000, 16000, 16000]);
    expect(ask).toHaveBeenCalledTimes(6);
    expect(timeouts[0]).toBe(40000);
    expect(timeouts[5]).toBeLessThanOrEqual(40000);
  });

  test('cuts each attempt to what is left of the window', async () => {
    let clock = 0;
    const timeouts = [];
    const ask = async (args, { timeoutMs }) => {
      timeouts.push(timeoutMs);
      clock += 30000;
      return asleep;
    };
    await askUntilAwake(ask, {}, { now: () => clock, sleep: async ms => { clock += ms; } });
    expect(timeouts).toEqual([40000, 28000]);
  });

  test('does not retry other failures', async () => {
    const { ask, deps } = setup([{ ok: false, reason: 'unavailable', counted: true }]);
    await askUntilAwake(ask, {}, deps);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});

describe('runAsk with the new reasons', () => {
  const base = { run: vi.fn(), details: () => ({}), pageText: async () => '', pageCount: () => 1, isIdle: () => true, wait: async () => {}, onStep: () => {}, captureError: () => {} };

  test('budget_exhausted is paused and asleep is asleep, and neither counts', async () => {
    const paused = { ok: false, reason: 'budget_exhausted', counted: false };
    const asleep = { ok: false, reason: 'asleep', counted: false };
    expect((await runAsk('x', { ...base, client: { ask: async () => paused } })).kind).toBe('paused');
    expect((await runAsk('x', { ...base, client: { ask: async () => asleep } })).kind).toBe('asleep');
    const usage = { day: '2026-01-01', used: 4 };
    expect(countAnswer(usage, '2026-01-01', paused)).toEqual(usage);
    expect(countAnswer(usage, '2026-01-01', asleep)).toEqual(usage);
  });
});

describe('runAsk with the server translation', () => {
  test('sends translateOnServer only when asked and gives the translation to the translate call', async () => {
    const translation = { language: 'en', text: 'Page 1\nHello {{name}}', partial: false };
    const { deps } = setup({ ok: true, blocked: false, toolCalls: [{ name: 'translate', input: { language: 'en' } }], model: 'claude-haiku-5-5', translation });
    await runAsk('traduce', { ...deps, translateOnServer: true });
    expect(deps.client.ask).toHaveBeenCalledWith({ request: 'traduce', pageText: '{{name}} vive aquí', pageCount: 2, translateOnServer: true });
    expect(deps.run).toHaveBeenCalledWith('translate', {
      language: 'en',
      translation: { language: 'en', text: 'Page 1\nHello Ana Pérez', partial: false, model: 'claude-haiku-5-5' },
    });
  });

  test('a translate call without translation in the answer keeps its input', async () => {
    const { deps } = setup(ok([{ name: 'translate', input: { language: 'en' } }]));
    await runAsk('traduce', deps);
    expect(deps.run).toHaveBeenCalledWith('translate', { language: 'en' });
  });

  test('actions_limited is a limited outcome with its message', async () => {
    const { deps } = setup({ ok: false, reason: 'actions_limited', message: 'Hoy ya no quedan acciones' });
    expect(await runAsk('x', deps)).toMatchObject({ kind: 'limited', message: 'Hoy ya no quedan acciones' });
  });

  test('actions_limited fills the day', () => {
    expect(countAnswer({ day: 'a', used: 1 }, 'a', { ok: false, reason: 'actions_limited' })).toEqual({ day: 'a', used: DAILY_LIMIT, limited: true });
  });
});

describe('clipAnswer and splitPages', () => {
  test('keeps a short text and cuts a long one at a word within the limit', () => {
    expect(clipAnswer('  hola  ')).toBe('hola');
    const clipped = clipAnswer('palabra '.repeat(200));
    expect(clipped.length).toBeLessThanOrEqual(MAX_ANSWER_LENGTH);
    expect(clipped.endsWith('…')).toBe(true);
  });

  test('splits the text by its page headings in any language', () => {
    expect(splitPages('Página 1\nUno\n\nPágina 2 (actual)\nDos')).toEqual([{ n: 1, text: 'Uno' }, { n: 2, text: 'Dos' }]);
    expect(splitPages('Page 1\nOne')).toEqual([{ n: 1, text: 'One' }]);
    expect(splitPages('sin cabeceras')).toEqual([{ n: 1, text: 'sin cabeceras' }]);
    expect(splitPages('  ')).toEqual([]);
  });

  test('splits a translation by its bracketed headings, in page order, without marks', () => {
    const text = '[Page 2 (current)]\nPRICE\n\n[Page 1]\nLEASE AGREEMENT\nPage 1 of 3\n\n[Seite 3]\nSIGNATURES';
    const pages = splitPages(text);
    expect(pages).toEqual([{ n: 1, text: 'LEASE AGREEMENT\nPage 1 of 3' }, { n: 2, text: 'PRICE' }, { n: 3, text: 'SIGNATURES' }]);
    expect(pages.map(p => p.text).join('\n')).not.toMatch(/\[|current|actual/);
  });

  test('with bracketed headings a bare «Página 2» line is text, and a clause heading never splits', () => {
    expect(splitPages('[Página 1]\nPágina 2\nArtículo 5\nUno')).toEqual([{ n: 1, text: 'Página 2\nArtículo 5\nUno' }]);
    expect(splitPages('Artículo 5\nUno')).toEqual([{ n: 1, text: 'Artículo 5\nUno' }]);
  });

  test('a page that comes twice is one page, and text before the first heading goes with it', () => {
    expect(splitPages('Here it is:\n[Page 1]\nA\n[Page 1]\nB')).toEqual([{ n: 1, text: 'Here it is:\nA\n\nB' }]);
  });

  test('no {{…}} marker survives: one that nothing gave back is shown hidden', () => {
    const [page] = splitPages('[Page 1]\nWith ID {{dni_1}} and {{ name }}.');
    expect(page.text).toBe(`With ID ${HIDDEN_VALUE} and ${HIDDEN_VALUE}.`);
  });
});

const DOC = 'Página 1\nHola mundo\n\nPágina 2\nAdiós';
const fakeDevice = (overrides = {}) => ({
  features: vi.fn(async () => ({ prompt: true, summarizer: true, translator: true, detector: true })),
  classify: vi.fn(async () => null),
  summarize: vi.fn(async () => null),
  detectLanguage: vi.fn(async () => 'es'),
  translate: vi.fn(async text => `EN(${text})`),
  ...overrides,
});

describe('runOnDevice', () => {
  const run = (found, deviceOverrides, features) => {
    const device = fakeDevice({ classify: vi.fn(async () => found), ...deviceOverrides });
    const deps = { device, pageText: async () => DOC, lang: 'es', ...(features ? { features } : {}) };
    return { device, result: runOnDevice('pide', deps) };
  };

  test('goes to the API without the Prompt API', async () => {
    const { device, result } = run({ kind: 'question', answer: 'x', language: '' }, {}, { prompt: false });
    expect(await result).toBeNull();
    expect(device.classify).not.toHaveBeenCalled();
  });

  test('answers a question on the device, clipped to the limit of answer', async () => {
    const { result } = run({ kind: 'question', answer: 'respuesta '.repeat(200), language: '' });
    const out = await result;
    expect(out).toMatchObject({ kind: 'answered', model: 'chrome-on-device' });
    expect(out.text.length).toBeLessThanOrEqual(MAX_ANSWER_LENGTH);
  });

  test('a question without answer goes to the API', async () => {
    expect(await run({ kind: 'question', answer: '', language: '' }).result).toBeNull();
  });

  test('summarizes with the Summarizer', async () => {
    const { device, result } = run({ kind: 'summary', answer: 'resumen del modelo', language: '' }, { summarize: vi.fn(async () => 'resumen '.repeat(200)) });
    const out = await result;
    expect(device.summarize).toHaveBeenCalledWith(DOC, 'es');
    expect(out).toMatchObject({ kind: 'answered', model: 'chrome-on-device' });
    expect(out.text.length).toBeLessThanOrEqual(MAX_ANSWER_LENGTH);
    expect(out.text.startsWith('resumen')).toBe(true);
  });

  test('summarizes with the Prompt API when there is no Summarizer', async () => {
    const { device, result } = run({ kind: 'summary', answer: 'resumen del modelo', language: '' }, {}, { prompt: true, summarizer: false });
    expect(await result).toEqual({ kind: 'answered', text: 'resumen del modelo', model: 'chrome-on-device' });
    expect(device.summarize).not.toHaveBeenCalled();
  });

  test('a failing Summarizer falls back to the answer of the classification', async () => {
    const { result } = run({ kind: 'summary', answer: 'resumen del modelo', language: '' }, { summarize: vi.fn(async () => null) });
    expect(await result).toMatchObject({ text: 'resumen del modelo' });
  });

  test('a translation gives its language, and an invalid code goes to the API', async () => {
    expect(await run({ kind: 'translate', answer: '', language: 'en' }).result).toEqual({ kind: 'translate', language: 'en' });
    expect(await run({ kind: 'translate', answer: '', language: 'inglés!' }).result).toBeNull();
  });

  test('off topic is blocked without the API', async () => {
    expect(await run({ kind: 'off_topic', answer: '', language: '' }).result).toEqual({ kind: 'blocked' });
  });

  test('an action goes to the API', async () => {
    expect(await run({ kind: 'action', answer: '', language: '' }).result).toBeNull();
  });

  test('a failing classification goes to the API', async () => {
    expect(await run(null).result).toBeNull();
  });
});

describe('translateDocument', () => {
  const deps = (overrides = {}) => ({ device: fakeDevice(), pageText: async () => DOC, ...overrides });

  test('translates each page on the device', async () => {
    const d = deps();
    const out = await translateDocument({ language: 'en' }, d);
    expect(out).toEqual({
      ok: true, language: 'en', partial: false, model: 'chrome-on-device',
      pages: [{ n: 1, text: 'EN(Hola mundo)' }, { n: 2, text: 'EN(Adiós)' }],
    });
    expect(d.device.translate).toHaveBeenCalledTimes(2);
    expect(d.device.translate).toHaveBeenCalledWith('Hola mundo', { from: 'es', to: 'en' });
  });

  test('the document already in the language asks for no copy', async () => {
    const d = deps({ device: fakeDevice({ detectLanguage: vi.fn(async () => 'en') }) });
    expect(await translateDocument({ language: 'en-GB' }, d)).toEqual({ ok: false, reason: 'same_language' });
    expect(d.device.translate).not.toHaveBeenCalled();
  });

  test('a document without text has nothing to translate', async () => {
    const d = deps({ pageText: async () => 'Página 1\n\n\nPágina 2\n' });
    expect(await translateDocument({ language: 'en' }, d)).toEqual({ ok: false, reason: 'no_text' });
    expect(d.device.translate).not.toHaveBeenCalled();
    expect(await translateDocument({ language: 'en' }, deps({ pageText: async () => '' }))).toEqual({ ok: false, reason: 'no_text' });
  });

  test.each([
    ['no Translator', { translator: false, detector: true }],
    ['no Language Detector', { translator: true, detector: false }],
  ])('%s is unavailable, so the caller asks the API', async (_name, features) => {
    const d = deps({ device: fakeDevice({ features: vi.fn(async () => features) }) });
    expect(await translateDocument({ language: 'en' }, d)).toEqual({ ok: false, reason: 'unavailable' });
  });

  test('an undetected language or a pair that fails is unavailable', async () => {
    expect(await translateDocument({ language: 'en' }, deps({ device: fakeDevice({ detectLanguage: vi.fn(async () => null) }) })))
      .toEqual({ ok: false, reason: 'unavailable' });
    expect(await translateDocument({ language: 'en' }, deps({ device: fakeDevice({ translate: vi.fn(async () => null) }) })))
      .toEqual({ ok: false, reason: 'unavailable' });
  });

  test('uses the translation of the API as it comes, with its model', async () => {
    const d = deps();
    const out = await translateDocument({ language: 'en', translation: { language: 'en', text: 'Page 1\nHello\n\nPage 2\nBye', partial: true, model: 'claude-haiku-5-5' } }, d);
    expect(out).toEqual({
      ok: true, language: 'en', partial: true, model: 'claude-haiku-5-5',
      pages: [{ n: 1, text: 'Hello' }, { n: 2, text: 'Bye' }],
    });
    expect(d.device.translate).not.toHaveBeenCalled();
    expect(d.device.features).not.toHaveBeenCalled();
  });

  test('a translation of the API without text is no_text', async () => {
    expect(await translateDocument({ language: 'en', translation: { language: 'en', text: '   ' } }, deps())).toEqual({ ok: false, reason: 'no_text' });
  });
});

describe('askPages on the 10-page lease of the API tests', () => {
  test('sends all ten pages, so the API chooses the ones the model reads', async () => {
    const { readFileSync } = await import('node:fs');
    const { resolve } = await import('node:path');
    const lease = JSON.parse(readFileSync(resolve(__dirname, '../../../api/ask/tests/fixtures/alquiler-10-paginas.json'), 'utf8'));
    const pages = lease.pages.map(p => ({ n: p.page, text: p.text }));
    expect(askPages(pages, 1)).toEqual(pages);
  });
});

describe('runAsk asks before changing a saved detail (#182)', () => {
  const plan = ok([{ name: 'set_detail', input: { key: 'id', value: '4471' } }, { name: 'fill', input: {} }]);

  test('saves and goes on after Cambiar', async () => {
    const { deps, order } = setup(plan);
    deps.confirmDetail = vi.fn(async () => true);
    const out = await runAsk('cambia mi dni a 4471', deps);
    expect(deps.confirmDetail).toHaveBeenCalledWith({ key: 'id', value: '4471' });
    expect(order).toEqual(['set_detail', 'fill']);
    expect(out).toMatchObject({ kind: 'done', steps: 2 });
  });

  test('saves nothing and stops after Cancelar', async () => {
    const { deps, order } = setup(plan);
    deps.confirmDetail = vi.fn(async () => false);
    const out = await runAsk('cambia mi dni a 4471', deps);
    expect(order).toEqual([]);
    expect(out).toMatchObject({ kind: 'stopped', ran: [], cancelled: { name: 'set_detail', input: { key: 'id', value: '4471' } } });
  });

  test('asks with the unmasked value', async () => {
    const { deps } = setup(ok([{ name: 'set_detail', input: { key: 'name', value: '{{name}}' } }]));
    deps.confirmDetail = vi.fn(async () => true);
    await runAsk('x', deps);
    expect(deps.confirmDetail).toHaveBeenCalledWith({ key: 'name', value: 'Ana Pérez' });
  });
});

describe('runAsk after the signature window (#182)', () => {
  const plan = ok([{ name: 'fill', input: {} }, { name: 'ask_user', input: { window: 'signature' } }, { name: 'send', input: { signer: 'Ezequiel' } }]);

  test('waits until the window closes and goes on once the signature is saved', async () => {
    const { deps, order } = setup(plan);
    let saved = false;
    let open = false;
    deps.hasSignature = () => saved;
    deps.run = vi.fn(async name => { order.push(name); if (name === 'ask_user') open = true; return { ok: true }; });
    deps.isIdle = () => !open;
    deps.wait = vi.fn(async () => { open = false; saved = true; }); // the person saves the signature
    const out = await runAsk('rellenalo, firmalo y mandaselo a Ezequiel para que firme', deps);
    expect(order).toEqual(['fill', 'ask_user', 'send']);
    expect(deps.wait).toHaveBeenCalled();
    expect(out).toMatchObject({ kind: 'done', steps: 3 });
  });

  test('stops when the window closes without a signature', async () => {
    const { deps, order } = setup(plan);
    deps.hasSignature = () => false;
    const out = await runAsk('x', deps);
    expect(order).toEqual(['fill', 'ask_user']);
    expect(out).toMatchObject({ kind: 'stopped', cancelled: { name: 'ask_user', input: { window: 'signature' } } });
  });

  test('sign without a saved signature waits the same way', async () => {
    const { deps, order } = setup(ok([{ name: 'sign', input: {} }, { name: 'download', input: { format: 'pdf' } }]));
    let saved = false;
    deps.hasSignature = () => saved;
    deps.run = vi.fn(async name => { order.push(name); if (name === 'sign') saved = true; return { ok: true }; });
    const out = await runAsk('firmalo y descargalo', deps);
    expect(order).toEqual(['sign', 'download']);
    expect(out).toMatchObject({ kind: 'done' });
  });

  test('changing a saved signature goes on even if the window closes unchanged', async () => {
    const { deps, order } = setup(ok([{ name: 'ask_user', input: { window: 'signature' } }, { name: 'download', input: { format: 'pdf' } }]));
    deps.hasSignature = () => true;
    await runAsk('cambia mi firma y descargalo', deps);
    expect(order).toEqual(['ask_user', 'download']);
  });
});
