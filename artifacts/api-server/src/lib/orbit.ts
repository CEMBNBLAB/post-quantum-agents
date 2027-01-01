// PQ Orbit: real post-quantum transactions on BSC testnet (chain 97).
// Reads contract logs from a free public RPC, keeps the full history in memory and only scans new blocks
// after the first load, so visitors never trigger their own RPC calls.

export const ORBIT_CHAIN_ID = 97;
export const ORBIT_EXPLORER = "https://testnet.bscscan.com";

/** Free public BSC testnet RPC with archive state and a 10,000 block eth_getLogs range. */
export const ORBIT_RPC_URL = "https://bsc-testnet-rpc.publicnode.com";

const LOG_RANGE = 9_000;
const REFRESH_MS = 20_000;
const ML_DSA_65_PUBLIC_KEY_BYTES = 1952;
const ML_DSA_65_SIGNATURE_BYTES = 3309;

export type OrbitKind =
  | "fastlane-vault"
  | "fastlane-swap"
  | "flap-buy"
  | "receipt-anchor"
  | "mua-vault"
  | "agent-account"
  | "launchpad"
  | "token-launch"
  | "sealed-launch";

export interface OrbitSource {
  address: string;
  name: string;
  /** First block that can contain logs from this contract. */
  fromBlock: number;
}

/** Contracts whose logs can point at post-quantum transactions. */
export const ORBIT_SOURCES: OrbitSource[] = [
  { address: "0x0cf009c3d18a58bc0260ed596d73c02aa78bce96", name: "PQFastLaneVault", fromBlock: 151728700 },
  { address: "0x1f45fd21f92880db0de7f5664ddb97eb9c8f407f", name: "PQ Fast Lane swap demo vault", fromBlock: 151731391 },
  { address: "0x4273be6a3a7d81355fd68588e8d2c6d17393fdb3", name: "PQ Fast Lane Flap vault", fromBlock: 151734460 },
  { address: "0x8873113f77aa1630cabef55ceab492f693ef90c2", name: "PQReceiptAnchor", fromBlock: 151736089 },
  { address: "0xe3a23153aa3bcfbc8b0f0cd887e5a9819a1fa00c", name: "Mua shared vault v6", fromBlock: 151357113 },
  { address: "0x4729afe57f8d9ac12bb2dc76881f4adfbe2dfaa3", name: "Mua shared vault v5", fromBlock: 151319510 },
  { address: "0xb4186fd117f63780e8af7a04815519f1841301a5", name: "Mua private vault (first)", fromBlock: 150830183 },
  { address: "0xd41811372962e9579a4097751ce9fbf6c91f340d", name: "PQ agent account", fromBlock: 150412700 },
  { address: "0x1d5412682256f332c3ed843693b1bb1edab113f7", name: "PQ bonding curve launchpad", fromBlock: 150875867 },
  { address: "0x88e792a8da3f2b795bc6e33b131adc06a44363bb", name: "PQ sealed-bid launchpad", fromBlock: 150871449 },
  { address: "0x65caaf3758bb63da9186afd3600f6880c6243c10", name: "PQ Sealed Launch launcher factory", fromBlock: 151472109 },
  { address: "0x08e91ebb793e169f5f41a30a152d4cfd27d12fe7", name: "PQ Sealed Launch vault factory", fromBlock: 151472118 },
];

export const SEALED_LAUNCHER_FACTORY = "0x65caaf3758bb63da9186afd3600f6880c6243c10";
export const SEALED_VAULT_FACTORY = "0x08e91ebb793e169f5f41a30a152d4cfd27d12fe7";
const SEALED_FROM = 151472109;
/** keccak256("PQSealedLauncherCreated(address,address,bytes32)") */
export const TOPIC_SEALED_LAUNCHER_CREATED = "0x019fc0814a237f1fa52d1eed029e1e60378ae64b31f94d74c88dd27fc80d8334";
/** keccak256("PQSealedVaultCreated(address,address,address)") */
export const TOPIC_SEALED_VAULT_CREATED = "0x8578c153f082c19215082ad2640443456124b3623ce0a5aa4d77f791425825e0";

