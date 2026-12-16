/* The conversation of the box about one document (#211): every request and what happened with it. Pure: no DOM and no network.
   A turn keeps what the person typed and what the API gave back, with the saved details as the person sees them; what is sent
   to the API is masked again (maskDetails) every time. Nothing is forgotten between requests: past MAX_SENT_CHARS, the oldest
   turns go to the API as one running summary made here, without AI, and the recent ones word for word. */
import { clipAnswer, maskDetails } from './service.js';

// What goes to the API word for word: at most this many characters and turns; the last KEEP_RECENT always go whole.
export const MAX_SENT_CHARS = 6000;
export const MAX_SENT_TURNS = 30;
export const KEEP_RECENT = 3;
// The oldest turns go into the summary COMPACT_STEP at a time, so the summary (and the API's cache of it) changes rarely.
export const COMPACT_STEP = 5;
export const MAX_SUMMARY_CHARS = 3000;
// Turns kept per document; older ones only leave a count in the summary.
export const MAX_STORED_TURNS = 200;
export const ANSWER_CHARS = 200;
const MAX_RESULT_CHARS = 400;
const SUMMARY_PART = 120;
const MAX_REQUEST = 1000;

export const emptyConversation = () => ({ dropped: 0, turns: [] });

/* A conversation read back from storage, or an empty one for anything that is not one. */
export function readConversation(value) {
  if (!value || !Array.isArray(value.turns)) return emptyConversation();
  const turns = value.turns.filter(turn => turn && typeof turn.request === 'string' && turn.request.trim());
  return { dropped: Number.isInteger(value.dropped) && value.dropped > 0 ? value.dropped : 0, turns };
}

const short = value => (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') && String(value).length <= 40;

/* The input of a step without long texts: what tells «la otra página» from this one (pages, type, window, which…). */
function stepInput(input) {
  const kept = {};
  for (const [key, value] of Object.entries(input ?? {})) {
    if (short(value)) kept[key] = value;
    else if (Array.isArray(value) && value.length <= 20 && value.every(short)) kept[key] = value;
  }
  return kept;
}

/* The turn of a request that ended, from what runAsk returned, or null when nothing reached the document or the person: a blocked
   request (it could carry an injection), a limit, an error or an API asleep. local is an answer of the browser's own AI. */
export function turnOf(request, outcome, { at = Date.now() } = {}) {
  const text = String(request ?? '').trim().slice(0, MAX_REQUEST);
  if (!text || !outcome) return null;
  if (outcome.kind === 'answered') return { request: text, steps: [], answer: { text: String(outcome.text ?? ''), evidence: [] }, at };
  if (outcome.kind !== 'done' && outcome.kind !== 'stopped') return null;
  const calls = outcome.result?.toolCalls ?? [];
  const answerCall = calls.find(call => call.name === 'answer');
  const answer = answerCall
    ? { text: String(answerCall.input?.text ?? ''), evidence: Array.isArray(answerCall.input?.evidence) ? answerCall.input.evidence : [] }
    : null;
  const steps = (outcome.ran ?? []).map(({ name, input }) => ({ name, input: stepInput(input) }));
  const cancelled = outcome.cancelled ? { name: outcome.cancelled.name, input: stepInput(outcome.cancelled.input) } : null;
  return { request: text, steps, answer, ...(cancelled ? { cancelled } : {}), at };
}

/* The conversation with one more turn at the end; past MAX_STORED_TURNS the oldest go and are counted in dropped. */
export function addTurn(conversation, turn) {
  const current = readConversation(conversation);
  if (!turn) return current;
  const turns = [...current.turns, turn];
  const extra = Math.max(0, turns.length - MAX_STORED_TURNS);
  return { dropped: current.dropped + extra, turns: turns.slice(extra) };
}

const stepText = ({ name, input }) => {
  const args = Object.entries(input ?? {}).map(([key, value]) => `${key}=${Array.isArray(value) ? value.join(',') : value}`);
  return args.length ? `${name}(${args.join(', ')})` : name;
};

/* What happened, in one short line for the model: the steps done, the one cancelled and the answer cut to ANSWER_CHARS. */
export function turnResult(turn) {
  const parts = [];
  if (turn.steps?.length) parts.push(`Hecho: ${turn.steps.map(stepText).join('; ')}`);
  if (turn.cancelled) parts.push(`Cancelado: ${stepText(turn.cancelled)}`);
  if (turn.answer?.text) parts.push(`Respuesta: ${clipAnswer(turn.answer.text, ANSWER_CHARS)}`);
  return clipAnswer(parts.join('. ') || 'Nada', MAX_RESULT_CHARS);
}

/* The turns as the API gets them, masked with the saved details. */
function sentTurns(turns, details) {
  return turns.map(turn => ({ request: maskDetails(turn.request, details), result: maskDetails(turnResult(turn), details) }));
}

const size = turns => turns.reduce((sum, turn) => sum + turn.request.length + turn.result.length, 0);

/* How many of the oldest turns go into the summary: none while the rest fits, then COMPACT_STEP more at a time. */
export function summarizedCount(sent) {
  const n = sent.length;
  let k = 0;
  while (k < n - KEEP_RECENT && (size(sent.slice(k)) > MAX_SENT_CHARS || n - k > MAX_SENT_TURNS)) {
    k = Math.min(k + COMPACT_STEP, n - KEEP_RECENT);
  }
  return k;
}

/* The running summary of the oldest turns: one line each, «- request → what happened», in order. Past MAX_SUMMARY_CHARS the oldest
   lines leave only a count, as do the turns that storage dropped. The same turns always give the same text. */
export function summaryOf(sent, dropped = 0) {
  const lines = sent.map(turn => `- ${clipAnswer(turn.request, SUMMARY_PART)} → ${clipAnswer(turn.result, SUMMARY_PART)}`);
  let gone = dropped;
  const head = () => (gone ? `(${gone} peticiones anteriores sin detalle)` : '');
  const text = () => [head(), ...lines].filter(Boolean).join('\n');
  while (lines.length && text().length > MAX_SUMMARY_CHARS) {
    lines.shift();
    gone += 1;
  }
  return text().slice(0, MAX_SUMMARY_CHARS);
}

/* What goes to the API with a request: { history: [{ request, result }], historySummary }, masked. */
export function conversationPayload(conversation, details) {
  const current = readConversation(conversation);
  const sent = sentTurns(current.turns, details);
  const k = summarizedCount(sent);
  const historySummary = k || current.dropped ? summaryOf(sent.slice(0, k), current.dropped) : '';
  return { history: sent.slice(k), historySummary };
}
