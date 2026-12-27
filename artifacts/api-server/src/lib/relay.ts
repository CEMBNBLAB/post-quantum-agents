// Sponsored relaying of post-quantum signed actions for PQAgentAccount wallets on BSC testnet.
// The relayer only pays gas: the contract accepts nothing the owner's ML-DSA-65 key did not sign.
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { getBytes, isAddress, keccak256 } from "ethers";

export type RelayAction = "execute" | "token" | "cancelRotate" | "agent";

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
}

/** What the relayer needs from the chain. */
export interface RelayChain {
  codeHash(account: string): Promise<string>;
  read(account: string, name: string, args?: unknown[]): Promise<unknown>;
  /** Returns the contract's error name (or "reverted") if the call would fail, otherwise null. */
  simulate(account: string, name: string, args: unknown[]): Promise<string | null>;
  estimateGas(account: string, name: string, args: unknown[]): Promise<bigint>;
  gasPrice(): Promise<bigint>;
  send(account: string, name: string, args: unknown[], gasLimit: bigint): Promise<string>;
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

/** Turns a request into the contract call, the digest function that must have been signed, and the key slot. */
function plan(r: RelayRequest, keyHash: string) {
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
    return { method: "executeAsAgent", middle: [target, value], digest: (nonce: bigint) => ["agentDigest", [keyHash, target, value, nonce, r.deadline]] as const };
  }
  if (r.action === "cancelRotate") {
    return { method: "cancelRotate", middle: [], digest: () => ["cancelDigest", [r.deadline]] as const };
  }
  throw bad("action");
}

export function createRelayer({ chain, codeHashes, perAccountPerDay = 30, perDay = 300, perAgentPerDay = 20, agentsPerDay = 200, revokesPerDay = 50, now = () => Date.now() }: {
  chain: RelayChain;
  /** keccak256 of each published PQAgentAccount runtime, newest (the one with session agents) first. */
  codeHashes: readonly string[];
  perAccountPerDay?: number;
  perDay?: number;
  perAgentPerDay?: number;
  /** Of `perDay`, how many may be agent payments; the rest stays for owners. */
  agentsPerDay?: number;
  /** Kill switches are counted on their own, so other traffic cannot use them up. */
  revokesPerDay?: number;
  now?: () => number;
}) {
  const used = new Map<string, number>();
  let day = 0;
  let total = 0;
  let agentTotal = 0;
  let revokeTotal = 0;
  // Signatures already accepted: relaying one twice would only burn gas on a revert.
  const inFlight = new Map<string, number>();
  // One transaction is handed to the node at a time, so two cannot take the same wallet nonce.
  let queue: Promise<unknown> = Promise.resolve();

  return async function relay(r: RelayRequest): Promise<string> {
    const account = addressOf(r.account).toLowerCase();
    const seconds = Math.floor(now() / 1000);
    if (!Number.isInteger(r.deadline) || r.deadline <= seconds || r.deadline > seconds + MAX_DEADLINE_AHEAD) throw bad("deadline");
    const publicKey = Buffer.from(r.publicKey, "base64");
    const signature = Buffer.from(r.signature, "base64");
    if (publicKey.length !== 1952 || signature.length !== 3309) throw bad("key_or_signature_length");
    const keyHash = keccak256(publicKey);
    const call = plan(r, keyHash);
    const agent = r.action === "agent";
    const revoke = r.action === "execute" && r.target!.toLowerCase() === account && (r.data ?? "").startsWith(REVOKE_SELECTOR);
    // An agent has its own allowance, so a runaway bot cannot use up its owner's.
    const bucket = agent ? `${account}:${keyHash}` : revoke ? `${account}:revoke` : account;
    const full = () => (used.get(bucket) ?? 0) >= (agent ? perAgentPerDay : perAccountPerDay)
      || (revoke ? revokeTotal >= revokesPerDay : total >= perDay || (agent && agentTotal >= agentsPerDay));

    const today = Math.floor(seconds / 86_400);
    if (today !== day) {
      day = today;
      total = 0;
      agentTotal = 0;
      revokeTotal = 0;
      used.clear();
    }
    if (full()) throw new RelayError(429, "daily_limit");

    const code = await chain.codeHash(account);
    if (!(agent ? [codeHashes[0]] : codeHashes).includes(code)) throw new RelayError(422, "not_a_pq_account");
    let nonce: bigint;
    if (agent) {
      const session = (await chain.read(account, "agentSession", [keyHash])) as readonly unknown[];
      if (!session[0]) throw new RelayError(422, "rejected", "UnknownAgent");
      nonce = session[5] as bigint;
    } else {
      if (keyHash !== (await chain.read(account, "publicKeyHash"))) throw new RelayError(422, "wrong_key");
      nonce = (await chain.read(account, "nonce")) as bigint;
    }
    const [digestName, digestArgs] = call.digest(nonce);
    const digest = getBytes((await chain.read(account, digestName, [...digestArgs])) as string);
    if (!ml_dsa65.verify(signature, digest, publicKey)) throw new RelayError(422, "bad_signature");

    const args = [publicKey, signature, ...call.middle, r.deadline];
    const rejected = await chain.simulate(account, call.method, args);
    if (rejected) throw new RelayError(422, "rejected", rejected);
    const gas = await chain.estimateGas(account, call.method, args);
    if (gas > MAX_GAS) throw new RelayError(422, "too_expensive");
    if ((await chain.gasPrice()) > MAX_GAS_PRICE) throw new RelayError(503, "gas_price_high");

    const id = `${account}:${keccak256(digest)}`;
    for (const [key, until] of inFlight) if (until <= now()) inFlight.delete(key);
    if (inFlight.has(id)) throw new RelayError(409, "already_submitted");
    // Checked again here: other requests may have been counted while this one was waiting on the chain.
    if (full()) throw new RelayError(429, "daily_limit");
    inFlight.set(id, now() + 120_000);
    if (revoke) revokeTotal++;
    else total++;
    if (agent) agentTotal++;
    used.set(bucket, (used.get(bucket) ?? 0) + 1);

    const sent = queue.then(() => chain.send(account, call.method, args, (gas * 12n) / 10n));
    queue = sent.catch(() => {});
    try {
      return await sent;
    } catch {
      inFlight.delete(id);
      throw new RelayError(503, "send_failed");
    }
  };
}
