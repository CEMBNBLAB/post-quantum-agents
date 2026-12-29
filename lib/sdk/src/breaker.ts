// PQ Safe Wallet v6: the SLH-DSA-SHA2-128s cold key (BEP-736 precompile 0x72) and the circuit breaker.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { MESSAGE_BYTES, type Bytes, type Hex } from './verify.ts';
import type { RpcClient } from './chains.ts';

export const SLHDSA_128S_PUBLIC_KEY_BYTES = 32;
export const SLHDSA_128S_SIGNATURE_BYTES = 7856;

const fromHex = (hex: string) => Uint8Array.from({ length: (hex.length - 2) / 2 }, (_, i) => parseInt(hex.slice(2 + i * 2, 4 + i * 2), 16));
const toHex = (bytes: Uint8Array): Hex => `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
const exact = (value: Bytes, length: number): Uint8Array | null => {
  if (value instanceof Uint8Array) return value.length === length ? value : null;
  return typeof value === 'string' && value.length === 2 + length * 2 && /^0x[0-9a-f]*$/i.test(value) ? fromHex(value) : null;
};

/** True only for a valid signature (FIPS 205 pure, empty context) over exactly this 32-byte message. Never throws. */
export function verifySlhDsaSha2_128s(publicKey: Bytes, message32: Bytes, signature: Bytes): boolean {
  const key = exact(publicKey, SLHDSA_128S_PUBLIC_KEY_BYTES);
  const message = exact(message32, MESSAGE_BYTES);
  const sig = exact(signature, SLHDSA_128S_SIGNATURE_BYTES);
  if (!key || !message || !sig) return false;
  try {
    return slh_dsa_sha2_128s.verify(sig, message, key);
  } catch {
    return false;
  }
}

/** Calldata for 0x72: publicKey || message || signature, 7,920 bytes, no selector or padding. */
export function encodeSlhDsa128sPrecompileInput(publicKey: Bytes, message32: Bytes, signature: Bytes): Hex {
  const key = exact(publicKey, SLHDSA_128S_PUBLIC_KEY_BYTES);
  const message = exact(message32, MESSAGE_BYTES);
  const sig = exact(signature, SLHDSA_128S_SIGNATURE_BYTES);
  if (!key) throw new RangeError(`publicKey must be ${SLHDSA_128S_PUBLIC_KEY_BYTES} bytes`);
  if (!message) throw new RangeError(`message32 must be ${MESSAGE_BYTES} bytes`);
  if (!sig) throw new RangeError(`signature must be ${SLHDSA_128S_SIGNATURE_BYTES} bytes`);
  return toHex(Uint8Array.of(...key, ...message, ...sig));
}

// ---- Digests. All fields are fixed size, so ABI encoding is one 32-byte word each. ----

const word = (value: bigint | number | string): Uint8Array => {
  if (typeof value === 'string') {
    if (!/^0x([0-9a-f]{40}|[0-9a-f]{64})$/i.test(value)) throw new RangeError('expected an address or bytes32');
    return fromHex(`0x${value.slice(2).padStart(64, '0')}`);
  }
  const n = BigInt(value);
  if (n < 0n || n >= 1n << 256n) throw new RangeError('expected a uint256');
  return fromHex(`0x${n.toString(16).padStart(64, '0')}`);
};
const domain = (name: string): Hex => toHex(keccak_256(new TextEncoder().encode(name)));
const digest = (name: string, ...values: (bigint | number | string)[]): Hex =>
  toHex(keccak_256(Uint8Array.from([domain(name), ...values].flatMap((v) => [...word(v)]))));

export interface AccountContext { account: string; chainId: number }

/** What `unfreezeVault` checks. `scheme` is 0x72 (SLH-DSA cold key), or 0x71 (owner ML-DSA-65), which works only while no cold key is set. */
export function unfreezeDigest(p: AccountContext & { recoveryNonce: bigint | number; scheme: 0x71 | 0x72; deadline: bigint | number }): Hex {
  return digest('PQA_UNFREEZE_V1', p.chainId, p.account, p.recoveryNonce, p.scheme, p.deadline);
}

/** What `recoverOwnerKeyWithSlh` checks. */
export function slhRecoverOwnerDigest(p: AccountContext & { recoveryNonce: bigint | number; newOwnerKeyHash: string; deadline: bigint | number }): Hex {
  return digest('PQA_SLH_RECOVER_OWNER_V1', p.chainId, p.account, p.recoveryNonce, p.newOwnerKeyHash, p.deadline);
}

/** What the owner signs for `requestUnfreeze`, used when a cold key is set. */
export function requestUnfreezeDigest(p: AccountContext & { recoveryNonce: bigint | number; requestNonce: bigint | number; deadline: bigint | number }): Hex {
  return digest('PQA_REQUEST_UNFREEZE_V1', p.chainId, p.account, p.recoveryNonce, p.requestNonce, p.deadline);
}

/** What the cold key signs for `cancelUnfreeze`. */
export function cancelUnfreezeDigest(p: AccountContext & { recoveryNonce: bigint | number; deadline: bigint | number }): Hex {
  return digest('PQA_CANCEL_UNFREEZE_V1', p.chainId, p.account, p.recoveryNonce, p.deadline);
}

/** What the current cold key signs for `rotateSlhDsaKey`. A zero `newKey` removes it. */
export function slhRotateKeyDigest(p: AccountContext & { recoveryNonce: bigint | number; newKey: string; deadline: bigint | number }): Hex {
  return digest('PQA_SLH_ROTATE_KEY_V1', p.chainId, p.account, p.recoveryNonce, p.newKey, p.deadline);
}

/** What the cold key signs for `setMaxStrikesWithSlh`. */
export function slhMaxStrikesDigest(p: AccountContext & { recoveryNonce: bigint | number; maxStrikes: bigint | number; deadline: bigint | number }): Hex {
  return digest('PQA_SLH_MAX_STRIKES_V1', p.chainId, p.account, p.recoveryNonce, p.maxStrikes, p.deadline);
}

/** What a session agent signs; the same for `executeAsAgent` and `executeAsAgentChecked`. */
export function sessionAgentDigest(p: AccountContext & { agentKeyHash: string; agentNonce: bigint | number; target: string; value: bigint; deadline: bigint | number }): Hex {
  return digest('PQA_SESSION_ACTION_V1', p.chainId, p.account, p.agentKeyHash, p.agentNonce, p.target, p.value, p.deadline);
}

// ---- Violations and status ----

const bytes32 = (text: string): Hex => toHex(Uint8Array.from({ length: 32 }, (_, i) => text.charCodeAt(i) || 0));

// Revoked and expired agents are refused outright and never recorded.
export const VIOLATION_NAMES = ['TARGET_NOT_ALLOWED', 'OVER_LIMIT', 'OVER_PERIOD_LIMIT', 'TOO_MANY_PAYMENTS', 'TOKEN_NOT_ALLOWED', 'CALL_NOT_ALLOWED', 'APPROVAL_NOT_ALLOWED'] as const;
export type Violation = (typeof VIOLATION_NAMES)[number];
export const VIOLATION_CODES = Object.fromEntries(VIOLATION_NAMES.map((n) => [n, bytes32(n)])) as Record<Violation, Hex>;
/** Null for zero (no violation) and for anything this version does not know. */
export const decodeViolationCode = (code: string): Violation | null => VIOLATION_NAMES.find((n) => VIOLATION_CODES[n] === code.toLowerCase()) ?? null;

/** keccak256 of the first v6 runtime, which has no unfreeze requests and no cold-key lock. */
export const INITIAL_V6_CODE_HASH: Hex = '0xecb36d0282a593a2c731ee516346083ab715a5d80364898cd951ce8ddc679f38';

export interface BreakerStatus {
  version: number;
  /** True for the first v6 build, where the owner key alone controls the cold key, the breaker and unfreezing. */
  initial: boolean;
  /** Null when no cold key is set. */
  slhDsaPublicKey: Hex | null;
  maxStrikes: bigint;
  strikeCount: bigint;
  frozen: boolean;
  lastViolation: Violation | null;
  /** Seconds since 1970; 0 if there was none. */
  lastViolationAt: bigint;
  recoveryNonce: bigint;
  unfreezeRequestNonce: bigint;
  /** When the owner's pending unfreeze request can be executed; 0 if none. */
  unfreezeReadyAt: bigint;
}

/**
 * Reads a wallet's breaker status. Null for a wallet older than v6. It does not check that the address holds
 * published wallet code: compare the runtime before trusting what an address says.
 */
export async function readBreakerStatus(client: RpcClient, account: string): Promise<BreakerStatus | null> {
  const read = async (name: string) => {
    const data = toHex(keccak_256(new TextEncoder().encode(`${name}()`)).slice(0, 4));
    const out = await client.request({ method: 'eth_call', params: [{ to: account, data }, 'latest'] });
    if (typeof out !== 'string' || !/^0x[0-9a-f]{64}$/i.test(out)) throw new Error(`${name} did not answer`);
    return out.toLowerCase() as Hex;
  };
  const version = Number(BigInt(await read('VERSION')));
  if (version < 6) return null;
  const runtime = await client.request({ method: 'eth_getCode', params: [account, 'latest'] });
  const initial = typeof runtime === 'string' && /^0x([0-9a-f]{2})+$/i.test(runtime) && toHex(keccak_256(fromHex(runtime))) === INITIAL_V6_CODE_HASH;
  const [key, max, count, frozen, reason, at, nonce, requestNonce = '0x0', readyAt = '0x0'] = await Promise.all(
    ['slhDsaPublicKey', 'maxStrikes', 'strikeCount', 'vaultFrozen', 'lastViolationReason', 'lastViolationAt', 'recoveryNonce', ...(initial ? [] : ['unfreezeRequestNonce', 'pendingUnfreeze'])].map(read),
  ) as [Hex, Hex, Hex, Hex, Hex, Hex, Hex, Hex?, Hex?];
  return {
    version, initial, slhDsaPublicKey: BigInt(key) === 0n ? null : key, maxStrikes: BigInt(max), strikeCount: BigInt(count), frozen: BigInt(frozen) !== 0n,
    lastViolation: decodeViolationCode(reason), lastViolationAt: BigInt(at), recoveryNonce: BigInt(nonce),
    unfreezeRequestNonce: BigInt(requestNonce), unfreezeReadyAt: BigInt(readyAt),
  };
}
