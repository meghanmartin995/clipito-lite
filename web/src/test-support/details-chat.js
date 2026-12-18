/* The person's details asked in the ask box (no window): helpers for the tests that fill a document. */
import { expect, vi } from 'vitest';

const KEYS = {
  '¿Tu nombre y apellidos?': 'name', '¿Tu DNI o NIE?': 'dni', '¿Tu dirección?': 'address',
  '¿Tu correo electrónico?': 'email', '¿Tu teléfono?': 'phone', '¿Tu IBAN?': 'iban',
  '¿Cuál es tu nombre completo?': 'name', '¿Cuál es tu DNI o NIE?': 'dni', '¿Cuál es tu dirección?': 'address',
  '¿Cuál es tu correo?': 'email', '¿Cuál es tu teléfono?': 'phone', '¿Cuál es tu IBAN?': 'iban',
};
export const SAVE_QUESTION = '¿Lo guardo para la próxima vez?';
export const DATE_QUESTION = '¿Pongo la fecha de hoy?';

/* The question asked, as the app wrote it: its lines joined with a line break (question, then its hints). */
export const detailQuestion = () => { const el = document.querySelector('#askOut .guide .anstext'); return el?.dataset.text ?? el?.textContent ?? ''; };
export const detailChip = label => [...document.querySelectorAll('#askOut .guide .guidebtns button')].find(b => b.textContent === label);
const keyOf = text => KEYS[text.split('\n')[0]];
const isList = text => /(Para rellenarlo necesito:|Me falta .* Escríbelos juntos)/.test(text);
const isDetailStep = text => Boolean(keyOf(text)) || text.startsWith('Voy a usar') || text === SAVE_QUESTION || text.startsWith(DATE_QUESTION) || isList(text);

/* Types text in the box and sends it. */
export function typeInBox(text) {
  const input = document.querySelector('#askIn');
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  document.querySelector('#askForm').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
}

/* Answers every detail the box asks for, one at a time: values by key (name, dni…, or d_name, d_dni… as the window had them); an
   empty or absent one is skipped with Saltar. «Voy a usar» is answered with Usar, «¿Lo guardo…?» with Guardar (save: false, No).
   Returns the keys asked, in order. */
export async function answerDetails(values = {}, { timeout = 4000, save = true } = {}) {
  const by = Object.fromEntries(Object.entries(values).map(([k, v]) => [k.replace(/^d_/, ''), v]));
  const asked = [];
  await vi.waitFor(() => expect(isDetailStep(detailQuestion()), detailQuestion()).toBe(true), { timeout });
  for (let step = 0; step < 20; step++) {
    const text = detailQuestion();
    if (!isDetailStep(text)) break;
    if (isList(text)) detailChip('Uno a uno')?.click(); // the tests answer one by one; the list is tested on its own
    else if (text.startsWith('Voy a usar')) detailChip('Usar')?.click();
    else if (text === SAVE_QUESTION) detailChip(save ? 'Guardar' : 'No')?.click();
    else if (text.startsWith(DATE_QUESTION)) detailChip('Sí')?.click(); // today's date, as the tests expect
    else {
      const key = keyOf(text);
      asked.push(key);
      if (by[key]) typeInBox(by[key]);
      else if (by[key] === null) detailChip('Terminar').click(); // null: «Terminar» here, what is left stays missing
      else detailChip('Saltar').click();
    }
    await vi.waitFor(() => expect(detailQuestion()).not.toBe(text), { timeout });
  }
  return asked;
}

/* Presses Usar whenever the box shows the saved details it will use, while on() says so. Returns the observer. */
export function pressUseWhile(on = () => true) {
  const watch = new MutationObserver(() => { if (on()) (detailChip('Usar') ?? detailChip('Guardar') ?? (detailQuestion().startsWith(DATE_QUESTION) ? detailChip('Sí') : null))?.click(); });
  watch.observe(document.querySelector('#askOut'), { childList: true, subtree: true });
  return watch;
}
