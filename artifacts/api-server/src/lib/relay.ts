// Sponsored relaying of post-quantum signed actions for PQAgentAccount wallets on BSC testnet.
// The relayer only pays gas: the contract accepts nothing the owner's, an agent's or the cold key did not sign.
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { slh_dsa_sha2_128s } from "@noble/post-quantum/slh-dsa.js";
import { getBytes, hexlify, isAddress, keccak256 } from "ethers";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

export type RelayAction = "execute" | "token" | "cancelRotate" | "agent" | "agentToken" | "agentCall" | "unfreeze" | "requestUnfreeze";

export interface RelayRequest {
  account: string;
  action: RelayAction;
  /** base64 */
  publicKey: string;
  /** base64 */
  signature: string;
  deadline: number;
  target?: string;
  value?: string;
  data?: string;
  token?: string;
  to?: string;
  amount?: string;
  /** agentCall only: the exact token approval the called contract gets, then loses again. */
  approvalAmount?: string;
  /** Unfreeze only: 0x71 (owner ML-DSA-65) or 0x72 (SLH-DSA cold key). */
  scheme?: number;
}

/** What the relayer needs from the chain. */
export interface RelayChain {
  codeHash(account: string): Promise<string>;
  read(account: string, name: string, args?: unknown[]): Promise<unknown>;
  /** Returns the contract's error name (or "reverted") if the call would fail, otherwise null. */
  simulate(account: string, name: string, args: unknown[]): Promise<string | null>;
  /** The violation this checked agent method for these arguments, or null if it would pay. */
  violation(account: string, args: unknown[], method: string): Promise<string | null>;
  estimateGas(account: string, name: string, args: unknown[]): Promise<bigint>;
  gasPrice(): Promise<bigint>;
  /** `gasPrice` is the checked price, so a spike before broadcast cannot raise what the relayer pays. */
  send(account: string, name: string, args: unknown[], gasLimit: bigint, gasPrice: bigint): Promise<string>;
}

export class RelayError extends Error {
  readonly status: number;
  readonly code: string;
  readonly reason?: string;
  constructor(status: number, code: string, reason?: string) {
    super(code);
    this.status = status;
    this.code = code;
    this.reason = reason;
  }
}

/** Ceilings on what one sponsored transaction may cost. */
export const MAX_GAS = 1_500_000n;
export const MAX_GAS_PRICE = 20_000_000_000n; // 20 gwei
const MAX_DEADLINE_AHEAD = 60 * 60;

/** revokeSessionAgent(bytes32): the kill switch, which a busy relayer must still carry. */
const REVOKE_SELECTOR = keccak256(Buffer.from("revokeSessionAgent(bytes32)")).slice(0, 10);

const bad = (reason: string) => new RelayError(400, "invalid_input", reason);

function amountOf(text: string | undefined): bigint {
  if (!text || !/^\d{1,78}$/.test(text) || BigInt(text) >= 1n << 256n) throw bad("amount");
  return BigInt(text);
}

const addressOf = (text: string | undefined): string => {
  if (!text || !isAddress(text)) throw bad("address");
  return text;
};

/** keccak256 of each published PQAgentAccount runtime, by name (see the generated account-code.ts). */
export type AccountCodes = Partial<Record<"v7" | "v6" | "v6Initial" | "v5" | "v4" | "v3" | "v2" | "v1", string>>;

export const accountVersion = (accounts: AccountCodes, code: string) =>
  (Object.keys(accounts) as (keyof AccountCodes)[]).find((name) => accounts[name] === code);

export const isV7 = (version: string | undefined) => version === "v7";
/** v6 and later take agent payments through `executeAsAgentChecked` and have a circuit breaker to unfreeze. */
export const isV6 = (version: string | undefined) => isV7(version) || version === "v6" || version === "v6Initial";
export const hasSessionAgents = (version: string | undefined) => isV6(version) || version === "v5" || version === "v4";

