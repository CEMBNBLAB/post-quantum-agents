// GET /token/burns: how much $PQA sits at the burn address, read from BSC Mainnet. Read-only; no keys, no database.
import { Router, type IRouter } from "express";
import {
  BURNS, BURN_ADDRESS, FIXED_SUPPLY, FIXED_SUPPLY_WEI, LEDGER_SUM_WEI, PQA_TOKEN_ADDRESS, ZERO_FLYWHEEL_STATS, flywheel, formatPqa,
  percentOfFixedSupply, splitterAddress, type FlywheelStats,
} from "@workspace/hub-protocol/burns";

export const BSC_RPCS = [
  "https://bsc-dataseed.binance.org",
  "https://bsc-dataseed1.defibit.io",
  "https://bsc-dataseed1.bnbchain.org",
  "https://bsc-dataseed2.binance.org",
];
const CACHE_MS = 60_000;
/** After every RPC failed, the fallback answer is reused this long so visitors do not each wait for the timeouts. */
const RETRY_MS = 10_000;

export type BurnSource = "live" | "stale-cache" | "ledger-fallback";
interface Reading { dead: bigint; supply: bigint; block: number; at: string; stats: FlywheelStats }

export interface BurnOptions {
  fetch?: typeof fetch;
  now?: () => number;
  rpcs?: string[];
  timeoutMs?: number;
  /** The deployed PQABuybackSplitter, if any. */
  splitter?: string;
}

const amount = (wei: bigint) => ({ raw: wei.toString(), formatted: formatPqa(wei) });

function report(reading: Reading | null, source: BurnSource, splitter: string | null) {
  const dead = reading?.dead ?? LEDGER_SUM_WEI;
  const supply = reading?.supply ?? FIXED_SUPPLY_WEI;
  return {
    chainId: 56,
    token: PQA_TOKEN_ADDRESS,
    burnAddress: BURN_ADDRESS,
    decimals: 18,
    deadBalance: amount(dead),
    totalSupply: amount(supply),
    fixedSupply: FIXED_SUPPLY,
    totalBurned: amount(dead),
    burnedPercentOfFixedSupply: Number(percentOfFixedSupply(dead)),
    netCirculatingSupply: amount(supply - dead),
    ledgerSum: amount(LEDGER_SUM_WEI),
    // Without a chain reading there is nothing to compare the ledger with.
    ledgerMatchesDeadBalance: reading ? reading.dead === LEDGER_SUM_WEI : null,
    source,
    updatedAt: reading?.at ?? null,
    blockNumber: reading?.block ?? null,
    burns: BURNS,
    // Zeros unless this very answer was read from the chain.
    flywheel: flywheel(splitter, source === "live" ? reading!.stats : ZERO_FLYWHEEL_STATS),
  };
}
export type BurnReport = ReturnType<typeof report>;

export function createBurnTracker({ fetch: request = fetch, now = Date.now, rpcs = BSC_RPCS, timeoutMs = 6_000, splitter = process.env.PQA_BUYBACK_SPLITTER_ADDRESS }: BurnOptions = {}) {
  const splitterAt = splitterAddress(splitter);
  let last: Reading | null = null;
  let cached: { until: number; value: BurnReport } | null = null;
  let pending: Promise<BurnReport> | null = null;

  async function call(url: string, method: string, params: unknown[] = []): Promise<bigint> {
    const res = await request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`RPC status ${res.status}`);
    const { result } = (await res.json()) as { result?: unknown };
    // "0x" is what a call to an address without code returns; it is not a zero.
    if (typeof result !== "string" || !/^0x[0-9a-fA-F]+$/.test(result)) throw new Error(`RPC gave no result for ${method}`);
    return BigInt(result);
  }

  /** The splitter's counters at the same block; zeros if any of them cannot be read. */
  async function readStats(url: string, block: string): Promise<FlywheelStats> {
    if (!splitterAt) return ZERO_FLYWHEEL_STATS;
    try {
      // buybackEpoch, totalBnbReceived, totalBuybackBnb, totalPqaBurned
      const [epochs, totalBnbProcessed, totalBuybackBnb, totalPqaBurned] = (await Promise.all(
        ["0xa686f400", "0xc1f5138a", "0x2cb8a2fa", "0x6a47fcfd"].map((data) => call(url, "eth_call", [{ to: splitterAt, data }, block])),
      )).map(String) as [string, string, string, string];
      return { epochs, totalBnbProcessed, totalBuybackBnb, totalPqaBurned };
    } catch {
      return ZERO_FLYWHEEL_STATS;
    }
  }

  async function read(url: string): Promise<Reading> {
    const [chainId, block] = await Promise.all([call(url, "eth_chainId"), call(url, "eth_blockNumber")]);
    if (chainId !== 56n) throw new Error("not BSC Mainnet");
    const ethCall = (data: string) => call(url, "eth_call", [{ to: PQA_TOKEN_ADDRESS, data }, `0x${block.toString(16)}`]);
    const [dead, supply] = await Promise.all([
      ethCall(`0x70a08231${BURN_ADDRESS.slice(2).toLowerCase().padStart(64, "0")}`),
      ethCall("0x18160ddd"),
    ]);
    if (supply === 0n || dead > supply) throw new Error("implausible reading");
    return { dead, supply, block: Number(block), at: new Date(now()).toISOString(), stats: await readStats(url, `0x${block.toString(16)}`) };
  }

  async function refresh(): Promise<BurnReport> {
    for (const url of rpcs) {
      try {
        last = await read(url);
        const value = report(last, "live", splitterAt);
        cached = { until: now() + CACHE_MS, value };
        return value;
      } catch {
        // Try the next RPC.
      }
    }
    const value = report(last, last ? "stale-cache" : "ledger-fallback", splitterAt);
    cached = { until: now() + RETRY_MS, value };
    return value;
  }

  return {
    get(): Promise<BurnReport> {
      if (cached && now() < cached.until) return Promise.resolve(cached.value);
      pending ??= refresh().finally(() => { pending = null; });
      return pending;
    },
  };
}

export function createBurnsRouter(tracker: ReturnType<typeof createBurnTracker>): IRouter {
  const router: IRouter = Router();
  router.get(["/token/burns", "/burns"], async (_req, res) => {
    res.set("Cache-Control", "no-store").json(await tracker.get());
  });
  return router;
}
