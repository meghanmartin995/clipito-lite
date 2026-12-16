/* The passkey that unlocks the saved certificate: WebAuthn with the PRF extension on the platform authenticator (Touch ID).
   Infrastructure: no storage, no UI. The relying party is the host of the page; nothing is sent to a server,
   only the PRF output is used, to derive the key of key-wrap.js. */
import { PRF_SALT } from './key-wrap.js';
import { touchCancelled, touchFailed } from './errors.js';

const PKC = () => globalThis.PublicKeyCredential;
const creds = () => globalThis.navigator?.credentials;
const random = n => globalThis.crypto.getRandomValues(new Uint8Array(n));
const rpId = () => globalThis.location.hostname;
const bytes = b => (b ? new Uint8Array(b instanceof ArrayBuffer ? b : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)) : null);

/* NotAllowedError is what the browser gives when the person cancels Touch ID or lets it time out. */
const failure = e => (e?.name === 'NotAllowedError' || e?.name === 'AbortError' ? touchCancelled(e) : touchFailed(e));

/* True when this browser has a platform authenticator with user verification and the PRF extension. Never throws. */
export async function touchIdAvailable() {
  try {
    if (!globalThis.isSecureContext || !PKC() || !creds()?.create) return false;
    if (typeof PKC().getClientCapabilities !== 'function') return false;
    const caps = await PKC().getClientCapabilities();
    if (caps?.['extension:prf'] !== true) return false;
    return (await PKC().isUserVerifyingPlatformAuthenticatorAvailable?.()) === true;
  } catch {
    return false;
  }
}

/* One Touch ID assertion of credentialId with the PRF. Returns the 32 bytes of the PRF output. */
export async function unlockPasskey(credentialId) {
  let cred;
  try {
    cred = await creds().get({
      publicKey: {
        challenge: random(32),
        rpId: rpId(),
        allowCredentials: [{ type: 'public-key', id: credentialId }],
        userVerification: 'required',
        timeout: 60_000,
        extensions: { prf: { eval: { first: PRF_SALT } } },
      },
    });
  } catch (e) { throw failure(e); }
  const out = bytes(cred?.getClientExtensionResults?.().prf?.results?.first);
  if (!out) throw touchFailed();
  return out;
}

/* Creates the passkey (Touch ID) and returns { credentialId, prf }. When the authenticator gives no PRF output at creation,
   one assertion follows to get it. Throws touch_cancelled or touch_failed (no PRF). */
export async function createPasskey() {
  let cred;
  try {
    cred = await creds().create({
      publicKey: {
        challenge: random(32),
        rp: { id: rpId(), name: 'Clipito' },
        user: { id: random(16), name: 'Certificado digital', displayName: 'Certificado digital' },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
        timeout: 60_000,
        extensions: { prf: { eval: { first: PRF_SALT } } },
      },
    });
  } catch (e) { throw failure(e); }
  const prf = cred?.getClientExtensionResults?.().prf;
  if (!prf?.enabled && !prf?.results?.first) throw touchFailed();
  const credentialId = bytes(cred.rawId);
  const first = bytes(prf.results?.first);
  if (first) return { credentialId, prf: first };
  // the person has just approved Touch ID: a refusal of this second request is the browser's (Safari asks for a new click), not theirs
  try { return { credentialId, prf: await unlockPasskey(credentialId) }; } catch (e) { throw touchFailed(e); }
}
