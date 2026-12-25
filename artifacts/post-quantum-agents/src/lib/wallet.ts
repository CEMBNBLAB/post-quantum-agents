// The QuantumHub wallet: a 32-byte ML-DSA-65 seed, stored only in this browser, encrypted with a passphrase.
import { addressOf, fromBase64, keysFromSeed, toBase64 } from '@workspace/hub-protocol';

const STORAGE_KEY = 'quantumhub-wallet';
const ITERATIONS = 600_000;
export const MIN_PASSPHRASE = 10;

export interface EncryptedWallet { v: 1; address: string; salt: string; iv: string; data: string }
export interface UnlockedWallet { address: string; publicKey: Uint8Array; secretKey: Uint8Array }

async function aesKey(passphrase: string, salt: Uint8Array<ArrayBuffer>) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS },
    material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

function open(seed: Uint8Array): UnlockedWallet {
  const { publicKey, secretKey } = keysFromSeed(seed);
  return { address: addressOf(publicKey), publicKey, secretKey };
}

function parse(json: string): EncryptedWallet {
  const w = JSON.parse(json) as EncryptedWallet;
  if (w.v !== 1 || ![w.address, w.salt, w.iv, w.data].every((x) => typeof x === 'string')) throw new Error('Not a wallet file');
  return w;
}

export function storedWallet(): EncryptedWallet | null {
  try {
    const json = localStorage.getItem(STORAGE_KEY);
    return json ? parse(json) : null;
  } catch {
    return null;
  }
}

/** Creates and saves a new wallet, replacing any stored one. Ask the user to download a backup first. */
export async function createWallet(passphrase: string): Promise<UnlockedWallet> {
  if (passphrase.length < MIN_PASSPHRASE) throw new Error('Passphrase too short');
  const seed = crypto.getRandomValues(new Uint8Array(32));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(passphrase, salt), seed);
  const wallet = open(seed);
  const stored: EncryptedWallet = { v: 1, address: wallet.address, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(data)) };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  return wallet;
}

/** Throws if the passphrase is wrong. */
export async function unlockWallet(passphrase: string, stored = storedWallet()): Promise<UnlockedWallet> {
  if (!stored) throw new Error('No wallet');
  const data = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(stored.iv) },
    await aesKey(passphrase, fromBase64(stored.salt)), fromBase64(stored.data),
  );
  return open(new Uint8Array(data));
}

/** Validates a backup file by unlocking it, then saves it in this browser. */
export async function importWallet(json: string, passphrase: string): Promise<UnlockedWallet> {
  const stored = parse(json);
  const wallet = await unlockWallet(passphrase, stored);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  return wallet;
}

export function downloadBackup(): void {
  const stored = storedWallet();
  if (!stored) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(stored)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `quantumhub-wallet-${stored.address.slice(0, 8)}.json`;
  link.click();
  URL.revokeObjectURL(url);
}
