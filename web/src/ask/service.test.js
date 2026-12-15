import { describe, expect, test, vi } from 'vitest';
import { askUntilAwake, countAnswer, DAILY_LIMIT, documentText, maskDetails, pageLines, rate, remaining, runAsk, unmaskDetails } from './service.js';

const details = { name: 'Ana Pérez', dni: '12345678Z', address: '', email: 'ana@x.es' };

describe('masking', () => {
  test('masks saved details and skips empty ones', () => {
    expect(maskDetails('Ana Pérez, 12345678Z, ana@x.es, calle', details)).toBe('{{name}}, {{dni}}, {{email}}, calle');
    expect(maskDetails('texto', { name: '' })).toBe('texto');
  });

  test('masks the longest value first', () => {
    expect(maskDetails('ana@x.es', { name: 'ana', email: 'ana@x.es' })).toBe('{{email}}');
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
  test('remaining resets on a new day', () => {
    expect(remaining({ day: 'a', used: 7 }, 'a')).toBe(3);
    expect(remaining({ day: 'a', used: 7 }, 'b')).toBe(DAILY_LIMIT);
    expect(remaining({ day: 'a', used: 12 }, 'a')).toBe(0);
  });

  test('counts 200 not blocked and 502 only', () => {
    const usage = { day: 'a', used: 7 };
    expect(countAnswer(usage, 'a', { ok: true, blocked: false })).toEqual({ day: 'a', used: 8 });
    expect(countAnswer(usage, 'a', { ok: true, blocked: true })).toEqual({ day: 'a', used: 7 });
    expect(countAnswer(usage, 'a', { ok: false, reason: 'unavailable', counted: true })).toEqual({ day: 'a', used: 8 });
    expect(countAnswer(usage, 'a', { ok: false, reason: 'unavailable', counted: false })).toEqual({ day: 'a', used: 7 });
    expect(countAnswer(usage, 'b', { ok: true, blocked: false })).toEqual({ day: 'b', used: 1 });
  });

  test('limited fills the day', () => {
    expect(countAnswer({ day: 'a', used: 1 }, 'a', { ok: false, reason: 'limited' })).toEqual({ day: 'a', used: 10 });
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
    expect(deps.onStep.mock.calls).toEqual([[1, 2], [2, 2]]);
    expect(out).toMatchObject({ kind: 'done', steps: 2 });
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

describe('runAsk with undo groups', () => {
  test('runs the steps inside one undo group', async () => {
    const { deps } = setup(ok([{ name: 'fill', input: {} }, { name: 'sign', input: {} }]));
    const events = [];
    deps.groupUndo = vi.fn(async task => { events.push('open'); const out = await task(); events.push('close'); return out; });
    deps.run = vi.fn(async name => { events.push(name); return { ok: true }; });
    await runAsk('x', deps);
    expect(deps.groupUndo).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['open', 'fill', 'sign', 'close']);
  });

  test('without a group it runs the steps as before', async () => {
    const { deps, order } = setup(ok([{ name: 'fill', input: {} }]));
    expect(await runAsk('x', deps)).toMatchObject({ kind: 'done', steps: 1 });
    expect(order).toEqual(['fill']);
  });

  test('tells the actions it ran, in order, without the answer calls', async () => {
    const { deps } = setup(ok([{ name: 'fill', input: {} }, { name: 'answer', input: { text: 'hi' } }, { name: 'sign', input: {} }]));
    expect(await runAsk('x', deps)).toMatchObject({ kind: 'done', steps: 2, ran: ['fill', 'sign'] });
  });

  test('a stopped request still closes its group', async () => {
    const { deps } = setup(ok([{ name: 'fill', input: {} }, { name: 'translate', input: {} }]),
      name => (name === 'translate' ? { ok: false, reason: 'not_available', message: 'no' } : { ok: true }));
    const closed = vi.fn();
    deps.groupUndo = async task => { try { return await task(); } finally { closed(); } };
    expect((await runAsk('x', deps)).kind).toBe('stopped');
    expect(closed).toHaveBeenCalledTimes(1);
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
  test('marks each page and the current one', () => {
    const text = documentText(pages, 1);
    expect(text).toContain('Página 1 (actual)\ntexto 1');
    expect(text).toContain('Página 2\ntexto 2');
    expect(text).toContain('Página 3\ntexto 3');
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
