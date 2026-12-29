// Local keys, contract digests, signed actions and chain readers for PQ Safe Wallet v7 and v6 (PQAgentAccount).
// Secret keys stay in the caller's process: nothing returned in `relayPayload` contains one.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import {
  abiEncode, bytesToHex, encodeAddSessionAgent, encodeAddSessionAgentList, encodeCancelRotate, encodeDeployWalletData, encodeExecute,
  encodeExecuteAsAgent, encodeExecuteAsAgentChecked, encodeExecuteTokenTransfer, encodeRequestUnfreeze, encodeRevokeSessionAgent,
  encodeSetMaxStrikes, encodeUnfreezeVault, hexToBytes, PQ_AGENT_ACCOUNT_V6_RUNTIME_HASH,
  encodeExecuteCallAsAgentChecked, encodeExecuteTokenAsAgentChecked, encodeSetAgentCallPolicy, encodeSetAgentTokenPolicy, encodeSetTokenLimits,
  PQ_AGENT_ACCOUNT_V7_RUNTIME_HASH, type AgentCallPolicyArgs, ZERO_ADDRESS, ZERO_BYTES32,
  type AbiType, type AbiValue, type DeployWalletArgs, type SessionPolicy,
} from './account-artifact.ts';
import { requestUnfreezeDigest, sessionAgentDigest, unfreezeDigest } from './breaker.ts';
import type { RpcClient } from './chains.ts';
import type { Hex } from './verify.ts';

// ---- Keys ----

export interface PqKeyPair {
  /** Keep this and `secretKey` on your own machine. */
  seed: Uint8Array;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

const randomSeed = (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length));
const seedOf = (seed: Uint8Array | Hex | undefined, length: number) => {
  if (seed === undefined) return randomSeed(length);
  const bytes = seed instanceof Uint8Array ? seed : hexToBytes(seed);
  if (bytes.length !== length) throw new RangeError(`seed must be ${length} bytes`);
  return bytes;
};

/** ML-DSA-65: owner and session agent keys. The same 32-byte seed always gives the same key. */
export function generateMlDsa65KeyPair(seed?: Uint8Array | Hex): PqKeyPair {
  const s = seedOf(seed, 32);
  return { seed: s, ...ml_dsa65.keygen(s) };
}

/** SLH-DSA-SHA2-128s: the optional cold key, from a 48-byte seed. */
export function generateSlhDsa128sKeyPair(seed?: Uint8Array | Hex): PqKeyPair {
  const s = seedOf(seed, 48);
  return { seed: s, ...slh_dsa_sha2_128s.keygen(s) };
}

/** keccak256 of the public key: how the account names owner and agent keys. */
export const publicKeyHash = (publicKey: Uint8Array | Hex): Hex => bytesToHex(keccak_256(publicKey instanceof Uint8Array ? publicKey : hexToBytes(publicKey)));

const digest32 = (digest: Uint8Array | Hex) => {
  const bytes = digest instanceof Uint8Array ? digest : hexToBytes(digest);
  if (bytes.length !== 32) throw new RangeError('digest must be 32 bytes');
  return bytes;
};
export const signMlDsa65 = (secretKey: Uint8Array, digest: Uint8Array | Hex): Uint8Array => ml_dsa65.sign(digest32(digest), secretKey);
export const signSlhDsaSha2_128s = (secretKey: Uint8Array, digest: Uint8Array | Hex): Uint8Array => slh_dsa_sha2_128s.sign(digest32(digest), secretKey);

// ---- Digests, as PQAgentAccount computes them. The others are in breaker.ts. ----

const domainDigest = (domain: string, types: AbiType[], values: AbiValue[]): Hex =>
  bytesToHex(keccak_256(abiEncode(['bytes32', ...types], [bytesToHex(keccak_256(new TextEncoder().encode(domain))), ...values])));

interface Account { account: string; chainId: number | bigint }

