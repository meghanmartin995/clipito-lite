import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { makeTestCertificate } from '../test-support/test-certificate.js';

/* The passkey is faked: a PRF output per credential, as a platform authenticator would give. */
const authenticator = vi.hoisted(() => ({ available: true, creates: 0, unlocks: 0, cancelCreate: false, failCreate: false, cancelUnlock: false, prf: new Uint8Array(32).fill(4) }));
vi.mock('./passkey.js', () => ({
  touchIdAvailable: async () => authenticator.available,
  createPasskey: async () => {
    authenticator.creates += 1;
    if (authenticator.cancelCreate) throw (await import('./errors.js')).touchCancelled();
    if (authenticator.failCreate) throw (await import('./errors.js')).touchFailed();
    return { credentialId: new Uint8Array([1, 2, 3]), prf: authenticator.prf.slice() };
  },
  unlockPasskey: async () => {
    authenticator.unlocks += 1;
    if (authenticator.cancelUnlock) throw (await import('./errors.js')).touchCancelled();
    return authenticator.prf.slice();
  },
}));
vi.mock('../sentry.js', () => ({ captureError: vi.fn() }));

const made = makeTestCertificate({ cn: 'Ada Prueba' });
const p12 = () => new File([made.bytes], 'ada.p12');
let cert;
let store;
let host;
let root;
let button;

const settle = () => new Promise(r => setTimeout(r, 0));

async function panel(file) {
  root.innerHTML = '';
  const p = cert.certificatePanel(root, button, file);
  await vi.waitFor(() => expect(root.querySelector('.certkey')).not.toBeNull()); // drawn once the saved certificates are read
  await settle();
  return p;
}

const type = value => { const input = root.querySelector('#p12pw'); input.value = value; input.dispatchEvent(new Event('input')); };

beforeEach(async () => {
  vi.resetModules();
  indexedDB = new IDBFactory(); // eslint-disable-line no-global-assign
  Object.assign(authenticator, { available: true, creates: 0, unlocks: 0, cancelCreate: false, failCreate: false, cancelUnlock: false });
  document.body.innerHTML = '<div id="root"></div><button id="go"></button>';
  root = document.querySelector('#root');
  button = document.querySelector('#go');
  host = { isReal: () => false, signProto: vi.fn(), toast: vi.fn(), close: vi.fn(), askFirst: async () => true };
  cert = await import('./index.js');
  store = await import('./certificate-store.js');
  await cert.setupCertificate(host);
});

