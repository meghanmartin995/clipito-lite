/* Root of the ask module: creates the client, the usage store and the view, and wires the box. */
import { run } from '../actions.js';
import { getClientId } from '../client-id.js';
import { isApiAwake, markApiAwake } from '../api-wake.js';
import { captureError } from '../sentry.js';
import { createAskClient } from './ask-client.js';
import { createHealthClient } from './health-client.js';
import { createOwnKeyStore } from './own-key-store.js';
import { createOwnKeyView } from './own-key-view.js';
import { createFeedbackClient } from './feedback-client.js';
import { createModelStore } from './model-store.js';
import { createModelView } from './model-view.js';
import { createOnDeviceClient } from './on-device-client.js';
import { createUsageStore } from './usage-store.js';
import { OFF_TOPIC_MESSAGE, WAKING_AFTER_MS, askPages, askUntilAwake, countAnswer, isLimited, maskDetails, rate, runAsk, runOnDevice, stepsToUndo, translateDocument as makeTranslation, unmaskDetails, withSendStatus } from './service.js';

export { pageLines, documentText } from './service.js';
export { quoteList } from './view.js';
import { createAskView, detailQuestion } from './view.js';
import { addTurn, conversationPayload, emptyConversation, readConversation, turnOf } from './conversation.js';
import { createConversationView } from './conversation-view.js';
import { setupThreadResize } from './resize.js';
import { createNextStep, nextFor } from './next-step.js';
export { NEXT_EN } from './next-step.js';
import { noteAiChange } from '../pdf/index.js';
import { chatLanguage } from '../chat-lang.js';
export { chatLanguage } from '../chat-lang.js';

const DEFAULT_API_URL = 'http://localhost:8000';
const GENERIC_WARNING = 'Algo ha fallado. Inténtalo de nuevo.';
const POLL_MS = 300;
const IDLE_WAIT_MS = 3000; // how long a request typed during a question of the app waits for the step that asked it to end

let active = null; // what startAsk set up, for the translate action: the app asks for a translation after the box ran

/* The reading copy of the document, for the translate action. input is what the action got: { language, translation? }.
   Returns { ok: true, language, pages, partial, model, heading, note, aiTitle } or { ok: false, reason, message }. */
export async function translateDocument(language, input = {}) {
  if (!active) return { ok: false, reason: 'unavailable', message: GENERIC_WARNING };
  return active.translateDocument(language, input);
}

/* True when an own Anthropic key is saved in this browser (Olvidar deletes it). */
export const hasOwnKey = () => createOwnKeyStore().find() !== '';

/* Olvidar: the conversations of the box leave memory and the list above the box empties (storage is cleared by files/). */
export function forgetConversations() {
  active?.forgetConversations();
}

/* The open document changed: the list above the box shows its conversation. */
export function showConversation() {
  active?.refreshConversation();
}

/* Expands the box into the conversation panel: Rellenar por mí runs as a conversation in it. */
export function openChat() {
  active?.openChat();
}

/* Folds it again when the fill ends, unless the person expanded it herself. */
export function foldChat() {
  active?.foldChat();
}

/* Folds the thread until the next message, so the page under it shows (choosing where to sign on a phone). */
export function foldThread() {
  active?.foldThread();
}

/* A message of this visit in the chat: who 'me' (what the person answered, typed or chosen) or 'app' (a question of the app,
   kept in the thread once it is answered). */
export function chatNote(who, text) {
  active?.note(who, text);
}

/* The next step in the box: the placeholder, one short line and its chips for the state of the main button
   (fill, missing, sign, send or download; opts: { canSend, photo }). */
export function showNext(mode, opts) {
  active?.next.show(nextFor(mode, opts));
}

/* Sends request through the box, as if typed: a chip or the main button. action is the step the API's rules plan for it
   («rellénalo» is fill), so the box runs that step here, without the API, and keeps the turn in the conversation the same way. */
export function askNow(request, action) {
  active?.askNow(request, action);
}

/* A question of the app inside the conversation, answered with a chip or by typing: options [{ label, fn }]; close runs when
   it ends without an answer. Returns the function that ends it, or null when the box is not there. */