const SWAP_VAULT = "0x1f45fd21f92880db0de7f5664ddb97eb9c8f407f";
const FLAP_VAULT = "0x4273be6a3a7d81355fd68588e8d2c6d17393fdb3";

interface SelectorRule {
  kind: OrbitKind;
  label: string;
  action: string;
  /** Curve creations only carry a post-quantum signature when the creator added one. */
  requireMlDsaCalldata?: boolean;
}

const mua = (action: string): SelectorRule => ({ kind: "mua-vault", label: "Mua vault", action });

/** Function selectors that the contracts only accept with a valid post-quantum signature (or that anchor one). */
export const PQ_SELECTORS: Record<string, SelectorRule> = {
  // PQFastLaneVault.executeWithPQ(uint256,address,uint256,bytes,uint256,bytes)
  "0x4f712166": { kind: "fastlane-vault", label: "Fast Lane vault", action: "Vault payment approved by an ML-DSA-65 signature" },
  // PQReceiptAnchor.anchorReceipt(...) stores an ML-DSA-65 signed delivery receipt.
  "0x1e51314d": { kind: "receipt-anchor", label: "Receipt anchor", action: "Post-quantum signed receipt anchored on chain" },
  // Mua shared vaults: every call below checks ML-DSA-65 member signatures at precompile 0x71.
  "0xf6db8215": mua("Shared vault payment prepared with an ML-DSA-65 signature"),
  "0xf8a751a9": mua("Shared vault payment approved by ML-DSA-65 signatures"),
  "0x7047716d": mua("Shared vault payment approved by ML-DSA-65 signatures"),
  "0x6091ec0d": mua("Shared vault spending limit proposed with an ML-DSA-65 signature"),
  "0xaa52a410": mua("Shared vault spending limit approved by ML-DSA-65 signatures"),
  "0x246360eb": mua("Shared vault spending limit cleared by ML-DSA-65 signatures"),
  "0x083c45d3": mua("Shared vault voting weights proposed with an ML-DSA-65 signature"),
  "0xaf222868": mua("Shared vault voting weights approved by ML-DSA-65 signatures"),
  "0x326ac897": mua("Shared vault voting weights cleared by ML-DSA-65 signatures"),
  "0x57668b37": mua("Shared vault private offer signed with ML-DSA-65"),
  "0x61cf4ddf": mua("Shared vault offers settled by ML-DSA-65 signatures"),
  "0xf8507f67": mua("Shared vault offers settled by ML-DSA-65 signatures"),
  "0x5e4d0e83": mua("Shared vault key rotation approved by ML-DSA-65 signatures"),
  // PQAgentAccount.execute(bytes,bytes,address,uint256,bytes,uint256)
  "0x1bad7a63": { kind: "agent-account", label: "Agent account", action: "Agent account transfer signed with ML-DSA-65" },
  // PQLaunchpad.commitSealedBid(bytes32,bytes32,bytes)
  "0xe735b54e": { kind: "launchpad", label: "Sealed bid", action: "Launchpad sealed bid signed with ML-DSA-65" },
  // Bonding curve token creations, post-quantum only when the creator attached an ML-DSA-65 attestation.
  "0xfa04ba8a": { kind: "token-launch", label: "Token launch", action: "Token created with an ML-DSA-65 creator signature", requireMlDsaCalldata: true },
  "0x7112aea3": { kind: "token-launch", label: "Token launch", action: "Tax token created with an ML-DSA-65 creator signature", requireMlDsaCalldata: true },
};

/** PQ Sealed Vault actions that check M-of-N ML-DSA-65 approvals at precompile 0x71. */
export const SEALED_VAULT_SELECTORS: Record<string, SelectorRule> = {
  "0xc718f961": { kind: "sealed-launch", label: "Sealed launch", action: "Sealed vault withdrawal prepared with an ML-DSA-65 signature" },
  "0xf06a5501": { kind: "sealed-launch", label: "Sealed launch", action: "Sealed vault withdrawal approved by ML-DSA-65 signatures" },
  "0x3fa3d647": { kind: "sealed-launch", label: "Sealed launch", action: "Sealed vault treasury unfrozen by ML-DSA-65 signatures" },
  "0x6151f10b": { kind: "sealed-launch", label: "Sealed launch", action: "Sealed vault reserve release approved by ML-DSA-65 signatures" },
};