export function actionDigest(p: Account & { target: string; value: bigint; data?: string; nonce: bigint | number; deadline: bigint | number }): Hex {
  return domainDigest('PQA_AGENT_ACTION_V1', ['uint256', 'address', 'uint256', 'address', 'uint256', 'bytes32', 'uint256'],
    [BigInt(p.chainId), p.account, p.nonce, p.target, p.value, bytesToHex(keccak_256(hexToBytes(p.data ?? '0x'))), p.deadline]);
}
export function tokenDigest(p: Account & { token: string; to: string; amount: bigint; nonce: bigint | number; deadline: bigint | number }): Hex {
  return domainDigest('PQA_TOKEN_TRANSFER_V1', ['uint256', 'address', 'uint256', 'address', 'address', 'uint256', 'uint256'],
    [BigInt(p.chainId), p.account, p.nonce, p.token, p.to, p.amount, p.deadline]);
}
export function cancelRotateDigest(p: Account & { guardianNonce: bigint | number; pendingKeyHash: string; deadline: bigint | number }): Hex {
  return domainDigest('PQA_CANCEL_ROTATE_V1', ['uint256', 'address', 'uint256', 'bytes32', 'uint256'],
    [BigInt(p.chainId), p.account, p.guardianNonce, p.pendingKeyHash, p.deadline]);
}

/** v7: what a session agent signs for a BEP-20 payment. */
export function agentTokenDigest(p: Account & { agentKeyHash: string; token: string; to: string; amount: bigint; agentNonce: bigint | number; deadline: bigint | number }): Hex {
  return domainDigest('PQA_SESSION_TOKEN_V1', ['uint256', 'address', 'bytes32', 'uint256', 'address', 'address', 'uint256', 'uint256'],
    [BigInt(p.chainId), p.account, p.agentKeyHash, p.agentNonce, p.token, p.to, p.amount, p.deadline]);
}
/** v7: what a session agent signs for an allowlisted contract call. */
export function agentCallDigest(p: Account & { agentKeyHash: string; target: string; value: bigint; data: string; approvalAmount: bigint; agentNonce: bigint | number; deadline: bigint | number }): Hex {
  return domainDigest('PQA_SESSION_CALL_V1', ['uint256', 'address', 'bytes32', 'uint256', 'address', 'uint256', 'bytes32', 'uint256', 'uint256'],
    [BigInt(p.chainId), p.account, p.agentKeyHash, p.agentNonce, p.target, p.value, bytesToHex(keccak_256(hexToBytes(p.data))), p.approvalAmount, p.deadline]);
}

// ---- Wallet creation ----

export interface WalletCreation {
  chainId: number;
  /** A contract creation: send with no `to`. */
  data: Hex;
  value: bigint;
  publicKeyHash: Hex;
}

/** The creation transaction for a wallet owned by `ownerPublicKey`. Any funded account may send it. */
export function prepareWalletCreation(p: Omit<DeployWalletArgs, 'publicKeyHash'> & { ownerPublicKey: Uint8Array | Hex; funding?: bigint; chainId?: number }): WalletCreation {
  const chainId = p.chainId ?? 97;
  if (chainId !== 97 && chainId !== 56) throw new RangeError('PQAgentAccount deploys only on chain 97 or 56');
  const hash = publicKeyHash(p.ownerPublicKey);
  const duration = Number(p.periodDuration ?? 86_400);
  const delay = Number(p.rotationDelay ?? 86_400);
  const within = (n: number) => n >= 3600 && n <= 30 * 86_400;
  if ((p.periodLimit ?? 0n) !== 0n && !within(duration)) throw new RangeError('periodDuration must be 1 hour to 30 days');
  if (delay !== 0 && !within(delay)) throw new RangeError('rotationDelay must be 0, or 1 hour to 30 days');
  const guardian = p.guardianKeyHash ?? ZERO_BYTES32;
  if (guardian !== ZERO_BYTES32 && (guardian.toLowerCase() === hash || delay === 0)) throw new RangeError('a guardian needs its own key and a rotationDelay');
  return { chainId, data: encodeDeployWalletData({ ...p, publicKeyHash: hash }), value: p.funding ?? 0n, publicKeyHash: hash };
}

