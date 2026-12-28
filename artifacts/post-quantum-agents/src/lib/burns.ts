// What the burn tracker shows: the API's reading, or the built-in ledger when the API cannot be reached.
import { BURNS, FIXED_SUPPLY_WEI, LEDGER_SUM_WEI, formatPqa, percentOfFixedSupply, type Burn } from '@workspace/hub-protocol/burns';

export { BURNS, BURN_ADDRESS, PQA_TOKEN_ADDRESS, type Burn } from '@workspace/hub-protocol/burns';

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
}

export const ledgerView = (): BurnView => ({
  source: 'ledger-fallback', burned: formatPqa(LEDGER_SUM_WEI), net: formatPqa(FIXED_SUPPLY_WEI - LEDGER_SUM_WEI), totalSupply: formatPqa(FIXED_SUPPLY_WEI),
  percent: percentOfFixedSupply(LEDGER_SUM_WEI), matches: null, updatedAt: null, burns: BURNS,
});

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
  };
}

export async function fetchBurns(): Promise<BurnView> {
  const res = await fetch('/api/token/burns', { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return parseBurns(await res.json());
}

/** Groups the whole part of a decimal string without turning it into a float. */
export function groupDigits(decimal: string, lang: 'en' | 'tr'): string {
  const [whole, fraction] = decimal.split('.');
  const [group, point] = lang === 'tr' ? ['.', ','] : [',', '.'];
  const grouped = whole!.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  return fraction === undefined ? grouped : `${grouped}${point}${fraction}`;
}
