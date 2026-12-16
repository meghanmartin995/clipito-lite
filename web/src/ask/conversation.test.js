import { describe, expect, test } from 'vitest';
import {
  ANSWER_CHARS,
  COMPACT_STEP,
  KEEP_RECENT,
  MAX_SENT_CHARS,
  MAX_STORED_TURNS,
  MAX_SUMMARY_CHARS,
  addTurn,
  conversationPayload,
  emptyConversation,
  readConversation,
  summarizedCount,
  turnOf,
  turnResult,
} from './conversation.js';

const ME = { name: 'Ana Pérez Ruiz', dni: '12345678Z' };
const done = (ran, toolCalls = ran) => ({ kind: 'done', ran, result: { toolCalls } });
const turn = (request, text = 'Vale.') => turnOf(request, done([], [{ name: 'answer', input: { text } }]), { at: 1 });

describe('turnOf', () => {
  test('keeps the steps with their short inputs and the answer with its quotes', () => {
    const outcome = done(
      [{ name: 'delete_pages', input: { pages: [2] } }, { name: 'add_item', input: { type: 'text', text: 'x'.repeat(80), page: 1 } }],
      [{ name: 'delete_pages', input: { pages: [2] } }, { name: 'answer', input: { text: 'Hecho.', evidence: [{ quote: 'a b', page: 1 }] } }],
    );
    expect(turnOf(' quita la 2 ', outcome, { at: 5 })).toEqual({
      request: 'quita la 2',
      steps: [{ name: 'delete_pages', input: { pages: [2] } }, { name: 'add_item', input: { type: 'text', page: 1 } }],
      answer: { text: 'Hecho.', evidence: [{ quote: 'a b', page: 1 }] },
      at: 5,
    });
  });

  test('keeps the step the person cancelled', () => {
    const outcome = { kind: 'stopped', ran: [{ name: 'fill', input: {} }], cancelled: { name: 'sign', input: {} }, result: { toolCalls: [] } };
    expect(turnOf('rellena y firma', outcome).cancelled).toEqual({ name: 'sign', input: {} });
  });

  test('keeps an answer of the browser AI', () => {
    expect(turnOf('de qué va', { kind: 'answered', text: 'Un alquiler.' }, { at: 1 }).answer.text).toBe('Un alquiler.');
  });

  test.each(['blocked', 'error', 'limited', 'asleep', 'paused'])('leaves out a %s request', kind => {
    expect(turnOf('lo que sea', { kind, result: {} })).toBeNull();
  });
});

describe('turnResult', () => {
  test('names the steps, the cancelled one and the answer cut to about 200 characters', () => {
    const result = turnResult({
      steps: [{ name: 'fill', input: {} }, { name: 'rotate_pages', input: { pages: [2], degrees: 90 } }],
      cancelled: { name: 'sign', input: {} },
      answer: { text: 'a '.repeat(300) },
    });
    expect(result.startsWith('Hecho: fill; rotate_pages(pages=2, degrees=90). Cancelado: sign. Respuesta: a a')).toBe(true);
    expect(result.length).toBeLessThan(ANSWER_CHARS + 90);
    expect(turnResult({ steps: [] })).toBe('Nada');
  });
});

describe('addTurn', () => {
  test('appends and keeps at most MAX_STORED_TURNS, counting the dropped ones', () => {
    let conversation = emptyConversation();
    for (let i = 0; i < MAX_STORED_TURNS + 3; i++) conversation = addTurn(conversation, turn(`p${i}`));
    expect(conversation.turns).toHaveLength(MAX_STORED_TURNS);
    expect(conversation.dropped).toBe(3);
    expect(conversation.turns[0].request).toBe('p3');
    expect(addTurn(conversation, null)).toEqual(conversation);
  });

  test('reads anything that is not a conversation as an empty one', () => {
    expect(readConversation(null)).toEqual(emptyConversation());
    expect(readConversation({ turns: [{ request: '' }, { request: 'ok' }] }).turns).toEqual([{ request: 'ok' }]);
  });
});

describe('conversationPayload', () => {
  test('sends every turn masked like the request, with no summary while it fits', () => {
    const conversation = addTurn(addTurn(emptyConversation(), turn(`mi DNI es ${ME.dni}`, `Guardado, ${ME.name}.`)), turn('y la fianza'));
    expect(conversationPayload(conversation, ME)).toEqual({
      history: [
        { request: 'mi DNI es {{dni}}', result: 'Respuesta: Guardado, {{name}}.' },
        { request: 'y la fianza', result: 'Respuesta: Vale.' },
      ],
      historySummary: '',
    });
  });

  test('past MAX_SENT_CHARS the oldest turns go into a summary, COMPACT_STEP at a time, and the recent ones stay whole', () => {
    let conversation = emptyConversation();
    const long = i => `petición ${i} ${'x'.repeat(380)}`;
    for (let i = 0; i < 20; i++) conversation = addTurn(conversation, turn(long(i)));
    const { history, historySummary } = conversationPayload(conversation, ME);
    const sent = history.reduce((sum, t) => sum + t.request.length + t.result.length, 0);
    expect(sent).toBeLessThanOrEqual(MAX_SENT_CHARS);
    expect((20 - history.length) % COMPACT_STEP).toBe(0);
    expect(history.at(-1).request).toBe(long(19));
    expect(historySummary.split('\n')).toHaveLength(20 - history.length);
    expect(historySummary.startsWith('- petición 0 ')).toBe(true);
  });

  test('the summary stays the same until the next step of compaction, so the API cache keeps working', () => {
    let conversation = emptyConversation();
    const summaries = [];
    for (let i = 0; i < 24; i++) {
      conversation = addTurn(conversation, turn(`petición ${i} ${'x'.repeat(380)}`));
      summaries.push(conversationPayload(conversation, ME).historySummary);
    }
    expect(new Set(summaries).size).toBeLessThanOrEqual(1 + Math.ceil(24 / COMPACT_STEP));
    expect(conversationPayload(conversation, ME)).toEqual(conversationPayload(conversation, ME));
  });

  test('never summarizes the last turns, and the summary keeps a count when it is too long', () => {
    const big = Array.from({ length: 3 }, (_, i) => ({ request: `r${i} ${'y'.repeat(990)}`, result: 'z'.repeat(400) }));
    expect(summarizedCount(big)).toBe(0);
    let conversation = { dropped: 7, turns: [] };
    for (let i = 0; i < 60; i++) conversation = addTurn(conversation, turn(`p${i} ${'w'.repeat(300)}`));
    const { history, historySummary } = conversationPayload(conversation, ME);
    expect(history.length).toBeGreaterThanOrEqual(KEEP_RECENT);
    expect(historySummary.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
    expect(historySummary).toMatch(/^\(\d+ peticiones anteriores sin detalle\)/);
  });
});