export interface Relayed {
  txHash: string;
  /** Set when an agent payment was sent knowing the contract will record it as a strike, not pay it. */
  violation?: string;
}

/** Turns a request into the contract call, the digest function that must have been signed, and the key slot. */
function plan(r: RelayRequest, keyHash: string, checked: boolean, scheme: number) {
  if (r.action === "execute") {
    const target = addressOf(r.target);
    const value = amountOf(r.value);
    const data = r.data ?? "0x";
    if (!/^0x([0-9a-fA-F]{2}){0,600}$/.test(data)) throw bad("data");
    // Only the account's own policy calls may carry data: the relayer does not pay for arbitrary contract calls.
    if (data !== "0x" && target.toLowerCase() !== r.account.toLowerCase()) throw bad("data");
    return { method: "execute", middle: [target, value, data], digest: (nonce: bigint) => ["actionDigest", [target, value, data, nonce, r.deadline]] as const };
  }
  if (r.action === "token") {
    const token = addressOf(r.token);
    const to = addressOf(r.to);
    const amount = amountOf(r.amount);
    return { method: "executeTokenTransfer", middle: [token, to, amount], digest: (nonce: bigint) => ["tokenDigest", [token, to, amount, nonce, r.deadline]] as const };
  }
  if (r.action === "agent") {
    const target = addressOf(r.target);
    const value = amountOf(r.value);
    return { method: checked ? "executeAsAgentChecked" : "executeAsAgent", middle: [target, value], digest: (nonce: bigint) => ["agentDigest", [keyHash, target, value, nonce, r.deadline]] as const };
  }
  if (r.action === "agentToken") {
    const token = addressOf(r.token);
    const to = addressOf(r.to);
    const amount = amountOf(r.amount);
    return { method: "executeTokenAsAgentChecked", middle: [token, to, amount], digest: (nonce: bigint) => ["agentTokenDigest", [keyHash, token, to, amount, nonce, r.deadline]] as const };
  }
  if (r.action === "agentCall") {
    const target = addressOf(r.target);
    const value = amountOf(r.value);
    const data = r.data ?? "";
    if (!/^0x([0-9a-fA-F]{2}){4,2048}$/.test(data)) throw bad("data");
    const approval = amountOf(r.approvalAmount ?? "0");
    return { method: "executeCallAsAgentChecked", middle: [target, value, data, approval], digest: (nonce: bigint) => ["agentCallDigest", [keyHash, target, value, data, approval, nonce, r.deadline]] as const };
  }
  if (r.action === "cancelRotate") {
    return { method: "cancelRotate", middle: [], digest: () => ["cancelDigest", [r.deadline]] as const };
  }
  if (r.action === "unfreeze") {
    return { method: "unfreezeVault", middle: [], digest: () => ["unfreezeDigest", [scheme, r.deadline]] as const };
  }
  if (r.action === "requestUnfreeze") {
    return { method: "requestUnfreeze", middle: [], digest: () => ["requestUnfreezeDigest", [r.deadline]] as const };
  }
  throw bad("action");
}