// ---- Signed actions ----

/** What `POST /relay` and `POST /v1/relay` accept. Public key and signature are base64; amounts are decimal wei. */
export interface RelayPayload {
  account: string;
  action: 'execute' | 'token' | 'cancelRotate' | 'agent' | 'agentToken' | 'agentCall' | 'unfreeze' | 'requestUnfreeze';
  publicKey: string;
  signature: string;
  deadline: number;
  target?: string;
  value?: string;
  data?: string;
  token?: string;
  to?: string;
  amount?: string;
  approvalAmount?: string;
  scheme?: 0x71 | 0x72;
}

export interface SignedWalletAction {
  chainId: number;
  /** The wallet, for sending the call yourself. */
  to: string;
  /** Calldata for the same call. */
  data: Hex;
  value: bigint;
  digest: Hex;
  deadline: number;
  relayPayload: RelayPayload;
}

export interface ActionContext {
  account: string;
  /** 97 unless said otherwise. */
  chainId?: number;
  keys: PqKeyPair;
  /** Unix seconds. 15 minutes from `now` when absent; the relayer accepts at most one hour. */
  deadline?: number;
  /** Chain time in seconds; the local clock when absent. */
  now?: number;
}

const base64 = (bytes: Uint8Array) => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

type Fields = Omit<RelayPayload, 'account' | 'publicKey' | 'signature' | 'deadline'>;

function signed(
  c: ActionContext,
  digestFor: (chainId: number, deadline: number) => Hex,
  fields: Fields,
  calldata: (s: { publicKey: Uint8Array; signature: Uint8Array; deadline: number }) => Hex,
  sign: (secretKey: Uint8Array, digest: Hex) => Uint8Array = signMlDsa65,
): SignedWalletAction {
  const chainId = c.chainId ?? 97;
  const deadline = c.deadline ?? (c.now ?? Math.floor(Date.now() / 1000)) + 900;
  const digest = digestFor(chainId, deadline);
  const publicKey = c.keys.publicKey;
  const signature = sign(c.keys.secretKey, digest);
  return {
    chainId, to: c.account, data: calldata({ publicKey, signature, deadline }), value: 0n, digest, deadline,
    relayPayload: { account: c.account, ...fields, publicKey: base64(publicKey), signature: base64(signature), deadline },
  };
}

export function signOwnerPayment(p: ActionContext & { nonce: bigint | number; target: string; value: bigint; data?: Hex }): SignedWalletAction {
  const data = p.data ?? '0x';
  return signed(p, (chainId, deadline) => actionDigest({ account: p.account, chainId, target: p.target, value: p.value, data, nonce: p.nonce, deadline }),
    { action: 'execute', target: p.target, value: p.value.toString(), data },
    (s) => encodeExecute({ ...s, target: p.target, value: p.value, data }));
}

export function signOwnerTokenTransfer(p: ActionContext & { nonce: bigint | number; token: string; to: string; amount: bigint }): SignedWalletAction {
  return signed(p, (chainId, deadline) => tokenDigest({ account: p.account, chainId, token: p.token, to: p.to, amount: p.amount, nonce: p.nonce, deadline }),
    { action: 'token', token: p.token, to: p.to, amount: p.amount.toString() },
    (s) => encodeExecuteTokenTransfer({ ...s, token: p.token, to: p.to, amount: p.amount }));
}

/** A policy change is the wallet calling itself, signed by the owner. */
const policy = (p: ActionContext & { nonce: bigint | number }, data: Hex) => signOwnerPayment({ ...p, target: p.account, value: 0n, data });

export function signGrantAgentSession(p: ActionContext & { nonce: bigint | number } & SessionPolicy & { allowedTargets: readonly string[] }): SignedWalletAction {
  if (p.allowedTargets.length < 1 || p.allowedTargets.length > 10) throw new RangeError('1 to 10 allowed targets');
  return policy(p, p.allowedTargets.length === 1
    ? encodeAddSessionAgent({ ...p, allowedTarget: p.allowedTargets[0]! })
    : encodeAddSessionAgentList(p));
}
export const signRevokeAgentSession = (p: ActionContext & { nonce: bigint | number; agentKeyHash: string }) => policy(p, encodeRevokeSessionAgent(p.agentKeyHash));
export const signSetMaxStrikes = (p: ActionContext & { nonce: bigint | number; maxStrikes: bigint | number }) => policy(p, encodeSetMaxStrikes(p.maxStrikes));

