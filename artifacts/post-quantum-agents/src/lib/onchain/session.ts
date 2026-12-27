// Session agents of a v4 PQ Safe Wallet: scoped ML-DSA-65 keys, their policies and the bot key bundle.
// Digests are built here, never taken from an RPC server. No app imports, so it also runs under Node.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { bytesToHex, hexToBytes, randomBytes } from '@noble/hashes/utils.js';
import { AbiCoder, Contract, getBytes, id, keccak256, type Provider, type Signer } from 'ethers';
import { ABI } from './contract.ts';

export type AgentKind = 'guard' | 'treasury';

/** An agent this browser created. `seed` is its secret key; it can do only what its on-chain policy allows. */
export interface SessionAgent {
  v: 1;
  kind: AgentKind;
  name: string;
  seed: string;
  targets: string[];
  /** Guard only: the classical address it watches, and its testnet transaction count when watching began. */
  watched?: string;
  baseline?: number;
}

export const newAgentSeed = () => bytesToHex(randomBytes(32));
export const agentKeys = (seed: string) => ml_dsa65.keygen(hexToBytes(seed));
export const agentKeyHash = (seed: string) => keccak256(agentKeys(seed).publicKey);

export function parseAgents(json: string | null): SessionAgent[] {
  try {
    const list = JSON.parse(json ?? '[]') as SessionAgent[];
    return Array.isArray(list) ? list.filter((a) => a?.v === 1 && /^[0-9a-f]{64}$/.test(a.seed) && Array.isArray(a.targets)) : [];
  } catch {
    return [];
  }
}

export const sessionDigest = (account: string, keyHash: string, nonce: number, target: string, value: bigint, deadline: number) =>
  getBytes(keccak256(AbiCoder.defaultAbiCoder().encode(
    ['bytes32', 'uint256', 'address', 'bytes32', 'uint256', 'address', 'uint256', 'uint256'],
    [id('PQA_SESSION_ACTION_V1'), 97, account, keyHash, nonce, target, value, deadline],
  )));

export async function readSession(provider: Provider, account: string, keyHash: string) {
  const c = new Contract(account, ABI, provider);
  const [active, perTx, daily, expiresAt, spent, nonce] = await (c.getFunction('agentSession')(keyHash) as Promise<[boolean, bigint, bigint, bigint, bigint, bigint]>);
  return { registered: daily > 0n, active, perTx, daily, expiresAt: Number(expiresAt), spent, nonce: Number(nonce) };
}
export type Session = Awaited<ReturnType<typeof readSession>>;

export type SessionStatus = 'none' | 'active' | 'expired' | 'revoked';
export const statusOf = (s: Session, now: number): SessionStatus =>
  !s.registered ? 'none' : !s.active ? 'revoked' : now >= s.expiresAt ? 'expired' : 'active';

export function signAgentPayment(account: string, seed: string, nonce: number, now: number, target: string, value: bigint) {
  const { publicKey, secretKey } = agentKeys(seed);
  const deadline = now + 900;
  const signature = ml_dsa65.sign(sessionDigest(account, keccak256(publicKey), nonce, target, value, deadline), secretKey);
  return { publicKey, signature, target, value, deadline };
}
export type SignedPayment = ReturnType<typeof signAgentPayment>;

const paymentArgs = (p: SignedPayment) => [p.publicKey, p.signature, p.target, p.value, p.deadline] as const;

/** Relays an agent payment; the signer only pays the gas. */
export async function relayAgentPayment(signer: Signer, account: string, p: SignedPayment): Promise<string> {
  return (await new Contract(account, ABI, signer).getFunction('executeAsAgent')(...paymentArgs(p))).hash as string;
}

/** Asks the contract what it would do, without sending. Returns its error name, or null if it would pay. */
export async function simulatePayment(provider: Provider, account: string, p: SignedPayment): Promise<string | null> {
  const c = new Contract(account, ABI, provider);
  try {
    await c.getFunction('executeAsAgent').staticCall(...paymentArgs(p));
    return null;
  } catch (error) {
    const data = (error as { data?: string }).data;
    const parsed = data ? c.interface.parseError(data) : null;
    if (parsed) return parsed.name;
    throw error;
  }
}

export interface AgentBundle {
  v: 1;
  kind: 'pqa-agent';
  name: string;
  chainId: 97;
  account: string;
  keyHash: string;
  targets: string[];
  relayer: string;
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));

/** Encrypts one agent key (PBKDF2-SHA-256, AES-256-GCM) for a bot. The wallet's own key is never included. */
export async function sealAgentBundle(agent: SessionAgent, account: string, relayer: string, passphrase: string, iterations = 600_000): Promise<AgentBundle> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(agent.seed));
  return {
    v: 1, kind: 'pqa-agent', name: agent.name, chainId: 97, account, keyHash: agentKeyHash(agent.seed), targets: agent.targets, relayer,
    iterations, salt: toBase64(salt), iv: toBase64(iv), data: toBase64(new Uint8Array(data)),
  };
}
