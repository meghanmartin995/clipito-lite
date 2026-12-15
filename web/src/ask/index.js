/* Root of the ask module: creates the client, the usage store and the view, and wires the box. */
import { run } from '../actions.js';
import { getClientId } from '../client-id.js';
import { captureError } from '../sentry.js';
import { createAskClient } from './ask-client.js';
import { createHealthClient } from './health-client.js';
import { createOwnKeyStore } from './own-key-store.js';
import { createOwnKeyView } from './own-key-view.js';
import { createFeedbackClient } from './feedback-client.js';
import { createUsageStore } from './usage-store.js';
import { WAKING_AFTER_MS, askUntilAwake, countAnswer, rate, remaining, runAsk, stepsToUndo } from './service.js';

export { pageLines, documentText } from './service.js';
import { createAskView } from './view.js';

const DEFAULT_API_URL = 'http://localhost:8000';
const GENERIC_WARNING = 'Algo ha fallado. Inténtalo de nuevo.';
const POLL_MS = 300;

const utcDay = () => new Date().toISOString().slice(0, 10);
const wait = () => new Promise(resolve => setTimeout(resolve, POLL_MS));

export function startAsk({ undoDepth, undoSteps, details, pageText, pageCount, isIdle, toast, remember }) {
  const baseUrl = import.meta.env.VITE_API_URL || DEFAULT_API_URL;
  const ownKeys = createOwnKeyStore();
  const client = createAskClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args), clientId: getClientId, ownKey: ownKeys.find });
  const feedbackClient = createFeedbackClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args) });
  const healthClient = createHealthClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args) });
  const store = createUsageStore();
  const lang = document.documentElement.lang === 'en' ? 'en' : 'es';
  const view = createAskView(document, { onTip: toast, lang });
  const keyView = createOwnKeyView(document, {
    lang,
    hasKey: () => ownKeys.find() !== '',
    onSave: key => {
      ownKeys.save(key);
      toast(keyView.texts.saved);
      showRemaining();
    },
    onRemove: () => {
      ownKeys.remove();
      toast(keyView.texts.removed);
      showRemaining();
    },
    onTip: toast,
  });
  // With an own key the free daily requests are not spent, so there is nothing to warn about.
  const showRemaining = () => view.showRemaining(ownKeys.find() ? Infinity : remaining(store.load(), utcDay()));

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

  // Counts the answer and drops the waiting dots as soon as the API replies.
  // The API is taken as awake once /healthz or any request got an answer from it.
  let awake = false;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const countingClient = {
    async ask(args) {
      const usedOwnKey = ownKeys.find() !== '';
      const wakingTimer = awake ? null : setTimeout(() => view.showWaking(), WAKING_AFTER_MS);
      let result;
      try {
        result = await askUntilAwake(client.ask, args, { now: Date.now, sleep, onWaking: view.showWaking });
      } finally {
        clearTimeout(wakingTimer);
      }
      if (result.reason !== 'asleep') awake = true;
      if (!usedOwnKey) store.save(countAnswer(store.load(), utcDay(), result));
      armFeedback(result.ok ? result.traceId : null);
      showRemaining();
      view.stopWaiting();
      return result;
    },
  };
  const deps = { client: countingClient, run, details, pageText, pageCount, isIdle, wait, onStep: view.showSteps, captureError };
  let sending = false;

  // Undoes what is left of the request, unless something else was done on top of it.
  function undoAll(start, end) {
    const now = undoDepth();
    const count = stepsToUndo({ start, end, now });
    if (count > 0) undoSteps(count);
    else if (now <= start) toast(view.texts.nothingToUndo);
  }

  async function submit(event) {
    event.preventDefault();
    const request = view.input.value.trim();
    if (!request || sending) return;
    sending = true;
    remember(request);
    view.clearInput();
    view.startWaiting();
    const start = undoDepth();
    try {
      const outcome = await runAsk(request, deps);
      if (outcome.kind === 'limited') await run('answer', { text: outcome.message });
      else if (outcome.kind === 'paused') view.showNotice(view.texts.paused, { label: view.texts.useOwnKey, onClick: keyView.open });
      else if (outcome.kind === 'asleep') view.showNotice(view.texts.asleep);
      else if (outcome.kind === 'error') toast(outcome.result?.reason === 'key_rejected' ? keyView.keyRejectedMessage : GENERIC_WARNING);
      if (outcome.kind === 'done' && outcome.steps >= 2 && !outcome.result.toolCalls.some(call => call.name === 'answer')) {
        await run('answer', { text: view.summary(outcome.ran) });
      }
      view.showAnswerFeedback();
      const end = undoDepth();
      if (outcome.kind === 'done') view.finishSteps(end - start >= 2 ? { onUndoAll: () => undoAll(start, end) } : {});
      else view.hideSteps();
    } catch (error) {
      captureError(error);
      view.stopWaiting();
      view.hideSteps();
      toast(GENERIC_WARNING);
    } finally {
      sending = false;
    }
  }

  view.form.addEventListener('submit', submit);
  showRemaining();
  healthClient.wake().then(ok => { if (ok) awake = true; });
}