/**
 * A session agent's payment. By default it is `executeAsAgentChecked`, so a breach of policy is recorded as a strike
 * rather than reverting; a mined transaction therefore does not prove payment: look for the AgentPaid event.
 * `checked: false` changes only the calldata you send yourself; a relayer always uses the checked call on v6.
 */
export function signAgentPayment(p: ActionContext & { agentNonce: bigint | number; target: string; value: bigint; checked?: boolean }): SignedWalletAction {
  const agentKeyHash = publicKeyHash(p.keys.publicKey);
  const encode = p.checked === false ? encodeExecuteAsAgent : encodeExecuteAsAgentChecked;
  return signed(p, (chainId, deadline) => sessionAgentDigest({ account: p.account, chainId, agentKeyHash, agentNonce: p.agentNonce, target: p.target, value: p.value, deadline }),
    { action: 'agent', target: p.target, value: p.value.toString() },
    (s) => encode({ ...s, target: p.target, value: p.value }));
}

/** v7: the wallet's own limits for a token. A token with no limit cannot be sent by anyone. */
export const signSetTokenLimits = (p: ActionContext & { nonce: bigint | number; token: string; limit: bigint; periodLimit: bigint }) => policy(p, encodeSetTokenLimits(p));
/** v7: lets an active agent send a token. It also needs the wallet's limit for that token (`signSetTokenLimits`). */
export const signSetAgentTokenPolicy = (p: ActionContext & { nonce: bigint | number; agentKeyHash: string; token: string; perTxLimit: bigint; dailyLimit: bigint }) =>
  policy(p, encodeSetAgentTokenPolicy(p));
/** v7: lets an active agent call one function of one contract. Only the selector is checked, not the other arguments. */
export const signSetAgentCallPolicy = (p: ActionContext & { nonce: bigint | number } & AgentCallPolicyArgs) => policy(p, encodeSetAgentCallPolicy(p));

/** v7: a session agent's BEP-20 payment. A breach is recorded as a strike: look for the AgentTokenPaid event. */
export function signAgentTokenPayment(p: ActionContext & { agentNonce: bigint | number; token: string; to: string; amount: bigint }): SignedWalletAction {
  const agentKeyHash = publicKeyHash(p.keys.publicKey);
  return signed(p, (chainId, deadline) => agentTokenDigest({ account: p.account, chainId, agentKeyHash, agentNonce: p.agentNonce, token: p.token, to: p.to, amount: p.amount, deadline }),
    { action: 'agentToken', token: p.token, to: p.to, amount: p.amount.toString() },
    (s) => encodeExecuteTokenAsAgentChecked({ ...s, token: p.token, to: p.to, amount: p.amount }));
}

/** v7: a session agent's allowlisted contract call. A breach is recorded as a strike: look for the AgentCalled event. */
export function signAgentContractCall(p: ActionContext & { agentNonce: bigint | number; target: string; data: Hex; value?: bigint; approvalAmount?: bigint }): SignedWalletAction {
  const agentKeyHash = publicKeyHash(p.keys.publicKey);
  const value = p.value ?? 0n;
  const approvalAmount = p.approvalAmount ?? 0n;
  return signed(p, (chainId, deadline) => agentCallDigest({ account: p.account, chainId, agentKeyHash, agentNonce: p.agentNonce, target: p.target, value, data: p.data, approvalAmount, deadline }),
    { action: 'agentCall', target: p.target, value: value.toString(), data: p.data, approvalAmount: approvalAmount.toString() },
    (s) => encodeExecuteCallAsAgentChecked({ ...s, target: p.target, value, data: p.data, approvalAmount }));
}

