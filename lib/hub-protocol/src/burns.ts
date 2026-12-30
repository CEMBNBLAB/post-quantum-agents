// $PQA burn ledger and number formatting, shared by the API and the web app. BSC Mainnet. Bigint math only.

export const PQA_TOKEN_ADDRESS = '0x0dc7c94a5e0d912613682c10bb7183aecb137777';
export const BURN_ADDRESS = '0x000000000000000000000000000000000000dEaD';
export const FIXED_SUPPLY = '1000000000';
export const FIXED_SUPPLY_WEI = 1_000_000_000n * 10n ** 18n;

export interface Burn {
  index: number;
  /** For display, two decimals. */
  amount: string;
  amountExact: string;
  block: number;
  /** UTC day of the block. */
  date: string;
  tx: string;
}

/** `wei` is the exact amount of the Transfer event in that transaction; add new burns at the end. */
const LEDGER = [
  { wei: 1068230718126443805016888n, amountExact: '1068230.7181264437', block: 141849723, date: '2026-12-27', tx: '0xa789478a25e060d0205870160bb333f0c7285cd9c295092636f940bc735e3be9' },
  { wei: 1192792118544923666745852n, amountExact: '1192792.1185449236', block: 141971986, date: '2026-12-28', tx: '0xc51b12e6df261d0fb016be0a6383a3671435b8e24b2e3112e6390e9a36f163c1' },
  { wei: 686360460276665852194839n, amountExact: '686360.4602766659', block: 142257832, date: '2026-12-29', tx: '0x3d86c1a3614ab8fbcb266500e4ee006463c6c392cc506160364b2c64f578f8d2' },
];

/** `numerator / denominator` with `places` decimals, rounded half up. Neither may be negative. */
function ratio(numerator: bigint, denominator: bigint, places: number): string {
  const scaled = (numerator * 10n ** BigInt(places) * 2n + denominator) / (denominator * 2n);
  const digits = scaled.toString().padStart(places + 1, '0');
  return `${digits.slice(0, -places)}.${digits.slice(-places)}`;
}

/** An 18-decimal amount with two decimals. */
export const formatPqa = (wei: bigint) => ratio(wei, 10n ** 18n, 2);
/** Share of the fixed 1B supply, in percent with four decimals. */
export const percentOfFixedSupply = (wei: bigint) => ratio(wei * 100n, FIXED_SUPPLY_WEI, 4);

export const LEDGER_SUM_WEI = LEDGER.reduce((sum, b) => sum + b.wei, 0n);
export const BURNS: Burn[] = LEDGER.map(({ wei, ...b }, i) => ({ index: i + 1, amount: formatPqa(wei), ...b }));

// ---- Protocol revenue flywheel: PQABuybackSplitter. Not deployed until an address is configured. ----

export const FLYWHEEL_CONTRACT = 'PQABuybackSplitter';
/** The contract's starting split, and the floor its buyback share can never go under. */
export const FLYWHEEL_SPLIT = { buybackBps: 5000, devBps: 3000, relayerBps: 2000, minBuybackBps: 2500 };
export const FLYWHEEL_TIMELOCK_HOURS = 24;
export const REVENUE_SOURCES = [
  { tag: 'LAUNCHPAD', name: 'Quantum Launchpad', description: 'Planned: platform fees from token launches and curve trades.' },
  { tag: 'PQ_NFT', name: 'Post-Quantum NFTs', description: 'Planned: fees from post-quantum NFT mints and sales.' },
  { tag: 'PRO_API', name: 'Agent Studio Pro', description: 'Planned: paid Agent Studio and API plans.' },
  { tag: 'B2B_AUDIT', name: 'B2B Quantum Audits', description: 'Planned: quantum-risk audits for businesses.' },
] as const;
export type RevenueTag = (typeof REVENUE_SOURCES)[number]['tag'];

/** Raw integers as decimal strings: BNB and $PQA amounts are in wei. */
export interface FlywheelStats { epochs: string; totalBnbProcessed: string; totalBuybackBnb: string; totalPqaBurned: string }
export const ZERO_FLYWHEEL_STATS: FlywheelStats = { epochs: '0', totalBnbProcessed: '0', totalBuybackBnb: '0', totalPqaBurned: '0' };

export interface Flywheel {
  contractName: typeof FLYWHEEL_CONTRACT;
  status: 'live' | 'staged-ready';
  splitterAddress: string | null;
  split: typeof FLYWHEEL_SPLIT;
  timelockHours: number;
  burnDestination: string;
  revenueSources: ReadonlyArray<{ tag: RevenueTag; name: string; description: string }>;
  onChainStats: FlywheelStats;
}

/** A non-zero 0x address, or null. */
export const splitterAddress = (value: unknown): string | null =>
  typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value) && !/^0x0{40}$/.test(value) ? value : null;

export function flywheel(address: unknown, stats: FlywheelStats = ZERO_FLYWHEEL_STATS): Flywheel {
  const splitter = splitterAddress(address);
  return {
    contractName: FLYWHEEL_CONTRACT, status: splitter ? 'live' : 'staged-ready', splitterAddress: splitter, split: FLYWHEEL_SPLIT,
    timelockHours: FLYWHEEL_TIMELOCK_HOURS, burnDestination: BURN_ADDRESS, revenueSources: REVENUE_SOURCES, onChainStats: splitter ? stats : ZERO_FLYWHEEL_STATS,
  };
}
