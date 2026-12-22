// @vitest-environment jsdom
import { beforeEach, describe, expect, test } from 'vitest';
import { createConversationView } from './conversation-view.js';

const card = (text, meta = true) => {
  const answer = document.createElement('div');
  answer.className = 'answer glass';
  answer.innerHTML = `<div class="ansbody"><span class="anstext"></span></div>${meta ? '<div class="ansmeta"><abbr class="ai" title="Responde una IA (Claude Haiku 5.5). Puede equivocarse.">IA</abbr></div>' : ''}`;
  answer.querySelector('.anstext').textContent = text;
  return answer;
};

describe('the last answer, shown in the thread', () => {
  let view;
  let out;
  beforeEach(() => {
    document.body.innerHTML = '<div class="ask"><div class="askthread"><div id="askOut"></div></div><form id="askForm"><input></form></div>';
    out = document.querySelector('#askOut');
    view = createConversationView(document);
  });

  test('keeps the IA label of its card right under it, and the rest of the card hidden', () => {
    out.append(card('Es un contrato.'));
    view.show([{ request: '¿De qué va?', steps: [], answer: { text: 'Es un contrato.' } }]);
    const answer = out.querySelector('.answer');
    expect(answer.classList.contains('convo-dup')).toBe(true);
    expect(answer.classList.contains('convo-meta')).toBe(true);
    expect(document.querySelector('#convoList .convo-ans').textContent).toBe('Es un contrato.');
  });

  test('hides the whole card when the thread goes on after the answer or the card has no meta row', () => {
    out.append(card('Es un contrato.'));
    view.show([{ request: '¿De qué va?', steps: [], answer: { text: 'Es un contrato.' } }]);
    view.ask('¿Para qué lado firmas?', [{ label: 'Cliente', fn: () => {} }]);
    expect(out.querySelector('.answer').classList.contains('convo-dup')).toBe(true);
    expect(out.querySelector('.answer').classList.contains('convo-meta')).toBe(false);

    view.endAsk();
    out.replaceChildren(card('Dos meses.', false));
    view.show([{ request: '¿Y la fianza?', steps: [], answer: { text: 'Dos meses.' } }]);
    expect(out.querySelector('.answer').classList.contains('convo-dup')).toBe(true);
    expect(out.querySelector('.answer').classList.contains('convo-meta')).toBe(false);
  });
});

describe('a request typed while the guide asks', () => {
  test('the line of the next step, hidden under the guide\'s question, does not go into the thread before her answer', () => {
    document.body.innerHTML = '<div class="ask"><div class="askthread"><div id="askOut"></div></div><div id="nextStep" class="nextstep"><span class="nsline">¿Lo firmas tú o se lo envías a alguien?</span></div><form id="askForm"><input></form></div>';
    const out = document.querySelector('#askOut');
    const view = createConversationView(document);
    const guide = card('¿Fecha de la firma?', false);
    guide.classList.add('guide');
    out.append(guide);
    view.begin('hoy');
    const thread = [...document.querySelectorAll('#convoList .convo-turn')].map(el => el.textContent);
    expect(thread.join(' | ')).not.toContain('¿Lo firmas tú');
    expect(thread.at(-1)).toBe('hoy');
  });
});

/* The Teruel lease on an iPhone (22 Dec): «Elige dónde firmar» came with the thread of the fill's questions over the page, and the sites
   under it could not be pressed. */
describe('folding the thread for the page', () => {
  test('foldThread folds a thread in view until the next message', () => {
    document.body.innerHTML = '<div class="ask"><div class="askthread"><div id="askOut"></div></div><form id="askForm"><input></form></div>';
    const view = createConversationView(document);
    const box = document.querySelector('.ask');
    view.show([{ request: '¿De qué va?', steps: [], answer: { text: 'Es un contrato.' } }]);
    view.open({ force: true });
    expect(box.classList.contains('has-thread')).toBe(true);
    view.foldThread();
    expect(box.classList.contains('has-thread')).toBe(false);
    view.show([{ request: '¿De qué va?', steps: [], answer: { text: 'Es un contrato.' } }, { request: '¿Y la fianza?', steps: [], answer: { text: 'Dos meses.' } }]);
    expect(box.classList.contains('has-thread')).toBe(true);
  });
});