export interface RpcLog {
  address: string;
  topics: string[];
  data: string;
  blockNumber: string;
  transactionHash: string;
  logIndex: string;
}

export interface RpcTx {
  hash: string;
  from: string;
  to: string | null;
  input: string;
  blockNumber: string;
}

export interface RpcReceipt {
  status: string;
  logs: RpcLog[];
}

export type RpcCall = (method: string, params: unknown[]) => Promise<unknown>;

export interface OrbitTx {
  hash: string;
  block: number;
  time: number;
  kind: OrbitKind;
  label: string;
  action: string;
  contract: string;
  contractName: string;
  from: string;
  selector: string;
  /** True when the transaction emitted the vault's duress event. */
  duress: boolean;
  url: string;
}

export interface OrbitPayload {
  chainId: number;
  network: string;
  updatedAt: string;
  scannedToBlock: number;
  total: number;
  byKind: Record<string, number>;
  sources: { address: string; name: string }[];
  transactions: OrbitTx[];
  stale: boolean;
}

/** DuressTriggered(address,uint256,address,uint256,uint256) topic, first 4 bytes. */
const TOPIC_DURESS_PREFIX = "0xb08d8436";

export function hasMlDsaCalldata(input: string): boolean {
  const words = input.slice(10).match(/.{64}/g) ?? [];
  let pk = false;
  let sig = false;
  for (const w of words) {
    const v = Number.parseInt(w, 16);
    if (v === ML_DSA_65_PUBLIC_KEY_BYTES) pk = true;
    if (v === ML_DSA_65_SIGNATURE_BYTES) sig = true;
  }
  return pk && sig;
}

export function classify(tx: RpcTx, receipt: RpcReceipt, names: Map<string, string>): Omit<OrbitTx, "time" | "url"> | null {
  if (receipt.status !== "0x1") return null;
  const selector = tx.input.slice(0, 10).toLowerCase();
  const to = (tx.to ?? "").toLowerCase();
  let contract = "";
  let rule: SelectorRule | undefined;
  const toName = names.get(to) ?? '';
  if (toName === 'PQ Sealed launcher' || toName === 'PQ Sealed vault') {
    contract = to;
    rule = SEALED_VAULT_SELECTORS[selector];
  } else if (names.has(to) && to !== SEALED_LAUNCHER_FACTORY && to !== SEALED_VAULT_FACTORY) {
    contract = to;
    rule = PQ_SELECTORS[selector];
  } else {
    // Sealed launch actions are sent to a launcher or vault created by our factories.
    const sealed = receipt.logs.find((l) => {
      const n = names.get(l.address.toLowerCase()) ?? "";
      return n === "PQ Sealed launcher" || n === "PQ Sealed vault";
    });
    if (!sealed) return null;
    contract = sealed.address.toLowerCase();
    rule = SEALED_VAULT_SELECTORS[selector];
  }
  if (!rule) return null;
  const sourceName = names.get(contract);
  if (!sourceName) return null;
  if (rule.requireMlDsaCalldata && !hasMlDsaCalldata(tx.input)) return null;
  let { kind, label } = rule;
  if (selector === "0x4f712166" && contract === SWAP_VAULT) {
    kind = "fastlane-swap";
    label = "Fast Lane swap";
  } else if (selector === "0x4f712166" && contract === FLAP_VAULT) {
    kind = "flap-buy";
    label = "Flap buy";
  }
  const action = kind === "fastlane-swap"
    ? "Swap approved by an ML-DSA-65 signature"
    : kind === "flap-buy"
      ? "Flap token buy approved by an ML-DSA-65 signature"
      : rule.action;
  const duress = receipt.logs.some((l) => l.topics[0]?.toLowerCase().startsWith(TOPIC_DURESS_PREFIX));
  return {
    hash: tx.hash.toLowerCase(),
    block: Number.parseInt(tx.blockNumber, 16),
    kind,
    label: duress ? "Fast Lane duress" : label,
    action: duress ? "Duress signature froze the vault and paid the decoy" : action,
    contract,
    contractName: sourceName,
    from: tx.from.toLowerCase(),
    selector,
    duress,
  };
}