/** Scheme 0x71 takes the owner's ML-DSA-65 keys (only while no cold key is set); 0x72 takes the SLH-DSA cold keys. */
export function signUnfreezeVault(p: ActionContext & { recoveryNonce: bigint | number; scheme?: 0x71 | 0x72 }): SignedWalletAction {
  const scheme = p.scheme ?? 0x71;
  return signed(p, (chainId, deadline) => unfreezeDigest({ account: p.account, chainId, recoveryNonce: p.recoveryNonce, scheme, deadline }),
    { action: 'unfreeze', scheme },
    (s) => encodeUnfreezeVault({ ...s, scheme }),
    scheme === 0x72 ? signSlhDsaSha2_128s : signMlDsa65);
}
export function signRequestUnfreeze(p: ActionContext & { recoveryNonce: bigint | number; requestNonce: bigint | number }): SignedWalletAction {
  return signed(p, (chainId, deadline) => requestUnfreezeDigest({ account: p.account, chainId, recoveryNonce: p.recoveryNonce, requestNonce: p.requestNonce, deadline }),
    { action: 'requestUnfreeze' }, encodeRequestUnfreeze);
}
export function signCancelRotate(p: ActionContext & { guardianNonce: bigint | number; pendingKeyHash: string }): SignedWalletAction {
  return signed(p, (chainId, deadline) => cancelRotateDigest({ account: p.account, chainId, guardianNonce: p.guardianNonce, pendingKeyHash: p.pendingKeyHash, deadline }),
    { action: 'cancelRotate' }, encodeCancelRotate);
}

// ---- Readers ----

const selector = (signature: string) => bytesToHex(keccak_256(new TextEncoder().encode(signature)).slice(0, 4));

async function ethCall(client: RpcClient, to: string, signature: string, types: AbiType[] = [], values: AbiValue[] = [], words = 1): Promise<bigint[]> {
  const data = `${selector(signature)}${bytesToHex(abiEncode(types, values)).slice(2)}`;
  const out = await client.request({ method: 'eth_call', params: [{ to, data }, 'latest'] });
  if (typeof out !== 'string' || !new RegExp(`^0x[0-9a-fA-F]{${words * 64}}$`).test(out)) throw new Error(`${signature} did not answer`);
  return Array.from({ length: words }, (_, i) => BigInt(`0x${out.slice(2 + i * 64, 66 + i * 64)}`));
}
const bytes32Of = (n: bigint): Hex => `0x${n.toString(16).padStart(64, '0')}`;

export interface WalletState {
  /** True only if the code is exactly a published v7 or v6 runtime. Nothing else below can be trusted otherwise. */
  genuine: true;
  /** v7 adds agent token payments and allowlisted calls. */
  version: 7 | 6;
  chainId: number;
  /** Time of the latest block, in seconds. */
  now: number;
  balance: bigint;
  publicKeyHash: Hex;
  nonce: bigint;
  limit: bigint;
  periodLimit: bigint;
  periodSpent: bigint;
  anyRecipient: boolean;
  vaultFrozen: boolean;
  strikeCount: bigint;
  maxStrikes: bigint;
  recoveryNonce: bigint;
  unfreezeRequestNonce: bigint;
  unfreezeReadyAt: number;
  slhDsaPublicKey: Hex | null;
  guardianKeyHash: Hex | null;
  guardianNonce: bigint;
  pendingKeyHash: Hex | null;
}