export function chatQuestion(text, options, close) {
  return active ? active.next.ask(text, options, close) : null;
}

export const isChatAsking = () => Boolean(active?.next.isAsking());

/* Forget: removes the saved own key and leaves its panel empty. */
export function forgetOwnKey() {
  if (active) active.forgetOwnKey();
  else createOwnKeyStore().remove();
}

const utcDay = () => new Date().toISOString().slice(0, 10);
const wait = () => new Promise(resolve => setTimeout(resolve, POLL_MS));

/* pageText(max): the text of the pages in at most max characters; pages(): { pages: [{ n, text }], current }, every page and the current one
   (optional: without it the box sends the whole text); sendStatus(): the state of the open document's send as text, '' when it was not sent;
   items(): what the person added to the pages, [{ type, page, id, text? }] (optional); intercept(request): the guided fill of fill/ (#224),
   which takes the answers to its questions first and resolves true when it took the request (optional); resume(): runs after a request
   the intercept left to the box, so the guide's question comes back under the answer.
   documentKey(): which document is open, the same across reloads for a saved file; conversations: { find(key), save(key, conversation) }
   keeps each document's conversation with the document (#211); onPage(n) goes to page n from a quote of the list. */
export function startAsk({ intercept, resume = () => {}, asking = () => false, questioning = asking, undoDepth, undoSteps, details, pageText, pages, sendStatus = () => '', pageCount, hasSignature, items, isIdle, toast, remember, documentKey = () => 'doc', conversations = null, onPage = () => {} }) {
  const baseUrl = import.meta.env.VITE_API_URL || DEFAULT_API_URL;
  const ownKeys = createOwnKeyStore();
  const client = createAskClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args), clientId: getClientId, ownKey: ownKeys.find });
  const feedbackClient = createFeedbackClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args) });
  const healthClient = createHealthClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args) });
  const store = createUsageStore();
  const lang = document.documentElement.lang === 'en' ? 'en' : 'es';
  const view = createAskView(document, { onTip: toast, lang: chatLanguage.current });
  const keyView = createOwnKeyView(document, {
    lang,
    hasKey: () => ownKeys.find() !== '',
    onSave: key => {
      ownKeys.save(key);
      toast(keyView.texts.saved);
      showLimited();
    },
    onRemove: () => {
      ownKeys.remove();
      toast(keyView.texts.removed);
      showLimited();
    },
    onTip: toast,
  });
  // The model the person chose (Haiku by default), remembered in this browser.
  const models = createModelStore();
  createModelView(document, { lang, current: models.find, onChoose: models.save });
  // Only a 429 of the API turns the field to «only questions»; with an own key the free requests are not spent.
  const showLimited = () => view.showLimited(!ownKeys.find() && isLimited(store.load(), utcDay()));

  let feedback = null;

  // One rating per request: a thumb in the bar or in the answer marks both and sends once.
  function armFeedback(traceId) {
    feedback = traceId ? { traceId, value: null } : null;
    view.setFeedback(feedback ? onRate : null);
  }

  function onRate(value) {
    const next = rate(feedback, value);
    if (next === feedback) return;
    feedback = next;
    view.markFeedback(value);
    feedbackClient.record({ traceId: next.traceId, value });
  }

  // Counts the answer and drops the waiting line as soon as the API replies.
  // The API is taken as awake once /healthz or any request got an answer from it.
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const countingClient = {
    async ask(args) {
      const usedOwnKey = ownKeys.find() !== '';
      view.showThinking();
      const wakingTimer = isApiAwake() ? null : setTimeout(() => view.showWaking(), WAKING_AFTER_MS);
      let result;
      try {
        result = await askUntilAwake(client.ask, { ...args, model: models.find() }, { now: Date.now, sleep, onWaking: view.showWaking, onEvent: view.showProgress });
      } finally {
        clearTimeout(wakingTimer);
      }
      if (result.reason !== 'asleep') markApiAwake();
      if (!usedOwnKey) store.save(countAnswer(store.load(), utcDay(), result));
      armFeedback(result.ok ? result.traceId : null);
      view.showModel(result.ok ? result.model : null, result.ok ? result.route : null);
      showLimited();
      view.stopWaiting();
      return result;
    },
  };
  const device = createOnDeviceClient(globalThis);
  // What the box reads: the pages and, after them, who signed this document and when (only this document's send). A translation reads only the pages.
  const askText = () => withSendStatus(pageText, sendStatus());
  // The API reads the pages and chooses the ones the model needs; the state of the send goes with them.
  const askDocument = pages
    ? async () => {
        const read = await pages();
        return { pages: askPages(read.pages, read.current), current: read.current, status: sendStatus() };
      }
    : undefined;
  // Before set_detail saves: one question at the foot of the page, like the side question of signing. Esc or another message is a no.
  const confirmDetail = ({ key, value }) => new Promise(resolve => {
    const question = detailQuestion(key, value, chatLanguage.current());
    if (!question) return resolve(true); // not one of the six details: set_detail itself refuses it
    toast(question, false, { buttons: [{ label: view.texts.cancel, fn: () => resolve(false) }, { label: view.texts.change, fn: () => resolve(true) }], stay: true, gone: () => resolve(false) });
  });
  // A step that changes the document marks the PDF written from it as changed with AI (AI Act art. 50.2).
  // The conversation of each document (#211): in memory by documentKey, loaded from and saved with the document.
  const talks = new Map();
  let forgets = 0;
  setupThreadResize(document);
  const convoView = createConversationView(document, {
    lang: chatLanguage.current,
    stepNames: view.stepNames,
    cancelledName: step => {
      const [name] = view.stepNames([step]);
      return name ? `${name[0].toUpperCase()}${name.slice(1)} · ${view.texts.cancelled}` : '';
    },
    onPage,
    // «Borrar conversación»: the saved turns of this document go too
    onClear: restoreView => {
      const key = documentKey();
      const before = talks.get(key) ?? null;
      const empty = emptyConversation();
      talks.set(key, empty);
      convoView.show([]);
      conversations?.save(key, empty)?.catch?.(captureError);
      // Deshacer brings it back, as it was
      toast(view.texts.cleared ?? 'Conversación borrada', false, { label: view.texts.undo ?? 'Deshacer', fn: () => {
        if (documentKey() !== key || !before) return;
        talks.set(key, before);
        conversations?.save(key, before)?.catch?.(captureError);
        restoreView?.();
        shown(before);
      } });
    },
  });
  const shown = conversation => {
    const read = readConversation(conversation);
    convoView.show(read.turns.map(turn => unmaskDetails(turn, details())), read.dropped);
  };
  async function conversationOf(key) {
    if (talks.has(key)) return talks.get(key);
    const epoch = forgets;
    let found = null;
    try { found = conversations ? await conversations.find(key) : null; } catch (error) { captureError(error); }
    if (epoch !== forgets) return emptyConversation();
    if (!talks.has(key)) talks.set(key, readConversation(found));
    return talks.get(key);
  }
  let lastKey = null;
  async function refreshConversation() {
    const key = documentKey();
    if (key !== lastKey) convoView.reset(key, { first: lastKey === null }); // another document: the notes of this visit stay with the one before
    lastKey = key;
    const conversation = await conversationOf(key);
    if (key === documentKey()) shown(conversation);
  }
  async function keepTurn(key, request, outcome) {
    const turn = turnOf(request, outcome);
    if (!turn) return;
    const next = addTurn(await conversationOf(key), turn);
    talks.set(key, next);
    if (key === documentKey()) shown(next);
    try { await conversations?.save(key, next); } catch (error) { captureError(error); }
  }
  const deps = { lang: chatLanguage.forApi, client: countingClient, run, details, pageText: askText, pages: askDocument, pageCount, hasSignature, items, isIdle, wait, onStep: view.showSteps, captureError, onChange: noteAiChange, confirmDetail };
  let sending = false;

  // Undoes what is left of the request, unless something else was done on top of it.
  function undoAll(start, end) {
    const now = undoDepth();
    const count = stepsToUndo({ start, end, now });
    if (count > 0) undoSteps(count);
    else if (now <= start) toast(view.texts.nothingToUndo);
  }

  // The browser translates if it can; otherwise the document goes to the API in a new request, which counts.
  async function translateDocument(language, input) {
    const code = typeof language === 'string' ? language.trim() : '';
    const rawText = () => pageText();
    let made = code ? await makeTranslation({ language: code, translation: input.translation }, { device, pageText: rawText }) : { ok: false, reason: 'unavailable' };
    if (!made.ok && made.reason === 'unavailable' && code) {
      const result = await countingClient.ask({
        request: maskDetails(`Traduce el documento al idioma con código ${code}`, details()),
        pageText: maskDetails(await pageText(), details()),
        pageCount: pageCount(),
        translateOnServer: true,
      });
      if (result.ok && result.translation) {
        made = await makeTranslation({ language: code, translation: unmaskDetails({ ...result.translation, model: result.translation.model ?? result.model }, details()) }, { device, pageText: rawText });
      } else if (!result.ok && (result.reason === 'limited' || result.reason === 'actions_limited')) {
        return { ok: false, reason: 'limited', message: result.message };
      }
    }
    if (!made.ok) return { ...made, message: view.translationFailure(made.reason) };
    return { ...made, ...view.translationLabels(made.language, { partial: made.partial }), aiTitle: view.aiTitle(made.model) };
  }
  function forgetOwnKey() {
    ownKeys.remove();
    keyView.refresh();
    showLimited();
  }
  function forgetConversations() {
    forgets += 1;
    talks.clear();
    convoView.show([]);
  }
  // A chip or the main button: its request goes through submit like a typed one; quick is the step it stands for.
  let quick = null;
  let running = ''; // the request the box is running
  const next = createNextStep(document, { form: view.form, input: view.input, convo: convoView, send: (request, action) => askNow(request, action), pending: () => (sending ? running : ''), busy: questioning });
  function askNow(request, action) {
    if (sending) return;
    quick = { request, action };
    view.input.value = request;
    view.form.requestSubmit();
  }
  const QUICK_INPUT = { download: { format: 'pdf' } };
  // The step of a chip run here, without the API: the same action the rules of the API plan for its request.
  async function runHere(action) {
    view.stopWaiting();
    const input = QUICK_INPUT[action] ?? {};
    const result = await run(action, input);
    if (result?.ok === false && result.reason === 'cancelled') return { kind: 'stopped', ran: [], cancelled: { name: action, input }, result: { toolCalls: [] } };
    return { kind: 'done', steps: 1, ran: [{ name: action, input }], result: { toolCalls: [] } };
  }
  active = { translateDocument, forgetOwnKey, forgetConversations, refreshConversation, askNow, next, openChat: () => convoView.open({ force: true }), foldChat: () => convoView.foldIfApp(), foldThread: () => convoView.foldThread(), note: (who, text) => convoView.note(who, text) };

  // A blocked answer carries no IA label: only an answer of the model does.
  async function answerOnDevice(local) {
    armFeedback(null);
    if (local.kind === 'translate') await run('translate', { language: local.language });
    else await run('answer', { text: local.kind === 'blocked' ? OFF_TOPIC_MESSAGE : local.text });
    view.stopWaiting();
    view.showModel(local.kind === 'answered' ? local.model : null);
  }

  async function submit(event) {
    event.preventDefault();
    const request = view.input.value.trim();
    const action = quick?.request === request ? quick.action : null;
    quick = null;
    if (!request) return;
    // what she types sets the chat's language (a chip or the main button says nothing about it)
    if (!action) chatLanguage.note(request);
    // a request typed while the fill asks a detail (the fill is the request running): it runs beside it, and the question comes back
    if (sending) {
      if (!sideSending && asking()) { await sideRequest(request); return; }
      // a request typed while a question of the app was open (¿Rellenas como…?): the request ends the question, and it runs as soon as
      // the step that waited for the answer has ended; one Enter. Still running after a few seconds: it stays in the field, as before
      if (sideSending || !await idleWithin(IDLE_WAIT_MS)) return;
    }
    sending = true;
    running = request;
    remember(request);
    convoView.begin(request);
    view.clearInput();
    view.startWaiting();
    const start = undoDepth();
    const key = documentKey();
    let declined = false; // the guided fill had a question waiting and left this request to the box
    try {
      if (action) { // the API plans these requests by rules into this same step: run it here, at once and offline too
        await keepTurn(key, request, await runHere(action));
        return;
      }
      if (intercept && await intercept(request)) {
        view.stopWaiting();
        return;
      }
      declined = Boolean(intercept);
      const features = await device.features();
      const local = action ? null : await runOnDevice(request, { device, features, pageText: askText, lang: chatLanguage.current() });
      if (local) {
        await answerOnDevice(local);
        await keepTurn(key, request, local);
        return;
      }
      const translateOnServer = !(features.translator && features.detector);
      const conversation = await conversationOf(key);
      const outcome = await runAsk(request, { ...deps, translateOnServer, conversation: saved => conversationPayload(conversation, saved) });
      await keepTurn(key, request, outcome);
      if (outcome.kind === 'limited') await run('answer', { text: outcome.message });
      else if (outcome.kind === 'paused') view.showNotice(view.texts.paused, { label: view.texts.useOwnKey, onClick: keyView.open });
      else if (outcome.kind === 'asleep') view.showNotice(view.texts.asleep);
      else if (outcome.kind === 'error') toast(outcome.result?.reason === 'key_rejected' ? keyView.keyRejectedMessage : GENERIC_WARNING);
      if (outcome.kind === 'done' && outcome.steps >= 2 && !outcome.result.toolCalls.some(call => call.name === 'answer')) {
        await run('answer', { text: view.summary(outcome.ran) });
      }
      // After every answer is shown: the IA label goes on the answers of a model, never on a blocked one.
      view.showModel(outcome.kind === 'blocked' ? null : outcome.result?.model ?? null, outcome.result?.route ?? null);
      view.showAnswerFeedback();
      const end = undoDepth();
      const undoable = end - start >= 2 ? { onUndoAll: () => undoAll(start, end) } : {};
      if (outcome.kind === 'done') view.finishSteps({ done: outcome.ran, ...undoable });
      else if (outcome.kind === 'stopped' && outcome.cancelled) view.finishSteps({ done: outcome.ran, cancelled: outcome.cancelled, ...undoable });
      else view.hideSteps();
    } catch (error) {
      captureError(error);
      view.stopWaiting();
      view.hideSteps();
      toast(GENERIC_WARNING);
    } finally {
      sending = false;
      // the dots never outlive the request, whatever path it took (an answer, a notice, an error or a step that stopped)
      if (!sideSending) view.stopWaiting();
      convoView.settle();
      // the guided fill's question comes back once, under the answer; so does a question of the app with chips
      if (declined) resume();
      next.reask();
    }
  }

  // true once no request runs, checked every 50 ms for at most ms
  async function idleWithin(ms) {
    for (let waited = 0; sending && waited < ms; waited += 50) await new Promise(resolve => setTimeout(resolve, 50));
    return !sending;
  }

  let sideSending = false;
  async function sideRequest(request) {
    sideSending = true;
    chatLanguage.note(request);
    remember(request);
    convoView.note('me', request);
    view.clearInput();
    out: try {
      const features = await device.features();
      const local = await runOnDevice(request, { device, features, pageText: askText, lang: chatLanguage.current() });
      if (local) { await answerOnDevice(local); break out; }
      view.startWaiting();
      const key = documentKey();
      const conversation = await conversationOf(key);
      const outcome = await runAsk(request, { ...deps, translateOnServer: !(features.translator && features.detector), conversation: saved => conversationPayload(conversation, saved) });
      view.stopWaiting();
      if (outcome.kind === 'limited') await run('answer', { text: outcome.message });
      else if (outcome.kind === 'asleep') view.showNotice(view.texts.asleep);
      else if (outcome.kind === 'error') toast(GENERIC_WARNING);
      view.showModel(outcome.kind === 'blocked' ? null : outcome.result?.model ?? null, outcome.result?.route ?? null);
    } catch (error) {
      captureError(error);
      view.stopWaiting();
      toast(GENERIC_WARNING);
    } finally {
      sideSending = false;
      view.stopWaiting();
      view.hideSteps();
      resume();
    }
  }

  view.form.addEventListener('submit', submit);
  showLimited();
  refreshConversation();
  healthClient.wake().then(ok => { if (ok) markApiAwake(); });
}
