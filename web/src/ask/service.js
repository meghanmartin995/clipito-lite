import { NOT_AVAILABLE_MESSAGE } from '../actions.js';

export const DAILY_LIMIT = 10;
export const DETAIL_KEYS = ['name', 'dni', 'address', 'email', 'phone', 'iban'];

const hasValue = (details, key) => typeof details?.[key] === 'string' && details[key] !== '';

/* Replaces each saved detail found in the text with its {{key}} marker, longest value first. */
export function maskDetails(text, details) {
  return DETAIL_KEYS.filter(key => hasValue(details, key))
    .sort((a, b) => details[b].length - details[a].length)
    .reduce((masked, key) => masked.split(details[key]).join(`{{${key}}}`), String(text));
}

/* Replaces {{key}} markers with the saved detail in a text, list or object, without changing the input. */
export function unmaskDetails(value, details) {
  if (typeof value === 'string') {
    return value.replace(/\{\{(\w+)\}\}/g, (marker, key) =>
      DETAIL_KEYS.includes(key) && hasValue(details, key) ? details[key] : marker);
  }
  if (Array.isArray(value)) return value.map(item => unmaskDetails(item, details));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, unmaskDetails(item, details)]));
  }
  return value;
}

export function remaining(usage, today) {
  return usage.day === today ? Math.max(0, DAILY_LIMIT - usage.used) : DAILY_LIMIT;
}

/* New usage after an answer: 200 not blocked and 502 count, 429 fills the day. */
export function countAnswer(usage, today, result) {
  const used = usage.day === today ? usage.used : 0;
  if (result.reason === 'limited') return { day: today, used: DAILY_LIMIT };
  const counts = result.ok ? !result.blocked : result.counted === true;
  return { day: today, used: counts ? used + 1 : used };
}

/* One rating per request: the first value sticks, later ones and a missing feedback change nothing. */
export function rate(feedback, value) {
  if (!feedback || feedback.value !== null) return feedback;
  return { ...feedback, value };
}

/* Asks the API and runs the tool calls it returns, in order. Everything comes in through deps. */
export async function runAsk(request, deps) {
  const { client, run, details, pageText, pageCount, isIdle, wait, onStep, captureError } = deps;
  const result = await client.ask({
    request,
    pageText: maskDetails(pageText(), details()),
    pageCount: pageCount(),
  });
  if (!result.ok) {
    return result.reason === 'limited'
      ? { kind: 'limited', message: result.message, result }
      : { kind: 'error', result };
  }
  if (result.blocked) {
    await run('answer', { text: result.message });
    return { kind: 'blocked', result };
  }
  if (result.toolCalls.length === 0) {
    await run('answer', { text: NOT_AVAILABLE_MESSAGE });
    return { kind: 'done', steps: 0, result };
  }

  const steps = result.toolCalls.filter(call => call.name !== 'answer').length;
  let step = 0;
  for (const { name, input } of result.toolCalls) {
    while (!isIdle()) await wait();
    if (name !== 'answer') onStep(++step, steps);
    try {
      const outcome = await run(name, unmaskDetails(input, details()));
      if (outcome?.ok === false) {
        if (outcome.reason === 'not_available') await run('answer', { text: outcome.message });
        return { kind: 'stopped', steps: step, result };
      }
    } catch (error) {
      captureError(error);
      return { kind: 'error', result };
    }
  }
  return { kind: 'done', steps, result };
}
