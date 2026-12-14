/* Root of the ask module: creates the client, the usage store and the view, and wires the box. */
import { run } from '../actions.js';
import { getClientId } from '../client-id.js';
import { captureError } from '../sentry.js';
import { createAskClient } from './ask-client.js';
import { createFeedbackClient } from './feedback-client.js';
import { createUsageStore } from './usage-store.js';
import { countAnswer, rate, remaining, runAsk } from './service.js';

export { pageLines, documentText } from './service.js';
import { createAskView } from './view.js';

const DEFAULT_API_URL = 'http://localhost:8000';
const GENERIC_WARNING = 'Algo ha fallado. Inténtalo de nuevo.';
const POLL_MS = 300;

const utcDay = () => new Date().toISOString().slice(0, 10);
const wait = () => new Promise(resolve => setTimeout(resolve, POLL_MS));

export function startAsk({ details, pageText, pageCount, isIdle, toast, remember }) {
  const baseUrl = import.meta.env.VITE_API_URL || DEFAULT_API_URL;
  const client = createAskClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args), clientId: getClientId });
  const feedbackClient = createFeedbackClient({ baseUrl, fetch: (...args) => globalThis.fetch(...args) });
  const store = createUsageStore();
  const view = createAskView(document, { onTip: toast });
  const showRemaining = () => view.showRemaining(remaining(store.load(), utcDay()));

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
  const countingClient = {
    async ask(args) {
      const result = await client.ask(args);
      store.save(countAnswer(store.load(), utcDay(), result));
      armFeedback(result.ok ? result.traceId : null);
      showRemaining();
      view.stopWaiting();
      return result;
    },
  };
  const deps = { client: countingClient, run, details, pageText, pageCount, isIdle, wait, onStep: view.showSteps, captureError };
  let sending = false;

  async function submit(event) {
    event.preventDefault();
    const request = view.input.value.trim();
    if (!request || sending) return;
    sending = true;
    remember(request);
    view.clearInput();
    view.startWaiting();
    try {
      const outcome = await runAsk(request, deps);
      if (outcome.kind === 'limited') await run('answer', { text: outcome.message });
      else if (outcome.kind === 'error') toast(GENERIC_WARNING);
      view.showAnswerFeedback();
      if (outcome.kind === 'done') view.finishSteps();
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
}
