// The PQ Safe Wallet: a PQAgentAccount with any recipient, a 24 hour cap and an optional guardian.
// Digests are built here, never taken from an RPC server. No browser APIs, so it also runs under Node.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { AbiCoder, Contract, ContractFactory, Interface, ZeroAddress, ZeroHash, decodeBytes32String, getBytes, id, keccak256, type Provider, type Signer } from 'ethers';
import { ABI, BYTECODE, RUNTIME } from './contract.ts';
import { RUNTIME_V2 } from './contract-v2.ts';
import { RUNTIME_V3 } from './contract-v3.ts';
import { RUNTIME_V4 } from './contract-v4.ts';
import { RUNTIME_V5 } from './contract-v5.ts';
import { RUNTIME_V6_INITIAL } from './contract-v6-initial.ts';
import { RUNTIME_V6 } from './contract-v6.ts';

export const DAY = 24 * 60 * 60;

export interface SafeRecord {
  v: 1;
  seed: string;
  limit: string;
  periodLimit: string;
  /** Seconds a guardian rotation, or a raised limit, has to wait. */
  delay: number;
  guardianKeyHash: string;
  funding: string;
  deployTx?: string;
  address?: string;
}

export function parseSafe(json: string): SafeRecord {
  const r = JSON.parse(json) as SafeRecord;
  if (r?.v !== 1 || !/^[0-9a-f]{64}$/.test(r.seed) || typeof r.delay !== 'number') throw new Error('Not a wallet record');
  return r;
}

export const safeKeys = (seed: string) => ml_dsa65.keygen(hexToBytes(seed));
export const hashOfKey = (publicKey: Uint8Array) => keccak256(publicKey);

const coder = AbiCoder.defaultAbiCoder();
const word = (text: string) => id(text); // keccak256 of the UTF-8 string, as in the contract

export const actionDigest = (account: string, nonce: number, target: string, value: bigint, data: string, deadline: number) =>
  getBytes(keccak256(coder.encode(
    ['bytes32', 'uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32', 'uint256'],
    [word('PQA_AGENT_ACTION_V1'), 97, account, nonce, target, value, keccak256(data), deadline],
  )));

export const guardianRotationDigest = (account: string, guardianNonce: number, newKeyHash: string, deadline: number) =>
  getBytes(keccak256(coder.encode(
    ['bytes32', 'uint256', 'address', 'uint256', 'bytes32', 'uint256'],
    [word('PQA_GUARDIAN_ROTATE_V1'), 97, account, guardianNonce, newKeyHash, deadline],
  )));

export const cancelRotationDigest = (account: string, guardianNonce: number, pendingKeyHash: string, deadline: number) =>
  getBytes(keccak256(coder.encode(
    ['bytes32', 'uint256', 'address', 'uint256', 'bytes32', 'uint256'],
    [word('PQA_CANCEL_ROTATE_V1'), 97, account, guardianNonce, pendingKeyHash, deadline],
  )));

export async function deploySafe(signer: Signer, r: SafeRecord): Promise<string> {
  const factory = new ContractFactory(ABI, BYTECODE, signer);
  const contract = await factory.deploy(
    hashOfKey(safeKeys(r.seed).publicKey), BigInt(r.limit), ZeroAddress, BigInt(r.periodLimit), DAY, r.guardianKeyHash || ZeroHash, r.delay,
    { value: BigInt(r.funding) },
  );
  return contract.deploymentTransaction()!.hash;
}