/** Null if the address does not hold the published v7 or v6 wallet code. */
export async function readWalletState(client: RpcClient, account: string): Promise<WalletState | null> {
  const code = await client.request({ method: 'eth_getCode', params: [account, 'latest'] });
  if (typeof code !== 'string' || code.length <= 2) return null;
  const hash = bytesToHex(keccak_256(hexToBytes(code)));
  const version = hash === PQ_AGENT_ACCOUNT_V7_RUNTIME_HASH ? 7 : hash === PQ_AGENT_ACCOUNT_V6_RUNTIME_HASH ? 6 : null;
  if (version === null) return null;
  const read = async (name: string) => (await ethCall(client, account, `${name}()`))[0]!;
  const names = ['publicKeyHash', 'nonce', 'limit', 'periodLimit', 'periodSpent', 'anyRecipient', 'vaultFrozen', 'strikeCount', 'maxStrikes',
    'recoveryNonce', 'unfreezeRequestNonce', 'pendingUnfreeze', 'slhDsaPublicKey', 'guardianKeyHash', 'guardianNonce', 'pendingKeyHash'];
  const [chainId, block, balance, ...v] = await Promise.all([
    client.request({ method: 'eth_chainId' }) as Promise<string>,
    client.request({ method: 'eth_getBlockByNumber', params: ['latest', false] }) as Promise<{ timestamp: string }>,
    client.request({ method: 'eth_getBalance', params: [account, 'latest'] }) as Promise<string>,
    ...names.map(read),
  ]);
  const values = v as bigint[];
  const optional = (n: bigint) => (n === 0n ? null : bytes32Of(n));
  return {
    genuine: true, version, chainId: Number(chainId), now: Number(block.timestamp), balance: BigInt(balance),
    publicKeyHash: bytes32Of(values[0]!), nonce: values[1]!, limit: values[2]!, periodLimit: values[3]!, periodSpent: values[4]!,
    anyRecipient: values[5] !== 0n, vaultFrozen: values[6] !== 0n, strikeCount: values[7]!, maxStrikes: values[8]!, recoveryNonce: values[9]!,
    unfreezeRequestNonce: values[10]!, unfreezeReadyAt: Number(values[11]!), slhDsaPublicKey: optional(values[12]!),
    guardianKeyHash: optional(values[13]!), guardianNonce: values[14]!, pendingKeyHash: optional(values[15]!),
  };
}

export interface AgentSession {
  active: boolean;
  perTxLimit: bigint;
  dailyLimit: bigint;
  expiresAt: number;
  spent: bigint;
  agentNonce: bigint;
  /** Only when a target was asked about. */
  targetAllowed?: boolean;
}

/** Check `readWalletState` first: this trusts whatever the address answers. */
export async function readAgentSession(client: RpcClient, account: string, agentKeyHash: string, target: string = ZERO_ADDRESS): Promise<AgentSession> {
  const s = await ethCall(client, account, 'agentSession(bytes32)', ['bytes32'], [agentKeyHash], 6);
  const session: AgentSession = { active: s[0] !== 0n, perTxLimit: s[1]!, dailyLimit: s[2]!, expiresAt: Number(s[3]), spent: s[4]!, agentNonce: s[5]! };
  if (target !== ZERO_ADDRESS) {
    session.targetAllowed = (await ethCall(client, account, 'agentTargetAllowed(bytes32,address)', ['bytes32', 'address'], [agentKeyHash, target]))[0] !== 0n;
  }
  return session;
}

/** v7. `perTxLimit` is zero when the agent may not send this token. */
export async function readAgentTokenPolicy(client: RpcClient, account: string, agentKeyHash: string, token: string): Promise<{ perTxLimit: bigint; dailyLimit: bigint; spent: bigint }> {
  const p = await ethCall(client, account, 'agentTokenPolicy(bytes32,address)', ['bytes32', 'address'], [agentKeyHash, token], 3);
  return { perTxLimit: p[0]!, dailyLimit: p[1]!, spent: p[2]! };
}

/** v7. */
export async function readAgentCallPolicy(client: RpcClient, account: string, agentKeyHash: string, target: string, selector: string): Promise<{ allowed: boolean; maxValue: bigint; approvalToken: Hex; maxApproval: bigint }> {
  const p = await ethCall(client, account, 'agentCallPolicy(bytes32,address,bytes4)', ['bytes32', 'address', 'bytes4'], [agentKeyHash, target, selector], 4);
  return { allowed: p[0] !== 0n, maxValue: p[1]!, approvalToken: `0x${p[2]!.toString(16).padStart(40, '0')}`, maxApproval: p[3]! };
}
