// ML-DSA-65 (FIPS 204, pure, empty context): off-chain verification and the BEP-736 precompile's byte layout.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

export const MLDSA65_PUBLIC_KEY_BYTES = 1952;
export const MLDSA65_SIGNATURE_BYTES = 3309;
export const MESSAGE_BYTES = 32;

export const MLDSA65_PRECOMPILE = '0x0000000000000000000000000000000000000071';
export const SLHDSA_128S_PRECOMPILE = '0x0000000000000000000000000000000000000072';
export const MLDSA65_VERIFY_GAS = 9_000;
export const SLHDSA_128S_VERIFY_GAS = 30_000;

export type Hex = `0x${string}`;
export type Bytes = Uint8Array | Hex;

/** Null unless `value` is bytes, or well-formed 0x hex, of exactly this length. */
function exact(value: Bytes, length: number): Uint8Array | null {
  if (value instanceof Uint8Array) return value.length === length ? value : null;
  if (typeof value !== 'string' || value.length !== 2 + length * 2 || !/^0x[0-9a-f]*$/i.test(value)) return null;
  return Uint8Array.from({ length }, (_, i) => parseInt(value.slice(2 + i * 2, 4 + i * 2), 16));
}

const toHex = (bytes: Uint8Array): Hex => `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;

/** True only for a valid signature over exactly this 32-byte message. Never throws. */
export function verifyMlDsa65(publicKey: Bytes, message32: Bytes, signature: Bytes): boolean {
  const key = exact(publicKey, MLDSA65_PUBLIC_KEY_BYTES);
  const message = exact(message32, MESSAGE_BYTES);
  const sig = exact(signature, MLDSA65_SIGNATURE_BYTES);
  if (!key || !message || !sig) return false;
  try {
    return ml_dsa65.verify(sig, message, key);
  } catch {
    return false;
  }
}

/** Calldata for 0x71: publicKey || message || signature, 5,293 bytes, no selector or padding. */
export function encodeMlDsa65PrecompileInput(publicKey: Bytes, message32: Bytes, signature: Bytes): Hex {
  const key = exact(publicKey, MLDSA65_PUBLIC_KEY_BYTES);
  const message = exact(message32, MESSAGE_BYTES);
  const sig = exact(signature, MLDSA65_SIGNATURE_BYTES);
  if (!key) throw new RangeError(`publicKey must be ${MLDSA65_PUBLIC_KEY_BYTES} bytes`);
  if (!message) throw new RangeError(`message32 must be ${MESSAGE_BYTES} bytes`);
  if (!sig) throw new RangeError(`signature must be ${MLDSA65_SIGNATURE_BYTES} bytes`);
  const input = new Uint8Array(key.length + message.length + sig.length);
  input.set(key);
  input.set(message, key.length);
  input.set(sig, key.length + message.length);
  return toHex(input);
}

/** The precompile says yes only with exactly 32 bytes holding 1. An empty answer means no precompile. */
export const isPrecompileSuccess = (result: unknown): boolean => typeof result === 'string' && /^0x0{63}1$/.test(result);