export function createRelayer({ chain, accounts, perAccountPerDay = 30, perDay = 300, perAgentPerDay = 20, agentsPerDay = 200, revokesPerDay = 50, violationsPerDay = 50, now = () => Date.now(), quotaFile }: {
  chain: RelayChain;
  accounts: AccountCodes;
  perAccountPerDay?: number;
  perDay?: number;
  perAgentPerDay?: number;
  /** Of `perDay`, how many may be agent payments; the rest stays for owners. */
  agentsPerDay?: number;
  /** Kill switches are counted on their own, so other traffic cannot use them up. */
  revokesPerDay?: number;
  /** Of `agentsPerDay`, how many may be policy breaches, relayed only so the strike is recorded. */
  violationsPerDay?: number;
  now?: () => number;
  /** Where the day's counts are kept, so a restart does not reset them. Memory only when absent. */
  quotaFile?: string;
}) {
  const used = new Map<string, number>();
  let day = 0;
  let total = 0;
  let agentTotal = 0;
  let revokeTotal = 0;
  let violationTotal = 0;
  if (quotaFile) {
    try {
      const saved = JSON.parse(readFileSync(quotaFile, "utf8")) as { day: number; total: number; agentTotal: number; revokeTotal: number; violationTotal?: number; used: [string, number][] };
      if ([saved.day, saved.total, saved.agentTotal, saved.revokeTotal].every(Number.isInteger)) {
        ({ day, total, agentTotal, revokeTotal } = saved);
        violationTotal = Number.isInteger(saved.violationTotal) ? saved.violationTotal! : 0;
        for (const [key, count] of saved.used) used.set(key, count);
      }
    } catch {
      // No file yet, or unreadable: start from zero.
    }
  }
  const save = () => {
    if (!quotaFile) return;
    try {
      writeFileSync(`${quotaFile}.tmp`, JSON.stringify({ day, total, agentTotal, revokeTotal, violationTotal, used: [...used] }));
      renameSync(`${quotaFile}.tmp`, quotaFile);
    } catch {
      // A full or read-only disk must not stop relaying; the counts in memory still apply.
    }
  };
  // Signatures already accepted: relaying one twice would only burn gas on a revert.
  const inFlight = new Map<string, number>();
  // One transaction is handed to the node at a time, so two cannot take the same wallet nonce.
  let queue: Promise<unknown> = Promise.resolve();

  return async function relay(r: RelayRequest): Promise<Relayed> {
    const account = addressOf(r.account).toLowerCase();
    const seconds = Math.floor(now() / 1000);
    if (!Number.isInteger(r.deadline) || r.deadline <= seconds || r.deadline > seconds + MAX_DEADLINE_AHEAD) throw bad("deadline");
    const publicKey = Buffer.from(r.publicKey, "base64");
    const signature = Buffer.from(r.signature, "base64");
    if (r.action === "unfreeze" && r.scheme !== 0x71 && r.scheme !== 0x72) throw bad("scheme");
    // Only an unfreeze may be signed by the SLH-DSA cold key.
    const cold = r.action === "unfreeze" && r.scheme === 0x72;
    if (publicKey.length !== (cold ? 32 : 1952) || signature.length !== (cold ? 7856 : 3309)) throw bad("key_or_signature_length");
    const keyHash = keccak256(publicKey);
    const agent = r.action === "agent" || r.action === "agentToken" || r.action === "agentCall";
    const revoke = r.action === "execute" && r.target!.toLowerCase() === account && (r.data ?? "").startsWith(REVOKE_SELECTOR);
    // An agent has its own allowance, so a runaway bot cannot use up its owner's.
    const unfreeze = r.action === "unfreeze" || r.action === "requestUnfreeze";
    const bucket = agent ? `${account}:${keyHash}` : revoke ? `${account}:revoke` : unfreeze ? `${account}:unfreeze` : account;
    const full = () => (used.get(bucket) ?? 0) >= (agent ? perAgentPerDay : perAccountPerDay)
      || (revoke ? revokeTotal >= revokesPerDay : total >= perDay || (agent && agentTotal >= agentsPerDay));

    const today = Math.floor(seconds / 86_400);
    if (today !== day) {
      day = today;
      total = 0;
      agentTotal = 0;
      revokeTotal = 0;
      violationTotal = 0;
      used.clear();
    }
    if (full()) throw new RelayError(429, "daily_limit");

    const code = await chain.codeHash(account);
    // Taken from the bytecode, not from anything the contract says.
    const version = accountVersion(accounts, code);
    if (!version || (agent && !hasSessionAgents(version)) || ((r.action === "agentToken" || r.action === "agentCall") && !isV7(version))) throw new RelayError(422, "not_a_pq_account");
    const v6 = isV6(version);
    // The earlier v6 has no unfreeze requests.
    if ((r.action === "unfreeze" && !v6) || (r.action === "requestUnfreeze" && version !== "v6" && !isV7(version))) throw new RelayError(422, "not_a_pq_account");
    const call = plan(r, keyHash, agent && v6, r.scheme ?? 0);
    if (v6 && (agent || r.action === "token" || (r.action === "execute" && r.value !== "0")) && (await chain.read(account, "vaultFrozen"))) {
      throw new RelayError(422, "rejected", "VaultFrozen");
    }
    let nonce = 0n;
    // What a second transaction would have to share with one in flight to be a wasted one.
    let slot: string;
    if (unfreeze) {
      if (cold) {
        if (hexlify(publicKey) !== (await chain.read(account, "slhDsaPublicKey"))) throw new RelayError(422, "wrong_key");
      } else if (keyHash !== (await chain.read(account, "publicKeyHash"))) throw new RelayError(422, "wrong_key");
      // A new freeze or request moves one of these on, so it is not mistaken for the one in flight.
      const requests = version === "v6" || isV7(version) ? await chain.read(account, "unfreezeRequestNonce") : "";
      slot = `${r.action}:${await chain.read(account, "recoveryNonce")}:${requests}:${await chain.read(account, "strikeCount")}`;
    } else if (agent) {
      const session = (await chain.read(account, "agentSession", [keyHash])) as readonly unknown[];
      if (!session[0]) throw new RelayError(422, "rejected", "UnknownAgent");
      if (Number(session[3]) <= seconds) throw new RelayError(422, "rejected", "AgentExpired");
      nonce = session[5] as bigint;
      slot = `${keyHash}:${nonce}`;
    } else {
      if (keyHash !== (await chain.read(account, "publicKeyHash"))) throw new RelayError(422, "wrong_key");
      nonce = (await chain.read(account, "nonce")) as bigint;
      slot = r.action === "cancelRotate" ? "cancel" : `owner:${nonce}`;
    }
    const [digestName, digestArgs] = call.digest(nonce);
    const digest = getBytes((await chain.read(account, digestName, [...digestArgs])) as string);
    const signed = cold ? slh_dsa_sha2_128s.verify(signature, digest, publicKey) : ml_dsa65.verify(signature, digest, publicKey);
    if (!signed) throw new RelayError(422, "bad_signature");

    const args = [...(r.action === "unfreeze" ? [r.scheme] : []), publicKey, signature, ...call.middle, r.deadline];
    const rejected = await chain.simulate(account, call.method, args);
    if (rejected) throw new RelayError(422, "rejected", rejected);
    const violation = agent && v6 ? await chain.violation(account, args, call.method) : null;
    const spent = () => full() || (violation !== null && violationTotal >= violationsPerDay);
    if (spent()) throw new RelayError(429, "daily_limit");
    const gas = await chain.estimateGas(account, call.method, args);
    if (gas > MAX_GAS) throw new RelayError(422, "too_expensive");
    const gasPrice = await chain.gasPrice();
    if (gasPrice > MAX_GAS_PRICE) throw new RelayError(503, "gas_price_high");

    // A cancellation has no nonce of its own, so there the digest is the identity.
    const id = `${account}:${slot === "cancel" ? keccak256(digest) : slot}`;
    for (const [key, until] of inFlight) if (until <= now()) inFlight.delete(key);
    if (inFlight.has(id)) throw new RelayError(409, "already_submitted");
    // Checked again here: other requests may have been counted while this one was waiting on the chain.
    if (spent()) throw new RelayError(429, "daily_limit");
    inFlight.set(id, now() + 120_000);
    if (revoke) revokeTotal++;
    else total++;
    if (agent) agentTotal++;
    if (violation !== null) violationTotal++;
    used.set(bucket, (used.get(bucket) ?? 0) + 1);
    save();

    const sent = queue.then(() => chain.send(account, call.method, args, (gas * 12n) / 10n, gasPrice));
    queue = sent.catch(() => {});
    try {
      return { txHash: await sent, ...(violation === null ? {} : { violation }) };
    } catch {
      inFlight.delete(id);
      throw new RelayError(503, "send_failed");
    }
  };
}
