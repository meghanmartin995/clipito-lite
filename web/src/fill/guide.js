/* The guided fill (#224): after the person's own spots, the ask box asks for the rest of the document one short question at a time,
   reads natural answers («del 23 al 27 de diciembre a 90 la noche») and fills each value at once. It also offers saved contacts and
   stops whenever the person says so. No DOM: the box is reached through host. */
import {
  contactFrom, contactIn, derive, fillFromContact, fillFromTemplate, fits, fold, nextQuestion, parseAnswer, pendingEntries, sideQuestion, templateFrom,
} from './fieldmap.js';
import { GUIDE_CONTACT_SAVED, GUIDE_DONE, GUIDE_NOT_UNDERSTOOD, GUIDE_OTHER, GUIDE_SKIP, GUIDE_STOP, GUIDE_STOPPED, GUIDE_YES, guideFor } from './strings.js';

const STOP = /^(para|parar|stop|basta|ya esta|ya|dejalo|nada mas|fin|terminar|termina)$/;
const SKIP = /^(saltar|salta|siguiente|no se|ni idea|paso|omitir)$/;
const YES = /^(si|sí|vale|ok|correcto|eso|exacto)\b/;
const MAX_CONTACT_BUTTONS = 3;
/* A request to the box rather than an answer: it goes on to the box when the guide reads nothing in it. */
const COMMAND = /^(firma|firmar|descarga|descargar|quita|quitar|borra|borrar|gira|girar|traduce|traducir|busca|buscar|cambia|cambiar|pon|añade|anade|envia|enviar|deshaz|deshacer|rehaz|abre|mueve|resume|que |qué |cuál|cual|cuánto|cuanto|cuándo|cuando|dónde|donde|por qué|explica)/;

/* host: { ask(text, buttons): shows a question in the box with buttons [{ label, fn }]; say(text): a line in the box; apply(values, message):
   puts { id: value } in the document as one change; remember(contact, template): keeps them in this browser; answer(text, fields): the
   API's reading of an answer, { ok, values }; today(): Date } */
export function createGuide(host) {
  let state = null;

  const active = () => Boolean(state);
  const stopButtons = () => [{ label: GUIDE_SKIP, fn: () => skip() }, { label: GUIDE_STOP, fn: () => stop() }];

  /* Starts the guide. opts: { entries, values, roles, contacts, template, onSide(role) -> entries }. roles: the parties to ask the
     person's side between (none when it is known). Returns false when there is nothing to ask. */
  function start({ entries, values = {}, roles = [], contacts = [], template = null, onSide = null }) {
    state = { entries, values: { ...values }, skipped: new Set(), current: null, side: roles.length >= 2 ? roles : null, onSide, contacts, offered: false };
    const pre = template ? fillFromTemplate(entries, template, state.values) : {};
    if (Object.keys(pre).length) put(pre, null);
    return ask();
  }

  function put(values, message) {
    const fitted = Object.fromEntries(Object.entries(values).filter(([id, value]) => {
      const entry = state.entries.find(e => e.id === id);
      return entry && fits(entry.field, value);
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
      host.ask(sideQuestion(state.side), [...state.side.map(role => ({ label: role.charAt(0).toUpperCase() + role.slice(1), fn: () => chooseSide(role) })), { label: GUIDE_STOP, fn: () => stop() }]);
      return true;
    }
    const question = nextQuestion(state.entries, state.values, state.skipped);
    if (!question) { finish(); return false; }
    if (question.group.startsWith('who:') && state.contacts.length && !state.offered) {
      state.offered = true;
      const [first, ...rest] = state.contacts;
      state.current = { kind: 'contact', question, contact: first };
      host.ask(guideFor(first.name), [
        { label: GUIDE_YES, fn: () => useContact(first) },
        ...rest.slice(0, MAX_CONTACT_BUTTONS - 1).map(c => ({ label: c.name, fn: () => useContact(c) })),
        { label: GUIDE_OTHER, fn: () => { state.current = { kind: 'question', question }; host.ask(question.text, stopButtons()); } },
        { label: GUIDE_STOP, fn: () => stop() },
      ]);
      return true;
    }
    state.current = { kind: 'question', question };
    host.ask(question.text, stopButtons());
    return true;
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
      const role = state.side.find(r => t.includes(fold(r)));
      if (role) chooseSide(role);
      else host.ask(sideQuestion(state.side), [...state.side.map(r => ({ label: r.charAt(0).toUpperCase() + r.slice(1), fn: () => chooseSide(r) })), { label: GUIDE_STOP, fn: () => stop() }]);
      return true;
    }
    const named = contactIn(text, state.contacts);
    if (named) { useContact(named); return true; }
    if (current?.kind === 'contact' && YES.test(t)) { useContact(current.contact); return true; }
    const question = current?.question;
    const pending = pendingEntries(state.entries, state.values, state.skipped);
    const asked = question?.ids ?? [];
    const read = parseAnswer(text, pending, { today: host.today(), current: asked });
    let found = put(read.values, null);
    const answered = () => asked.some(id => state.values[id]);
    if (!answered() && host.answer) {
      const fields = pending.map(e => ({ id: e.id, field: e.field, label: String(e.label ?? '').slice(0, 200), question: question?.ids.includes(e.id) ? question.text.slice(0, 120) : '' }));
      const result = await host.answer(text, fields);
      if (!state) return true;
      if (result?.ok) found += put(result.values, null);
    }
    if (!found && COMMAND.test(t)) return false;
    if (!found) {
      host.ask(`${GUIDE_NOT_UNDERSTOOD} ${question?.text ?? ''}`.trim(), stopButtons());
      return true;
    }
    ask();
    return true;
  }

  return { start, take, skip, stop, active, values: () => ({ ...(state?.values ?? {}) }) };
}