export const ORBIT_FALLBACK_RPC_URL = "https://bnb-testnet.api.onfinality.io/public";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

type RpcRequest = (url: string, method: string, params: unknown[]) => Promise<unknown>;

const requestRpc: RpcRequest = async (url, method, params) => {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error("RPC HTTP " + res.status);
  const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
  if (json.error) throw new Error("RPC " + method + ": " + (json.error.message ?? "error"));
  return json.result;
};

const isPruned = (err: unknown) => /pruned|missing trie node|history unavailable|header not found/i.test(err instanceof Error ? err.message : String(err));

/** Publicnode is the primary free RPC. OnFinality keeps older history, with a 5,000-block log limit. */
export function createOrbitRpc(request: RpcRequest = requestRpc, delay = 400): RpcCall {
  let preferFallbackUntil = 0;
  let fallbackQueue: Promise<void> = Promise.resolve();
  // Space fallback requests to avoid the free provider's rate limit.
  const pacedFallback = async (method: string, params: unknown[]) => {
    const turn = fallbackQueue.then(async () => {
      if (delay > 0) await sleep(250);
    });
    fallbackQueue = turn.catch(() => {});
    await turn;
    return request(ORBIT_FALLBACK_RPC_URL, method, params);
  };
  const callFallback = async (method: string, params: unknown[]): Promise<unknown> => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const result = await pacedFallback(method, params);
        if (result === null || result === undefined) throw new Error("RPC fallback " + method + ": no result");
        return result;
      } catch (err) {
        lastError = err;
        if (attempt < 2)         await sleep(/429|rate|too many/i.test(String(err)) ? delay * 5 * (attempt + 1) : delay * 2 * (attempt + 1));
      }
    }
    throw lastError;
  };
  const fallback = async (method: string, params: unknown[]): Promise<unknown> => {
    if (method !== "eth_getLogs") return callFallback(method, params);
    const filter = params[0] as { fromBlock: string; toBlock: string };
    const from = Number.parseInt(filter.fromBlock, 16);
    const to = Number.parseInt(filter.toBlock, 16);
    const out: unknown[] = [];
    for (let f = from; f <= to; f += 5_000) {
      const t = Math.min(to, f + 4_999);
      const part = await callFallback(method, [{ ...filter, fromBlock: "0x" + f.toString(16), toBlock: "0x" + t.toString(16) }]);
      if (!Array.isArray(part)) throw new Error("RPC fallback eth_getLogs: invalid result");
      out.push(...part);
    }
    return out;
  };
  return async (method, params) => {
    if (method === "eth_getLogs" && Date.now() < preferFallbackUntil) return fallback(method, params);
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await request(ORBIT_RPC_URL, method, params);
        if (result === null || result === undefined) throw new Error("RPC " + method + ": no result");
        return result;
      } catch (err) {
        lastError = err;
        if (isPruned(err)) {
          if (method === "eth_getLogs") preferFallbackUntil = Date.now() + 60_000;
          break;
        }
        await sleep(delay * (attempt + 1));
      }
    }
    try {
      return await fallback(method, params);
    } catch (err) {
      const a = lastError instanceof Error ? lastError.message : String(lastError);
      const b = err instanceof Error ? err.message : String(err);
      throw new Error(a + "; " + b);
    }
  };
}

const defaultRpc = createOrbitRpc();