describe('signing with Touch ID', () => {
  test('the first signature with the password and the checkbox keeps the key encrypted, never in clear', async () => {
    const p = await panel(p12());
    expect(root.querySelector('#p12touch').checked).toBe(true);
    type(made.password);
    expect(await p.submit()).toBe(true);
    expect(host.signProto).toHaveBeenCalledTimes(1);
    expect(authenticator.creates).toBe(1);
    const wrapped = await store.findWrappedKey();
    expect(wrapped.credentialId).toEqual(new Uint8Array([1, 2, 3]));
    expect(wrapped.chain).toHaveLength(1);
    const { keyBytes } = await import('./p12-reader.js');
    const { readCertificate } = await import('./p12-reader.js');
    const plain = keyBytes(readCertificate(made.bytes, made.password).key);
    expect(Buffer.from(wrapped.ciphertext).includes(Buffer.from(plain.slice(0, 64)))).toBe(false);
  });

  test('the next signature asks no password: Touch ID unlocks the key and signs', async () => {
    let p = await panel(p12());
    type(made.password);
    await p.submit();
    p = await panel();
    expect(root.querySelector('#p12pw')).toBeNull();
    expect(button.disabled).toBe(false);
    expect(await p.submit()).toBe(true);
    expect(authenticator.unlocks).toBe(1);
    expect(host.signProto).toHaveBeenCalledTimes(2);
  });

  test('cancelling Touch ID signs nothing and shows no error', async () => {
    let p = await panel(p12());
    type(made.password);
    await p.submit();
    authenticator.cancelUnlock = true;
    p = await panel();
    expect(await p.submit()).toBe(false);
    expect(host.signProto).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.certerr').hidden).toBe(true);
    expect(host.toast).not.toHaveBeenCalled();
  });

  test('a key that does not decrypt falls back to the password field', async () => {
    let p = await panel(p12());
    type(made.password);
    await p.submit();
    authenticator.prf = new Uint8Array(32).fill(5); // another PRF output
    p = await panel();
    expect(await p.submit()).toBe(false);
    expect(root.querySelector('#p12pw')).not.toBeNull();
    authenticator.prf = new Uint8Array(32).fill(4);
  });

  test('cancelling the passkey at the first signature still signs with the password and keeps nothing encrypted', async () => {
    authenticator.cancelCreate = true;
    const p = await panel(p12());
    type(made.password);
    expect(await p.submit()).toBe(true);
    expect(host.signProto).toHaveBeenCalledTimes(1);
    expect(await store.findWrappedKey()).toBeNull();
    expect(await store.findStoredCertificate()).not.toBeNull();
  });

  test('unticked, nothing is remembered', async () => {
    const p = await panel(p12());
    root.querySelector('#p12touch').checked = false;
    type(made.password);
    await p.submit();
    expect(authenticator.creates).toBe(0);
    expect(await store.findWrappedKey()).toBeNull();
  });

  test('Touch ID comes first on the click; after a wrong password the next try uses the same passkey', async () => {
    const p = await panel(p12());
    type('otra');
    expect(await p.submit()).toBe(false);
    expect(authenticator.creates).toBe(1); // Safari shows Touch ID only while the click is fresh, so it is asked before the certificate is read
    expect(await store.findWrappedKey()).toBeNull();
    type(made.password);
    expect(await p.submit()).toBe(true);
    expect(authenticator.creates).toBe(1);
    expect(await store.findWrappedKey()).not.toBeNull();
  });

  test('a browser that refuses the passkey signs with the password and says Touch ID is not available', async () => {
    authenticator.failCreate = true;
    const p = await panel(p12());
    type(made.password);
    expect(await p.submit()).toBe(true);
    expect(await store.findWrappedKey()).toBeNull();
    expect(host.toast).toHaveBeenCalledWith('Touch ID no está disponible en este navegador');
  });

  test('without PRF there is no checkbox and the password is asked as today', async () => {
    authenticator.available = false;
    const p = await panel(p12());
    expect(root.querySelector('#p12touch')).toBeNull();
    type(made.password);
    expect(await p.submit()).toBe(true);
    expect(authenticator.creates).toBe(0);
  });

  test('with two saved, each keeps its own key: Touch ID for the one remembered, the password for the other, and the signature is of the one picked', async () => {
    const second = makeTestCertificate({ cn: 'Bea Prueba', password: 'bea-clave', keySlot: 3 });
    let p = await panel(p12());
    type(made.password);
    expect(await p.submit()).toBe(true); // Ada, remembered with Touch ID
    p = await panel(new File([second.bytes], 'bea.p12'));
    root.querySelector('#p12touch').checked = false;
    type(second.password);
    expect(await p.submit()).toBe(true); // Bea, with the password only
    const list = await store.listCertificates();
    expect(list.map(c => c.holder)).toEqual(['Ada Prueba', 'Bea Prueba']);
    expect(await store.findWrappedKey(list[0].id)).not.toBeNull();
    expect(await store.findWrappedKey(list[1].id)).toBeNull();
    p = await panel();
    const rows = [...root.querySelectorAll('.certrow')];
    expect(rows).toHaveLength(2);
    expect(rows[1].querySelector('input').checked).toBe(true); // Bea, the last used
    expect(root.querySelector('#p12pw')).not.toBeNull();
    rows[0].querySelector('input').checked = true;
    rows[0].querySelector('input').dispatchEvent(new Event('change'));
    expect(root.querySelector('#p12pw')).toBeNull(); // Ada unlocks with Touch ID
    expect(await p.submit()).toBe(true);
    expect(authenticator.unlocks).toBe(1);
    expect((await store.findStoredCertificate()).holder).toBe('Ada Prueba'); // now the last used
  });

  test('Olvidar deletes the encrypted key with the certificate', async () => {
    const p = await panel(p12());
    type(made.password);
    await p.submit();
    expect(await store.findWrappedKey()).not.toBeNull();
    await cert.forgetCertificate();
    expect(await store.findWrappedKey()).toBeNull();
    expect(await store.findStoredCertificate()).toBeNull();
  });
});
