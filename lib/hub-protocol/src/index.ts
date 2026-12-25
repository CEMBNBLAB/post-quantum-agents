// What a QuantumHub wallet signs. Shared by the browser and the server so both use identical bytes.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const LOGIN_CONTEXT = utf8ToBytes('QUANTUMHUB_LOGIN_V1');
const RELEASE_CONTEXT = utf8ToBytes('QUANTUMHUB_RELEASE_V1');

export interface ReleaseClaim {
  address: string;
  slug: string;
  version: string;
  fileName: string;
  size: number;
  sha256: string;
}

export const fileHash = (bytes: Uint8Array) => bytesToHex(sha256(bytes));
/** A wallet address is the SHA-256 of its ML-DSA-65 public key. */
export const addressOf = (publicKey: Uint8Array) => bytesToHex(sha256(publicKey));
export const keysFromSeed = (seed: Uint8Array) => ml_dsa65.keygen(seed);

const loginMessage = (host: string, nonce: string) => utf8ToBytes(JSON.stringify(['login', host, nonce]));
const releaseMessage = (c: ReleaseClaim) => utf8ToBytes(JSON.stringify(['release', c.address, c.slug, c.version, c.fileName, c.size, c.sha256]));

export const signLogin = (secretKey: Uint8Array, host: string, nonce: string) =>
  ml_dsa65.sign(loginMessage(host, nonce), secretKey, { context: LOGIN_CONTEXT });
export const signRelease = (secretKey: Uint8Array, claim: ReleaseClaim) =>
  ml_dsa65.sign(releaseMessage(claim), secretKey, { context: RELEASE_CONTEXT });

function verify(signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array, context: Uint8Array) {
  try {
    return ml_dsa65.verify(signature, message, publicKey, { context });
  } catch {
    return false;
  }
}
export const verifyLogin = (publicKey: Uint8Array, signature: Uint8Array, host: string, nonce: string) =>
  verify(signature, loginMessage(host, nonce), publicKey, LOGIN_CONTEXT);
export const verifyRelease = (publicKey: Uint8Array, signature: Uint8Array, claim: ReleaseClaim) =>
  verify(signature, releaseMessage(claim), publicKey, RELEASE_CONTEXT);

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}
export const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