export interface OrbitSnapshot {
  scannedToBlock: number;
  transactions: OrbitTx[];
  sources: { address: string; name: string }[];
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

export class OrbitIndex {
  private readonly rpc: RpcCall;
  private readonly names = new Map<string, string>();
  private readonly scanned = new Map<string, number>();
  private readonly seenLogs = new Set<string>();
  private readonly checkedTx = new Set<string>();
  private readonly txs = new Map<string, OrbitTx>();
  private readonly blockTimes = new Map<number, number>();
  private scannedTo = 0;
  private snapshotTime = Date.parse('2027-01-01T00:41:06.000Z');
  private lastRefresh = 0;
  private inflight: Promise<void> | null = null;
  private lastError: string | null = null;
  private lastAttempt = 0;
  private readonly pending = new Set<string>();

  constructor(rpc: RpcCall = defaultRpc, snapshot?: OrbitSnapshot) {
    this.rpc = rpc;
    for (const s of ORBIT_SOURCES) this.names.set(s.address, s.name);
    if (snapshot) {
      for (const s of snapshot.sources) this.names.set(s.address, s.name);
      for (const a of this.names.keys()) this.scanned.set(a, Math.max(this.startOf(a), snapshot.scannedToBlock + 1));
      for (const t of snapshot.transactions) {
        this.txs.set(t.hash, t);
        this.checkedTx.add(t.hash);
      }
      this.scannedTo = snapshot.scannedToBlock;
    }
  }

  private startOf(address: string): number {
    return ORBIT_SOURCES.find((s) => s.address === address)?.fromBlock ?? SEALED_FROM;
  }

  private async logsFor(addresses: string[], from: number, to: number): Promise<RpcLog[]> {
    const starts: number[] = [];
    for (let f = from; f <= to; f += LOG_RANGE) starts.push(f);
    const parts = await mapLimit(starts, 3, async (f) => {
      const t = Math.min(to, f + LOG_RANGE - 1);
      return (await this.rpc("eth_getLogs", [{
        fromBlock: "0x" + f.toString(16),
        toBlock: "0x" + t.toString(16),
        address: addresses,
      }])) as RpcLog[];
    });
    return parts.flat();
  }

  private async refreshOnce(): Promise<void> {
    const latest = Number.parseInt((await this.rpc("eth_blockNumber", [])) as string, 16);
    // Stay a few blocks behind the head so a short reorg cannot leave a dropped transaction in orbit.
    const head = latest - 3;
    const candidates = new Set<string>();

    // Sources are grouped by their next unscanned block, and up to 10 addresses share one log query.
    const groups = new Map<number, string[]>();
    for (const a of [...this.names.keys()]) {
      const from = this.scanned.get(a) ?? this.startOf(a);
      if (from > head) continue;
      const list = groups.get(from) ?? [];
      list.push(a);
      groups.set(from, list);
    }
    const done = new Set<string>();
    while (groups.size > 0) {
      const [from, addresses] = groups.entries().next().value as [number, string[]];
      groups.delete(from);
      for (let i = 0; i < addresses.length; i += 10) {
        const chunk = addresses.slice(i, i + 10);
        const logs = await this.logsFor(chunk, from, head);
        for (const log of logs) {
          const key = log.transactionHash + ":" + log.logIndex;
          if (this.seenLogs.has(key)) continue;
          this.seenLogs.add(key);
          const emitter = log.address.toLowerCase();
          const topic = log.topics[0];
          if (
            (emitter === SEALED_LAUNCHER_FACTORY && topic === TOPIC_SEALED_LAUNCHER_CREATED) ||
            (emitter === SEALED_VAULT_FACTORY && topic === TOPIC_SEALED_VAULT_CREATED)
          ) {
            const child = "0x" + log.topics[1]!.slice(26).toLowerCase();
            if (!this.names.has(child)) {
              this.names.set(child, emitter === SEALED_LAUNCHER_FACTORY ? "PQ Sealed launcher" : "PQ Sealed vault");
              const childFrom = Math.max(SEALED_FROM, Number.parseInt(log.blockNumber, 16));
              this.scanned.set(child, childFrom);
              // Scan the new child in this same refresh so its transactions show up right away.
              if (childFrom <= head) groups.set(childFrom, [...(groups.get(childFrom) ?? []), child]);
            }
          }
          if (!this.checkedTx.has(log.transactionHash)) {
            candidates.add(log.transactionHash);
            this.pending.add(log.transactionHash);
          }
        }
        for (const a of chunk) this.scanned.set(a, head + 1);
      }
    }

    await mapLimit([...this.pending], 4, async (hash) => {
      const [tx, receipt] = await Promise.all([
        this.rpc("eth_getTransactionByHash", [hash]) as Promise<RpcTx | null>,
        this.rpc("eth_getTransactionReceipt", [hash]) as Promise<RpcReceipt | null>,
      ]);
      if (!tx || !receipt) throw new Error("RPC transaction or receipt unavailable: " + hash);
      const c = classify(tx, receipt, this.names);
      if (!c) {
        this.checkedTx.add(hash);
        this.pending.delete(hash);
        return;
      }
      let time = this.blockTimes.get(c.block);
      if (time === undefined) {
        const block = (await this.rpc("eth_getBlockByNumber", ["0x" + c.block.toString(16), false])) as { timestamp: string } | null;
        time = block ? Number.parseInt(block.timestamp, 16) : 0;
        this.blockTimes.set(c.block, time);
      }
      this.txs.set(c.hash, { ...c, time, url: ORBIT_EXPLORER + "/tx/" + c.hash });
      this.checkedTx.add(hash);
      this.pending.delete(hash);
    });

    this.scannedTo = Math.max(this.scannedTo, head);
    this.lastRefresh = Date.now();
    this.lastError = null;
  }