export async function readSafe(provider: Provider, address: string) {
  const runtime = await provider.getCode(address);
  // Older wallets keep working: token limits need v3 or later, session agents v4 or later.
  // The first v6 is still version 6, but has the older cold-key and breaker rules.
  const initialV6 = runtime === RUNTIME_V6_INITIAL;
  const version = runtime === RUNTIME ? 7 : runtime === RUNTIME_V6 || initialV6 ? 6 : runtime === RUNTIME_V5 ? 5 : runtime === RUNTIME_V4 ? 4 : runtime === RUNTIME_V3 ? 3 : runtime === RUNTIME_V2 ? 2 : 0;
  if (!version) return { genuine: false as const };
  const c = new Contract(address, ABI, provider);
  const read = <T,>(name: string) => c.getFunction(name)() as Promise<T>;
  const [balance, block, keyHash, nonce, limit, periodLimit, periodSpent, guardian, guardianNonce, pendingKey, pendingKeyReadyAt, limitsReadyAt, pendingLimit, pendingPeriodLimit, delay] = await Promise.all([
    provider.getBalance(address), provider.getBlock('latest'), read<string>('publicKeyHash'), read<bigint>('nonce'), read<bigint>('limit'),
    read<bigint>('periodLimit'), read<bigint>('periodSpent'), read<string>('guardianKeyHash'), read<bigint>('guardianNonce'),
    read<string>('pendingKeyHash'), read<bigint>('pendingKeyReadyAt'), read<bigint>('pendingLimitsReadyAt'), read<bigint>('pendingLimit'), read<bigint>('pendingPeriodLimit'), read<bigint>('rotationDelay'),
  ]);
  return {
    genuine: true as const, version, initialV6, balance, now: block!.timestamp, keyHash, nonce: Number(nonce), limit, periodLimit, periodSpent,
    guardian: guardian === ZeroHash ? null : guardian, guardianNonce: Number(guardianNonce), delay: Number(delay),
    pendingKey: pendingKey === ZeroHash ? null : pendingKey, pendingKeyReadyAt: Number(pendingKeyReadyAt),
    limitsReadyAt: Number(limitsReadyAt), pendingLimit, pendingPeriodLimit,
  };
}
export type SafeState = Extract<Awaited<ReturnType<typeof readSafe>>, { genuine: true }>;

export interface SignedAction { target: string; value: bigint; data: string; deadline: number; signature: Uint8Array; publicKey: Uint8Array; valid: boolean }

/** Signs an action with the post-quantum key and checks the signature before anything is sent. */
export function signSafeAction(r: SafeRecord, state: { nonce: number; now: number }, target: string, value: bigint, data = '0x'): SignedAction {
  const { publicKey, secretKey } = safeKeys(r.seed);
  const deadline = state.now + 900;
  const digest = actionDigest(r.address!, state.nonce, target, value, data, deadline);
  const signature = ml_dsa65.sign(digest, secretKey);
  return { target, value, data, deadline, signature, publicKey, valid: ml_dsa65.verify(signature, digest, publicKey) };
}

export const tokenDigest = (account: string, nonce: number, token: string, to: string, amount: bigint, deadline: number) =>
  getBytes(keccak256(coder.encode(
    ['bytes32', 'uint256', 'address', 'uint256', 'address', 'address', 'uint256', 'uint256'],
    [word('PQA_TOKEN_TRANSFER_V1'), 97, account, nonce, token, to, amount, deadline],
  )));

export interface SignedTransfer { token: string; to: string; amount: bigint; deadline: number; signature: Uint8Array; publicKey: Uint8Array; valid: boolean }

export function signTokenTransfer(r: SafeRecord, state: { nonce: number; now: number }, token: string, to: string, amount: bigint): SignedTransfer {
  const { publicKey, secretKey } = safeKeys(r.seed);
  const deadline = state.now + 900;
  const digest = tokenDigest(r.address!, state.nonce, token, to, amount, deadline);
  const signature = ml_dsa65.sign(digest, secretKey);
  return { token, to, amount, deadline, signature, publicKey, valid: ml_dsa65.verify(signature, digest, publicKey) };
}

export function signCancel(account: string, state: { guardianNonce: number; pendingKey: string | null; now: number }, ownerSeed: string) {
  const { publicKey, secretKey } = safeKeys(ownerSeed);
  const deadline = state.now + 900;
  const signature = ml_dsa65.sign(cancelRotationDigest(account, state.guardianNonce, state.pendingKey!, deadline), secretKey);
  return { publicKey, signature, deadline };
}

/** Relays a signed action; the signer only pays the gas. */
export async function relayAction(signer: Signer, account: string, a: SignedAction): Promise<string> {
  const c = new Contract(account, ABI, signer);
  return (await c.getFunction('execute')(a.publicKey, a.signature, a.target, a.value, a.data, a.deadline)).hash as string;
}

export async function relayTransfer(signer: Signer, account: string, a: SignedTransfer): Promise<string> {
  const c = new Contract(account, ABI, signer);
  return (await c.getFunction('executeTokenTransfer')(a.publicKey, a.signature, a.token, a.to, a.amount, a.deadline)).hash as string;
}

export async function relayCancel(signer: Signer, account: string, a: ReturnType<typeof signCancel>): Promise<string> {
  return (await new Contract(account, ABI, signer).getFunction('cancelRotate')(a.publicKey, a.signature, a.deadline)).hash as string;
}

