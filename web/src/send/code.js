/* Rules of the code to sign: who sends asks for a 6-digit code sent to the signer's mobile (SMS) or email,
   and who signs types it before seeing the document. Pure: no DOM, no network, imports nothing. */

export const CODE_LENGTH = 6;

/* The channel a destination goes by: an address with @ is an email, anything else a mobile. */
export const channelOf = text => (String(text ?? '').includes('@') ? 'email' : 'sms');

/* A mobile as the API takes it, or null: Spanish mobiles may come without +34; a Spanish landline gets no SMS. */
export function cleanPhone(raw) {
  let text = String(raw ?? '').trim().replace(/[\s().\-/]/g, '');
  if (text.startsWith('00')) text = `+${text.slice(2)}`;
  if (/^[67]\d{8}$/.test(text)) text = `+34${text}`;
  else if (/^34[67]\d{8}$/.test(text)) text = `+${text}`;
  if (!/^\+[1-9]\d{6,14}$/.test(text)) return null;
  if (text.startsWith('+34') && !/^\+34(6\d|7[1-4])\d{7}$/.test(text)) return null;
  return text;
}

export const cleanEmail = raw => {
  const text = String(raw ?? '').trim();
  return text.length <= 254 && /^[^\s@<>,;"']{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(text) ? text : null;
};

/* What she typed in «Móvil o correo» as { channel, to }, or null when it is not one of the channels offered. */
export function codeDestination(text, channels) {
  const channel = channelOf(text);
  if (!channels.includes(channel)) return null;
  const to = channel === 'email' ? cleanEmail(text) : cleanPhone(text);
  return to ? { channel, to } : null;
}

/* The label of the field and the line of the (i), for the channels the API has. */
export function codeWords(channels) {
  const sms = channels.includes('sms');
  const email = channels.includes('email');
  const by = sms && email ? 'por SMS o correo' : sms ? 'por SMS' : 'por correo';
  return {
    label: sms && email ? 'Móvil o correo' : sms ? 'Móvil' : 'Correo',
    tip: `Úsalo en contratos o documentos importantes: confirma que firma quien dice ser. La persona recibe un código ${by}.`,
  };
}

/* Only digits, at most six: what the code field keeps of what she types or pastes. */
export const codeDigits = text => String(text ?? '').replace(/\D/g, '').slice(0, CODE_LENGTH);

const CHANNEL_NAME = { sms: 'SMS', email: 'correo' };
const EVENT_LABEL = { code_sent: 'Código enviado', code_verified: 'Código verificado' };

/* The lines of the code for the signature record: { label, time, via } per event, in order, e.g. «Código enviado», time, «SMS a ···678». */
export function codeRows(events) {
  return (events ?? []).filter(e => EVENT_LABEL[e.type]).map(e => ({
    label: EVENT_LABEL[e.type], time: e.at, via: `${CHANNEL_NAME[e.channel] ?? e.channel} a ${e.to}`,
  }));
}