  async refresh(force = false): Promise<void> {
    if (!force && this.lastAttempt > 0 && Date.now() - this.lastAttempt < REFRESH_MS && this.scannedTo > 0) return;
    if (!this.inflight) {
      this.lastAttempt = Date.now();
      this.inflight = this.refreshOnce()
        .catch((err: unknown) => {
          this.lastError = err instanceof Error ? err.message : String(err);
        })
        .finally(() => {
          this.inflight = null;
        });
    }
    // The first load waits for data; later refreshes answer from cache while the scan runs.
    // Callers share one in-flight scan; incremental scans are small, so waiting is cheap.
    await this.inflight;
  }

  get error(): string | null {
    return this.lastError;
  }

  exportSnapshot(): OrbitSnapshot {
    const p = this.payload();
    return { scannedToBlock: p.scannedToBlock, transactions: p.transactions, sources: p.sources };
  }

  /** Merge saved history. Transactions are never removed. Call only when no scan is running. */
  restoreSnapshot(snapshot: OrbitSnapshot, updatedAt?: string): void {
    for (const s of snapshot.sources) {
      if (!this.names.has(s.address)) {
        this.names.set(s.address, s.name);
        this.scanned.set(s.address, snapshot.scannedToBlock + 1);
      }
    }
    if (snapshot.scannedToBlock > this.scannedTo && this.pending.size === 0) {
      for (const a of this.names.keys()) {
        this.scanned.set(a, Math.max(this.scanned.get(a) ?? this.startOf(a), snapshot.scannedToBlock + 1));
      }
      this.scannedTo = snapshot.scannedToBlock;
    }
    for (const t of snapshot.transactions) {
      if (!this.txs.has(t.hash)) this.txs.set(t.hash, t);
      this.checkedTx.add(t.hash);
    }
    const time = updatedAt ? Date.parse(updatedAt) : NaN;
    if (Number.isFinite(time)) this.snapshotTime = time;
  }

  payload(): OrbitPayload {
    const transactions = [...this.txs.values()].sort((a, b) => a.block - b.block || a.hash.localeCompare(b.hash));
    const byKind: Record<string, number> = {};
    for (const t of transactions) byKind[t.kind] = (byKind[t.kind] ?? 0) + 1;
    return {
      chainId: ORBIT_CHAIN_ID,
      network: "BSC testnet",
      updatedAt: new Date(this.lastRefresh || this.snapshotTime).toISOString(),
      scannedToBlock: this.scannedTo,
      total: transactions.length,
      byKind,
      sources: [...this.names].map(([address, name]) => ({ address, name })),
      transactions,
      stale: this.lastError !== null,
    };
  }
}