const TOKEN_ABI = ['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function balanceOf(address) view returns (uint256)'];

/** A token's balance in the wallet and, on a v3 wallet, its limits. Throws if the address is not a token. */
export async function readToken(provider: Provider, account: string, token: string, version: number) {
  const t = new Contract(token, TOKEN_ABI, provider);
  const [symbol, decimals, balance] = await Promise.all([
    t.getFunction('symbol')().then(String).catch(() => '?'), t.getFunction('decimals')().then(Number), t.getFunction('balanceOf')(account) as Promise<bigint>,
  ]);
  // The symbol is whatever the token says about itself.
  const info = { token, symbol: symbol.slice(0, 12), decimals, balance };
  if (version < 3) return { ...info, limit: 0n, periodLimit: 0n, periodSpent: 0n, pendingLimit: 0n, pendingPeriodLimit: 0n, readyAt: 0 };
  const c = new Contract(account, ABI, provider);
  const [limit, periodLimit, periodSpent, pending] = await Promise.all([
    c.getFunction('tokenLimit')(token) as Promise<bigint>, c.getFunction('tokenPeriodLimit')(token) as Promise<bigint>,
    c.getFunction('tokenPeriodSpent')(token) as Promise<bigint>, c.getFunction('pendingTokenLimits')(token) as Promise<[bigint, bigint, bigint]>,
  ]);
  return { ...info, limit, periodLimit, periodSpent, pendingLimit: pending[0], pendingPeriodLimit: pending[1], readyAt: Number(pending[2]) };
}
export type TokenState = Awaited<ReturnType<typeof readToken>>;

export const encodeSelfCall = (name: 'setSlhDsaKey' | 'setMaxStrikes' | 'setLimits' | 'setTokenLimits' | 'removeGuardian' | 'addSessionAgent' | 'addSessionAgentList' | 'revokeSessionAgent', args: unknown[] = []) => new Interface(ABI).encodeFunctionData(name, args);

export async function relaySimple(signer: Signer, account: string, name: 'executeRotate' | 'executeUnfreeze' | 'applyLimits' | 'applyTokenLimits', args: string[] = []): Promise<string> {
  return (await new Contract(account, ABI, signer).getFunction(name)(...args)).hash as string;
}

export async function requestRotation(signer: Signer, account: string, state: SafeState, guardianSeed: string, newKeyHash: string): Promise<string> {
  const { publicKey, secretKey } = safeKeys(guardianSeed);
  const deadline = state.now + 900;
  const signature = ml_dsa65.sign(guardianRotationDigest(account, state.guardianNonce, newKeyHash, deadline), secretKey);
  return (await new Contract(account, ABI, signer).getFunction('requestRotate')(publicKey, signature, newKeyHash, deadline)).hash as string;
}

/** The contract's own name for a rejected call, if the wallet or RPC passed it on. */
export function contractError(e: unknown): string | null {
  const err = e as { data?: string; info?: { error?: { data?: string } } };
  const data = err.data ?? err.info?.error?.data;
  try {
    return data ? new Interface(ABI).parseError(data)?.name ?? null : null;
  } catch {
    return null;
  }
}

// ---- v6: the SLH-DSA cold key and the circuit breaker ----

const v6Digest = (domain: string, account: string, types: string[], values: unknown[]) =>
  getBytes(keccak256(coder.encode(['bytes32', 'uint256', 'address', ...types], [word(domain), 97, account, ...values])));

export const unfreezeDigest = (account: string, recoveryNonce: number, scheme: 0x71 | 0x72, deadline: number) =>
  v6Digest('PQA_UNFREEZE_V1', account, ['uint256', 'uint8', 'uint256'], [recoveryNonce, scheme, deadline]);
export const requestUnfreezeDigest = (account: string, recoveryNonce: number, requestNonce: number, deadline: number) =>
  v6Digest('PQA_REQUEST_UNFREEZE_V1', account, ['uint256', 'uint256', 'uint256'], [recoveryNonce, requestNonce, deadline]);
export const cancelUnfreezeDigest = (account: string, recoveryNonce: number, deadline: number) =>
  v6Digest('PQA_CANCEL_UNFREEZE_V1', account, ['uint256', 'uint256'], [recoveryNonce, deadline]);
export const slhRotateKeyDigest = (account: string, recoveryNonce: number, newKey: string, deadline: number) =>
  v6Digest('PQA_SLH_ROTATE_KEY_V1', account, ['uint256', 'bytes32', 'uint256'], [recoveryNonce, newKey, deadline]);
