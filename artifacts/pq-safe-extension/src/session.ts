// The vault in chrome.storage.local, and the unlocked session in chrome.storage.session (memory only,
// closed to content scripts). The session ends after 15 minutes without use, or on Lock.
import { createVault, fromBase64, openVault, openWithKey, parseSealed, seal, toBase64, type SealedStore, type Secrets } from './vault.ts';

export const LOCK_AFTER_MS = 15 * 60 * 1000;
export const LOCK_ALARM = 'pqa-lock';

export async function sealedVault(): Promise<SealedStore | null> {
  const { vault } = await chrome.storage.local.get('vault');
  return typeof vault === 'string' ? parseSealed(vault) : null;
}

async function start(key: Uint8Array) {
  await chrome.storage.session.set({ key: toBase64(key), until: Date.now() + LOCK_AFTER_MS });
  await chrome.alarms.create(LOCK_ALARM, { periodInMinutes: 1 });
}

export async function lock() {
  await chrome.storage.session.clear();
}

async function sessionKey(): Promise<Uint8Array<ArrayBuffer> | null> {
  const { key, until } = await chrome.storage.session.get(['key', 'until']);
  if (typeof key !== 'string' || typeof until !== 'number' || Date.now() >= until) {
    await lock();
    return null;
  }
  return fromBase64(key);
}

/** The decrypted secrets, or null while locked. */
export async function secrets(): Promise<Secrets | null> {
  const [key, sealed] = [await sessionKey(), await sealedVault()];
  return key && sealed ? openWithKey(sealed, key) : null;
}

/** Restarts the 15 minutes; called on what the user does, not on background polling. */
export async function touch() {
  if (await sessionKey()) await chrome.storage.session.set({ until: Date.now() + LOCK_AFTER_MS });
}

export async function create(passphrase: string, initial: Secrets) {
  if (await sealedVault()) throw new Error('EXISTS');
  const { sealed, key } = await createVault(passphrase, initial);
  await chrome.storage.local.set({ vault: JSON.stringify(sealed) });
  await start(key);
}

export async function unlock(passphrase: string) {
  const sealed = await sealedVault();
  if (!sealed) throw new Error('NO_VAULT');
  await start((await openVault(sealed, passphrase)).key);
}

export async function importBackup(json: string, passphrase: string) {
  if (await sealedVault()) throw new Error('EXISTS');
  const sealed = parseSealed(json);
  const { key } = await openVault(sealed, passphrase);
  await chrome.storage.local.set({ vault: JSON.stringify(sealed) });
  await start(key);
}

export async function setSecret(name: string, value: string | null) {
  const [key, sealed] = [await sessionKey(), await sealedVault()];
  if (!key || !sealed) throw new Error('LOCKED');
  const next = await openWithKey(sealed, key);
  if (value === null) delete next[name];
  else next[name] = value;
  await chrome.storage.local.set({ vault: JSON.stringify(await seal(next, key, sealed.salt)) });
}
