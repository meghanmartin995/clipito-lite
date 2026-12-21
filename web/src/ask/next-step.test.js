// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createNextStep, nextFor } from './next-step.js';

const html = `<div class="ask"><div id="nextStep" hidden></div><form id="f"><input id="i"><button type="submit">go</button></form></div>`;

function setup() {
  document.body.innerHTML = html;
  const convo = { ask: vi.fn(), endAsk: vi.fn() };
  const send = vi.fn();
  const form = document.querySelector('#f');
  const input = document.querySelector('#i');
  const next = createNextStep(document, { form, input, convo, send, pending: () => 'Rellénalo' });
  return { next, convo, send, form, input };
}

describe('nextFor', () => {
  test('each state names its next step in the placeholder and offers one or two chips', () => {
    expect(nextFor('fill').placeholder).toBe('Pregunta o pide algo sobre el documento');
    expect(nextFor('fill').chips.map(c => c.label)).toEqual(['Rellenar', 'Firmar']);
    expect(nextFor('sign').placeholder).toBe('Pide algo o pulsa Firmar'); // the chips ask; the field stays neutral
    expect(nextFor('sign').chips.map(c => c.label)).toEqual(['Firmar', 'Enviar']);
    expect(nextFor('download').placeholder).toBe('Pide algo o pulsa Descargar');
    expect(nextFor('download', { canSend: false }).chips.map(c => c.label)).toEqual(['Descargar']);
    for (const mode of ['fill', 'missing', 'sign', 'send', 'download']) expect(nextFor(mode).chips.length).toBeLessThanOrEqual(2);
  });

  test('the chips send the orders the API plans by rules', () => {
    expect(nextFor('fill').chips.map(c => [c.request, c.action])).toEqual([['Rellénalo', 'fill'], ['Fírmalo', 'sign']]);
  });
});

describe('createNextStep', () => {
  beforeEach(() => { document.body.innerHTML = ''; });

  test('shows the placeholder and the chips, and a chip sends its request', () => {
    const { next, send, input } = setup();
    next.show(nextFor('fill'));
    expect(input.placeholder).toBe('Pregunta o pide algo sobre el documento');
    expect(document.querySelector('#nextStep').hidden).toBe(true); // before the first step the chat is only the field
    next.show(nextFor('sign'));
    expect(document.querySelector('#nextStep .nsline').textContent).toBe('¿Lo firmas tú o se lo envías a alguien?');
    const chips = [...document.querySelectorAll('.nschip')];
    expect(chips.map(b => b.textContent)).toEqual(['Firmar', 'Enviar']);
    chips[0].click();
    expect(send).toHaveBeenCalledWith('Fírmalo', 'sign');
  });

  test('a question goes to the conversation; a chip answers it', () => {
    const { next, convo } = setup();
    next.show(nextFor('fill'));
    const pick = vi.fn();
    next.ask('¿Rellenas como cliente o como profesional?', [{ label: 'cliente', fn: () => pick('cliente') }, { label: 'profesional', fn: () => pick('profesional') }], vi.fn());
    expect(convo.ask).toHaveBeenCalledWith('¿Rellenas como cliente o como profesional?', expect.any(Array), 'Rellénalo');
    expect(document.querySelector('#nextStep').hidden).toBe(true);
    convo.ask.mock.calls[0][1][1].fn();
    expect(pick).toHaveBeenCalledWith('profesional');
    expect(next.isAsking()).toBe(false);
    expect(convo.endAsk).toHaveBeenCalled();
  });

  test('typing another name of a party answers it too («inquilino», «el que alquila»)', () => {
    const { next, form, input } = setup();
    const pick = vi.fn();
    next.ask('¿Eres el arrendador o el arrendatario?', [{ label: 'arrendador', fn: () => pick('arrendador') }, { label: 'arrendatario', fn: () => pick('arrendatario') }], vi.fn());
    input.value = 'Soy la inquilina';
    form.requestSubmit();
    expect(pick).toHaveBeenCalledWith('arrendatario');
    next.ask('¿Eres el arrendador o el arrendatario?', [{ label: 'arrendador', fn: () => pick('arrendador') }, { label: 'arrendatario', fn: () => pick('arrendatario') }], vi.fn());
    input.value = 'el dueño';
    form.requestSubmit();
    expect(pick).toHaveBeenLastCalledWith('arrendador');
  });

  test('typing a party answers the question and the box does not send it', () => {
    const { next, form, input } = setup();
    const pick = vi.fn();
    const boxSubmit = vi.fn();
    form.addEventListener('submit', boxSubmit);
    next.ask('¿Firmas como arrendador o como arrendatario?', [{ label: 'arrendador', fn: () => pick('arrendador') }, { label: 'arrendatario', fn: () => pick('arrendatario') }], vi.fn());
    input.value = 'soy el Arrendatario';
    form.requestSubmit();
    expect(pick).toHaveBeenCalledWith('arrendatario');
    expect(boxSubmit).not.toHaveBeenCalled();
    expect(input.value).toBe('');
  });

  test('another request goes to the box and the question stays; «cancelar» or Esc end it without an answer', () => {
    const { next, form, input } = setup();
    const close = vi.fn();
    const boxSubmit = vi.fn(e => e.preventDefault());
    form.addEventListener('submit', boxSubmit);
    next.ask('¿Firmas como A o como B?', [{ label: 'arrendador', fn: vi.fn() }], close);
    input.value = '¿cuánto es la fianza?';
    form.requestSubmit();
    expect(boxSubmit).toHaveBeenCalledTimes(1);
    expect(next.isAsking()).toBe(true);
    input.value = 'cancelar';
    form.requestSubmit();
    expect(close).toHaveBeenCalledTimes(1);
    next.ask('¿Firmas como A o como B?', [{ label: 'arrendador', fn: vi.fn() }], close);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(close).toHaveBeenCalledTimes(2);
  });
});