export const slhMaxStrikesDigest = (account: string, recoveryNonce: number, maxStrikes: number, deadline: number) =>
  v6Digest('PQA_SLH_MAX_STRIKES_V1', account, ['uint256', 'uint256', 'uint256'], [recoveryNonce, maxStrikes, deadline]);

/**
 * Signed before a first cold key is set, to show its holder really has the private half: a mistyped key could never
 * be replaced. No contract function accepts this digest.
 */
export const coldProofDigest = (account: string, key: string, deadline: number) =>
  v6Digest('PQA_SLH_KEY_PROOF_V1', account, ['bytes32', 'uint256'], [key, deadline]);

/** Null for wallets older than v6, which have neither feature. */
export async function readBreaker(provider: Provider, account: string, version: number, initialV6 = false) {
  if (version < 6) return null;
  const c = new Contract(account, ABI, provider);
  const read = <T,>(name: string) => c.getFunction(name)() as Promise<T>;
  const [slhKey, maxStrikes, strikes, frozen, reason, at, recoveryNonce, requestNonce, unfreezeReadyAt, delay, block] = await Promise.all([
    read<string>('slhDsaPublicKey'), read<bigint>('maxStrikes'), read<bigint>('strikeCount'), read<boolean>('vaultFrozen'),
    read<string>('lastViolationReason'), read<bigint>('lastViolationAt'), read<bigint>('recoveryNonce'),
    // The first v6 has no unfreeze requests.
    initialV6 ? 0n : read<bigint>('unfreezeRequestNonce'), initialV6 ? 0n : read<bigint>('pendingUnfreeze'), read<bigint>('rotationDelay'), provider.getBlock('latest'),
  ]);
  return {
    slhKey: slhKey === ZeroHash ? null : slhKey, maxStrikes: Number(maxStrikes), strikes: Number(strikes), frozen,
    reason: reason === ZeroHash ? null : decodeBytes32String(reason), at: Number(at), recoveryNonce: Number(recoveryNonce), now: block!.timestamp,
    requestNonce: Number(requestNonce), unfreezeReadyAt: Number(unfreezeReadyAt), wait: Number(delay) || DAY,
  };
}
export type BreakerState = NonNullable<Awaited<ReturnType<typeof readBreaker>>>;

export interface SignedBreaker { publicKey: Uint8Array; signature: Uint8Array; deadline: number }

const signBreaker = (ownerSeed: string, digest: Uint8Array, deadline: number): SignedBreaker => {
  const { publicKey, secretKey } = safeKeys(ownerSeed);
  return { publicKey, signature: ml_dsa65.sign(digest, secretKey), deadline };
};

/** Signs with the owner's ML-DSA-65 key, in the browser. Works only while no cold key is set. */
export const signUnfreeze = (account: string, state: { recoveryNonce: number; now: number }, ownerSeed: string) =>
  signBreaker(ownerSeed, unfreezeDigest(account, state.recoveryNonce, 0x71, state.now + 900), state.now + 900);

/** With a cold key set, the owner can only ask; the request runs after the waiting period. */
export const signRequestUnfreeze = (account: string, state: { recoveryNonce: number; requestNonce: number; now: number }, ownerSeed: string) =>
  signBreaker(ownerSeed, requestUnfreezeDigest(account, state.recoveryNonce, state.requestNonce, state.now + 900), state.now + 900);

export async function relayUnfreeze(signer: Signer, account: string, a: SignedBreaker, scheme: 0x71 | 0x72 = 0x71): Promise<string> {
  return (await new Contract(account, ABI, signer).getFunction('unfreezeVault')(scheme, a.publicKey, a.signature, a.deadline)).hash as string;
}

export async function relayRequestUnfreeze(signer: Signer, account: string, a: SignedBreaker): Promise<string> {
  return (await new Contract(account, ABI, signer).getFunction('requestUnfreeze')(a.publicKey, a.signature, a.deadline)).hash as string;
}

/** Sends a change the cold key signed offline. `value` is the new key or limit, where the call has one. */
export async function relayColdAction(signer: Signer, account: string, name: 'rotateSlhDsaKey' | 'setMaxStrikesWithSlh' | 'cancelUnfreeze', a: SignedBreaker, value?: string | number): Promise<string> {
  return (await new Contract(account, ABI, signer).getFunction(name)(a.publicKey, a.signature, ...(value === undefined ? [] : [value]), a.deadline)).hash as string;
}
