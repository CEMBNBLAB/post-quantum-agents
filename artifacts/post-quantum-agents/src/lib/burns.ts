// What the burn tracker shows: the API's reading, or the built-in ledger when the API cannot be reached.
import {
  BURNS, FIXED_SUPPLY_WEI, FLYWHEEL_SPLIT, LEDGER_SUM_WEI, ZERO_FLYWHEEL_STATS, flywheel, formatPqa, percentOfFixedSupply, splitterAddress,
  type Burn, type Flywheel, type FlywheelStats,
} from '@workspace/hub-protocol/burns';

export { BURNS, BURN_ADDRESS, PQA_TOKEN_ADDRESS, REVENUE_SOURCES, type Burn, type Flywheel, type RevenueTag } from '@workspace/hub-protocol/burns';

export interface BurnView {
  source: 'live' | 'stale-cache' | 'ledger-fallback';
  /** Decimal strings with two places. */
  burned: string;
  net: string;
  totalSupply: string;
  percent: string;
  matches: boolean | null;
  updatedAt: string | null;
  burns: Burn[];
  flywheel: Flywheel;
}

export const ledgerView = (): BurnView => ({
  source: 'ledger-fallback', burned: formatPqa(LEDGER_SUM_WEI), net: formatPqa(FIXED_SUPPLY_WEI - LEDGER_SUM_WEI), totalSupply: formatPqa(FIXED_SUPPLY_WEI),
  percent: percentOfFixedSupply(LEDGER_SUM_WEI), matches: null, updatedAt: null, burns: BURNS, flywheel: flywheel(null),
});

/** Anything missing or malformed counts as staged, or as zero. The fixed texts always come from this build. */
export function parseFlywheel(body: any): Flywheel {
  const address = splitterAddress(body?.splitterAddress);
  if (body?.status !== 'live' || !address) return flywheel(null);
  const keys = Object.keys(ZERO_FLYWHEEL_STATS) as (keyof FlywheelStats)[];
  const stats = body.onChainStats;
  const ok = keys.every((k) => typeof stats?.[k] === 'string' && /^\d{1,78}$/.test(stats[k]));
  const parsed = flywheel(address, ok ? (Object.fromEntries(keys.map((k) => [k, stats[k]])) as unknown as FlywheelStats) : ZERO_FLYWHEEL_STATS);
  const { buybackBps: b, devBps: d, relayerBps: r } = body.split ?? {};
  const split = [b, d, r].every((n) => Number.isInteger(n) && n >= 0) && b >= FLYWHEEL_SPLIT.minBuybackBps && b + d + r === 10_000;
  return split ? { ...parsed, split: { ...FLYWHEEL_SPLIT, buybackBps: b, devBps: d, relayerBps: r } } : parsed;
}

/** An 18-decimal integer string as a decimal with `places` digits, rounded down. */
export function fromWei(wei: string, places: number): string {
  const digits = wei.padStart(19, '0');
  return `${digits.slice(0, -18)}.${digits.slice(-18, places - 18)}`;
}

/** Throws unless the answer has the shape and numbers this page relies on. */
export function parseBurns(body: any): BurnView {
  const wei = (v: any) => {
    if (typeof v?.raw !== 'string' || !/^\d+$/.test(v.raw)) throw new Error('bad burn report');
    return BigInt(v.raw);
  };
  const [dead, supply] = [wei(body?.totalBurned), wei(body?.totalSupply)];
  if (body.chainId !== 56 || dead > supply || !['live', 'stale-cache', 'ledger-fallback'].includes(body.source) || !Array.isArray(body.burns)) throw new Error('bad burn report');
  // Ledger rows become links, so only well-formed ones are taken.
  const burns: Burn[] = body.burns.filter((b: any) => /^0x[0-9a-fA-F]{64}$/.test(b?.tx) && typeof b.amount === 'string' && Number.isInteger(b.block) && Number.isInteger(b.index) && typeof b.date === 'string');
  return {
    source: body.source, burned: formatPqa(dead), net: formatPqa(supply - dead), totalSupply: formatPqa(supply), percent: percentOfFixedSupply(dead),
    matches: typeof body.ledgerMatchesDeadBalance === 'boolean' ? body.ledgerMatchesDeadBalance : null,
    updatedAt: typeof body.updatedAt === 'string' ? body.updatedAt : null,
    burns: burns.length >= BURNS.length ? burns : BURNS,
    flywheel: parseFlywheel(body.flywheel),
  };
}

export async function fetchBurns(): Promise<BurnView> {
  const res = await fetch('/api/token/burns', { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return parseBurns(await res.json());
}

/** Groups the whole part of a decimal string without turning it into a float. */
export function groupDigits(decimal: string, lang: 'en' | 'tr' | 'zh'): string {
  const [whole, fraction] = decimal.split('.');
  const [group, point] = lang === 'tr' ? ['.', ','] : [',', '.'];
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return fraction === undefined ? grouped : `${grouped}${point}${fraction}`;
}