describe('nextFor says «Firmado» only after a signature', () => {
  test('a document to download or send with her signature on it says Firmado; one without it does not', () => {
    expect(nextFor('download', { signed: true }).line).toBe('Firmado. ¿Lo descargas o lo envías?');
    expect(nextFor('send', { signed: true }).line).toBe('Firmado. ¿Lo descargas o lo envías?');
    for (const mode of ['download', 'send', undefined]) {
      expect(nextFor(mode).line).toBe('¿Lo descargas o lo envías?');
      expect(nextFor(mode, { signed: false }).line).not.toMatch(/Firmado/);
    }
    expect(nextFor('download').chips.map(c => c.label)).toEqual(['Descargar', 'Enviar']);
  });
});

describe('nextFor after sending to sign', () => {
  test('says it was sent, and that it came back signed', () => {
    expect(nextFor('download', { theirs: 'waiting', who: 'Andrés Soto' }).line).toBe('Enlace para Andrés Soto copiado. Cuando lo firme, lo verás aquí.');
    expect(nextFor('download', { theirs: 'signed', who: 'Andrés Soto' }).line).toBe('Andrés Soto lo ha firmado. ¿Lo descargas?');
    expect(nextFor('download', { theirs: 'signed', who: 'Andrés Soto' }).chips.map(c => c.label)).toEqual(['Descargar']);
  });
});

describe('the next step as a message of the chat', () => {
  function setupLive() {
    document.body.innerHTML = html;
    const convo = { ask: vi.fn(), endAsk: vi.fn() };
    let running = '';
    const next = createNextStep(document, { form: document.querySelector('#f'), input: document.querySelector('#i'), convo, send: vi.fn(), pending: () => running });
    return { next, convo, run: r => { running = r; } };
  }
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  test('waits while a request runs (¿Lo guardo…? and a question typed meanwhile), then comes once, after them', () => {
    const { next, convo, run } = setupLive();
    run('Rellénalo');
    next.show(nextFor('sign'));
    vi.advanceTimersByTime(3000);
    expect(convo.ask).not.toHaveBeenCalled();
    run('');
    vi.advanceTimersByTime(800);
    expect(convo.ask).toHaveBeenCalledTimes(1);
    expect(convo.ask.mock.calls[0][0]).toBe('¿Lo firmas tú o se lo envías a alguien?');
  });

  test('never comes between the questions of the fill (a free-text blank has no buttons): it waits until they end', () => {
    document.body.innerHTML = html;
    const convo = { ask: vi.fn(), endAsk: vi.fn() };
    let asking = true;
    const next = createNextStep(document, { form: document.querySelector('#f'), input: document.querySelector('#i'), convo, send: vi.fn(), busy: () => asking });
    next.show(nextFor('sign'));
    vi.advanceTimersByTime(5000);
    expect(convo.ask).not.toHaveBeenCalled();
    asking = false;
    vi.advanceTimersByTime(800);
    expect(convo.ask).toHaveBeenCalledTimes(1);
  });

  test('is a suggestion: it does not open a folded chat (quiet)', () => {
    const { next, convo } = setupLive();
    next.show(nextFor('sign'));
    vi.advanceTimersByTime(800);
    expect(convo.ask.mock.calls[0][3]).toEqual({ quiet: true });
  });

  test('a new state takes the place of the next step still open: its chips go, the new one comes', () => {
    const { next, convo } = setupLive();
    next.show(nextFor('download', { signed: true }));
    vi.advanceTimersByTime(800);
    document.body.insertAdjacentHTML('beforeend', '<div class="askthread"><article class="convo-ask"><div class="convo-chips"><button>Enviar</button></div></article></div>'); // the question as the chat shows it
    next.show(nextFor('download', { theirs: 'waiting', who: 'Andrés Soto' }));
    vi.advanceTimersByTime(800);
    expect(convo.ask.mock.calls.map(c => c[0])).toEqual(['Firmado. ¿Lo descargas o lo envías?', 'Enlace para Andrés Soto copiado. Cuando lo firme, lo verás aquí.']);
  });

  test('a state with no next step ends the one still open, its text stays', () => {
    const { next, convo } = setupLive();
    next.show(nextFor('sign'));
    vi.advanceTimersByTime(800);
    next.show(nextFor('fill'));
    expect(convo.endAsk).toHaveBeenCalledWith({ answered: true });
  });
});

describe('nextFor when signed with blanks still empty', () => {
  test('filling is the next step, not «Firmado»', () => {
    const step = nextFor('download', { lacking: true });
    expect(step.line).toBe('¿Relleno lo que falta?');
    expect(step.chips.map(c => c.label)).toEqual(['Rellenar', 'Descargar']);
    expect(nextFor('send', { lacking: true }).chips.map(c => c.label)).toEqual(['Rellenar', 'Enviar']);
    expect(nextFor('download').line).not.toBe('¿Relleno lo que falta?');
  });
});
