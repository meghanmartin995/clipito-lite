/* The guided fill (#224): after the person's own spots, the ask box asks for the rest of the document one short question at a time,
   reads natural answers («del 23 al 27 de diciembre a 90 la noche») and fills each value at once. It also offers saved contacts and
   stops whenever the person says so. No DOM: the box is reached through host. */
import {
  contactFrom, contactIn, derive, fillFromContact, fillFromTemplate, fits, fold, nextQuestion, parseAnswer, pendingEntries, sideQuestion, spanishRole,
  spreadAnswer, templateFrom,
} from './fieldmap.js';
import { pickOption } from '../replies.js';
import { dateValue, readDate } from './service.js';
import { GUIDE_CONTACT_SAVED, GUIDE_DONE, GUIDE_NOT_UNDERSTOOD, GUIDE_OTHER, GUIDE_SKIP, GUIDE_STOP, GUIDE_STOPPED, GUIDE_YES, guideFor } from './strings.js';

const STOP = /^(para|parar|stop|basta|ya esta|ya|dejalo|nada mas|fin|terminar|termina|cancel|quit|enough|that's it|thats it|that's all|thats all|i'm done|im done|leave it)$/;
const SKIP = /^(saltar|salta|siguiente|no se|ni idea|paso|omitir|skip|skip it|next|pass|i don't know|i dont know|no idea|dunno)$/;
const YES = /^(si|sí|vale|ok|correcto|eso|exacto|yes|yeah|yep|sure|right|correct|okay)\b/;
const MAX_CONTACT_BUTTONS = 3;
/* What a part of a date takes: never a whole date or a word like «Hoy» in the day's blank. */
const PART_FITS = { day: /^\d{1,2}$/, month: /^(\d{1,2}|[a-záéíóúñ]{3,10})$/i, year: /^\d{2}(\d{2})?$/ };
/* A request to the box rather than an answer: it goes on to the box when the guide reads nothing in it. */
const COMMAND = /^(y |firm|descarg|quita|borra|elimina|gira|traduc|busca|cambia|pon|añad|anad|envi|mand|compart|deshaz|deshac|rehaz|abre|abrir|mueve|mover|resum|rellen|complet|explica|dime|di |dame|ensena|muestra|lee|haz|hazme|ayuda|comprueba|revisa|imprime|guarda|que |cual|cuant|cuando|donde|por que|porque|quien|como |hay |tiene |puedes|podrias|necesito|quiero|sign|download|send|delete|remove|rotate|translate|undo|redo|open|move|explain|tell me|show me|give me|summari[sz]e|fill|complete|help|what |which |how |when |where |why |who |can you|could you|i want|i need|print|save)/;
/* A question or a request of the person, not an answer: it goes to the ask box and the guide's question waits. «rellénalo para Ana» is
   still the guide's (a saved contact). */
const notAnswer = (text, folded) => /[?¿]/.test(text) || COMMAND.test(folded);

/* host: { ask(text, buttons): shows a question in the box with buttons [{ label, fn }]; say(text): a line in the box; apply(values, message):
   puts { id: value } in the document as one change; remember(contact, template): keeps them in this browser; answer(text, fields): the
   API's reading of an answer, { ok, values }; today(): Date; values(): optional, { id: value } the document holds now } */
export function createGuide(host) {
  let state = null;

  const active = () => Boolean(state);
  const sideButtons = roles => [...roles.map(role => ({ label: spanishRole(role).replace(/^./, c => c.toUpperCase()), fn: () => chooseSide(role) })), { label: GUIDE_STOP, fn: () => stop() }];
  const stopButtons = () => [{ label: GUIDE_SKIP, fn: () => skip() }, { label: GUIDE_STOP, fn: () => stop() }];

  /* Starts the guide. opts: { entries, values, roles, contacts, template, onSide(role) -> entries }. roles: the parties to ask the
     person's side between (none when it is known). Returns false when there is nothing to ask. */
  function start({ entries, values = {}, roles = [], contacts = [], template = null, onSide = null }) {
    state = { entries, values: { ...values }, skipped: new Set(), current: null, side: roles.length >= 2 ? roles : null, onSide, contacts, offered: false, shown: null, reasked: false };
    const pre = template ? fillFromTemplate(entries, template, state.values) : {};
    if (Object.keys(pre).length) put(pre, null);
    return ask();
  }

  function put(values, message) {
    const fitted = Object.fromEntries(Object.entries(values).filter(([id, value]) => {
      const entry = state.entries.find(e => e.id === id);
      return entry && (entry.part ? PART_FITS[entry.part].test(String(value ?? '').trim()) : fits(entry.field, value));
    }));
    Object.assign(fitted, derive(state.entries, { ...state.values, ...fitted }));
    if (!Object.keys(fitted).length) return 0;
    Object.assign(state.values, fitted);
    host.apply(fitted, message);
    return Object.keys(fitted).length;
  }

  /* Asks the next question, or ends. False when it ended. */
  function ask() {
    if (!state) return false;
    if (state.side) {
      state.current = { kind: 'side' };
      show(sideQuestion(state.side), sideButtons(state.side));
      return true;
    }
    // what the document got since the guide started (the person's details, the date of «¿Pongo la fecha de hoy?»): never asked again
    for (const [id, value] of Object.entries(host.values?.() ?? {})) {
      if (String(state.values[id] ?? '').trim() === '' && String(value ?? '').trim() !== '') state.values[id] = value;
    }
    const question = nextQuestion(state.entries, state.values, state.skipped);
    if (!question) { finish(); return false; }
    if (question.group.startsWith('who:') && state.contacts.length && !state.offered) {
      state.offered = true;
      const [first, ...rest] = state.contacts;
      state.current = { kind: 'contact', question, contact: first };
      show(guideFor(first.name), [
        { label: GUIDE_YES, fn: () => useContact(first) },
        ...rest.slice(0, MAX_CONTACT_BUTTONS - 1).map(c => ({ label: c.name, fn: () => useContact(c) })),
        { label: GUIDE_OTHER, fn: () => { if (!state) return; state.current = { kind: 'question', question }; show(question.text, stopButtons()); } },
        { label: GUIDE_STOP, fn: () => stop() },
      ]);
      return true;
    }
    state.current = { kind: 'question', question };
    show(question.text, stopButtons());
    return true;
  }

  /* Shows a question; the last one shown is what reask() shows again. */
  function show(text, buttons, opts) {
    state.shown = { text, buttons };
    state.reasked = false;
    host.ask(text, buttons, opts);
  }

  /* After the ask box answered something else while a question waited: the question once more, under that answer. Once only, until the
     next answer. */
  function reask() {
    if (!state?.shown || state.reasked) return false;
    state.reasked = true;
    host.ask(state.shown.text, state.shown.buttons, { below: true });
    return true;
  }

  /* Ends the guide without a word: «rellénalo» starts it again from the start. */
  function reset() {
    state = null;
  }

  function chooseSide(role) {
    if (!state) return;
    state.side = null;
    state.entries = state.onSide ? state.onSide(role) : state.entries;
    ask();
  }

  function useContact(contact) {
    if (!state) return;
    put(fillFromContact(state.entries, contact, state.values), null);
    ask();
  }

  function skip() {
    if (!state) return;
    for (const id of state.current?.question?.ids ?? []) state.skipped.add(id);
    ask();
  }

  function stop() {
    if (!state) return;
    remember();
    state = null;
    host.ended?.('stopped');
    host.say(GUIDE_STOPPED);
  }

  function remember() {
    const contact = contactFrom(state.entries, state.values);
    const template = templateFrom(state.entries, state.values);
    host.remember(contact, Object.keys(template).length ? template : null);
    return contact;
  }

  function finish() {
    const contact = remember();
    state = null;
    host.ended?.('done');
    host.say(contact?.name ? `${GUIDE_DONE} ${GUIDE_CONTACT_SAVED(contact.name)}` : GUIDE_DONE);
  }

  /* An answer typed in the box. Resolves true when the guide took it (it is active), false otherwise. */
  async function take(text) {
    if (!state) return false;
    const t = fold(text).replace(/[.!¡¿?]/g, '').trim();
    if (STOP.test(t)) { stop(); return true; }
    if (SKIP.test(t)) { skip(); return true; }
    const current = state.current;
    if (current?.kind === 'side') {
      const role = state.side.find(r => t.includes(fold(r))) ?? state.side[pickOption(text, state.side)]; // «I'm the tenant» too
      if (!role) return false; // not a side: the ask box answers it, and the question waits
      chooseSide(role);
      return true;
    }
    const named = contactIn(text, state.contacts);
    if (named) { useContact(named); return true; }
    if (notAnswer(text, t)) return false;
    if (current?.kind === 'contact' && YES.test(t)) { useContact(current.contact); return true; }
    const question = current?.question;
    if (question?.group.startsWith('when:')) {
      // a date in parts: «hoy», «el 3 de enero», «3/1» fill the day, the month and the year at once
      const date = readDate(text, host.today());
      if (date) {
        const parts = state.entries.filter(e => question.ids.includes(e.id));
        put(Object.fromEntries(parts.map(e => [e.id, dateValue(e, date)])), null);
        ask();
        return true;
      }
    }
    const pending = pendingEntries(state.entries, state.values, state.skipped);
    const asked = question?.ids ?? [];
    const read = parseAnswer(text, pending, { today: host.today(), current: asked });
    let found = put(read.values, null);
    found += put(spreadAnswer(state.entries, asked, state.values), null);
    const answered = () => asked.some(id => state.values[id]);
    if (!answered() && host.answer) {
      const fields = pending.map(e => ({ id: e.id, field: e.field, label: String(e.label ?? '').slice(0, 200), question: question?.ids.includes(e.id) ? question.text.slice(0, 120) : '' }));
      const result = await host.answer(text, fields);
      if (!state) return true;
      if (result?.ok) {
        found += put(result.values, null);
        found += put(spreadAnswer(state.entries, asked, state.values), null);
      }
    }
    if (!found) {
      show(`${GUIDE_NOT_UNDERSTOOD} ${question?.text ?? ''}`.trim(), stopButtons());
      return true;
    }
    ask();
    return true;
  }

  return { start, take, skip, stop, reset, reask, active, values: () => ({ ...(state?.values ?? {}) }) };
}
