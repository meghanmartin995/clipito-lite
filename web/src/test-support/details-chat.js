/* The person's details asked in the ask box (no window): helpers for the tests that fill a document. */
import { expect, vi } from 'vitest';

const KEYS = { '¿Tu nombre completo?': 'name', '¿Tu DNI o NIE?': 'dni', '¿Tu domicilio?': 'address', '¿Tu correo?': 'email', '¿Tu teléfono?': 'phone', '¿Tu IBAN?': 'iban' };

export const detailQuestion = () => document.querySelector('#askOut .guide .anstext')?.textContent ?? '';
export const detailChip = label => [...document.querySelectorAll('#askOut .guide .guidebtns button')].find(b => b.textContent === label);
const keyOf = text => KEYS[text.replace(/^La letra del DNI\/NIE no coincide\. /, '')];
const isDetailStep = text => Boolean(keyOf(text)) || text.startsWith('Voy a usar:');

/* Types text in the box and sends it. */
export function typeInBox(text) {
  const input = document.querySelector('#askIn');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#askForm').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
}

/* Answers every detail the box asks for, one at a time: values by key (name, dni…, or d_name, d_dni… as the window had them); an
   empty or absent one is skipped with Saltar. «Voy a usar» is answered with Usar. Returns the keys asked, in order. */
export async function answerDetails(values = {}, { timeout = 4000 } = {}) {
  const by = Object.fromEntries(Object.entries(values).map(([k, v]) => [k.replace(/^d_/, ''), v]));
  const asked = [];
  await vi.waitFor(() => expect(isDetailStep(detailQuestion()), detailQuestion()).toBe(true), { timeout });
  for (let step = 0; step < 20; step++) {
    const text = detailQuestion();
    if (!isDetailStep(text)) break;
    if (text.startsWith('Voy a usar:')) detailChip('Usar')?.click();
    else {
      const key = keyOf(text);
      asked.push(key);
      if (by[key]) typeInBox(by[key]);
      else detailChip('Saltar').click();
    }
    await vi.waitFor(() => expect(detailQuestion()).not.toBe(text), { timeout });
  }
  return asked;
}

/* Presses Usar whenever the box shows the saved details it will use, while on() says so. Returns the observer. */
export function pressUseWhile(on = () => true) {
  const watch = new MutationObserver(() => { if (on()) detailChip('Usar')?.click(); });
  watch.observe(document.querySelector('#askOut'), { childList: true, subtree: true });
  return watch;
}
