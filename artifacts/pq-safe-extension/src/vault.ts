// The extension's encrypted vault. Same format as the website's keystore (PBKDF2-SHA-256, 600,000
// iterations, AES-256-GCM), so a .pqa-wallet.json backup opens in either. No chrome APIs, so it is testable.
import { ITERATIONS, MIN_PASSPHRASE, parseSealed, type SealedStore, type Secrets } from '../../post-quantum-agents/src/lib/keystore-core.ts';

export { ITERATIONS, MIN_PASSPHRASE, parseSealed, type SealedStore, type Secrets };

export const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function derive(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array<ArrayBuffer>> {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, 256));
}
const aesKey = (raw: Uint8Array<ArrayBuffer>) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function seal(secrets: Secrets, raw: Uint8Array<ArrayBuffer>, salt: string): Promise<SealedStore> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(raw), new TextEncoder().encode(JSON.stringify(secrets)));
  return { v: 1, kind: 'pqa-keystore', salt, iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
}

/** Throws if the key is wrong or the record was altered. */
export async function openWithKey(sealed: SealedStore, raw: Uint8Array<ArrayBuffer>): Promise<Secrets> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(sealed.iv) }, await aesKey(raw), fromBase64(sealed.data));
  const secrets = JSON.parse(new TextDecoder().decode(plain)) as Secrets;
  if (!secrets || typeof secrets !== 'object' || Object.values(secrets).some((v) => typeof v !== 'string')) throw new Error('NOT_A_BACKUP');
  return secrets;
}

export async function createVault(passphrase: string, secrets: Secrets = {}, iterations = ITERATIONS) {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error('SHORT');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await derive(passphrase, salt, iterations);
  return { sealed: await seal(secrets, key, toBase64(salt)), key };
}

export async function openVault(sealed: SealedStore, passphrase: string, iterations = ITERATIONS) {
  const key = await derive(passphrase, fromBase64(sealed.salt), iterations);
  return { secrets: await openWithKey(sealed, key), key };
}
