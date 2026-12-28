// What the Quantum Launchpad can quote a token in. Shared by the web app, the API and the deploy script.
// Static configuration only: whether a quote is paused is read from the stock curve on chain.

export const STOCK_SYMBOLS = ['bNVDA', 'bAAPL', 'bMSFT', 'bTSLA', 'bSPY'] as const;
export type StockSymbol = (typeof STOCK_SYMBOLS)[number];
export type QuoteSymbol = 'BNB' | StockSymbol;

/** Testnet curve settings, in whole units of the quote. The faucet gives 100 of a bStock an hour. */
export const STOCK_SETTINGS: Record<StockSymbol, { graduation: string; virtualQuote: string }> = {
  bNVDA: { graduation: '60', virtualQuote: '30' },
  bAAPL: { graduation: '50', virtualQuote: '25' },
  bMSFT: { graduation: '30', virtualQuote: '15' },
  bTSLA: { graduation: '40', virtualQuote: '20' },
  bSPY: { graduation: '20', virtualQuote: '10' },
};

export const RISK_BADGE = 'Blue-Chip · Non-Rebasing Verified';
export const MAINNET_SLOT = 'Mainnet-ready slot (not deployed)';

export interface QuotePair {
  symbol: QuoteSymbol;
  displayName: string;
  riskTier: typeof RISK_BADGE;
  /** True for BNB, the chain's own coin, which has no token address. */
  native: boolean;
  /** The test token on BSC Chapel; null for BNB and until deployed. */
  chapelTestnet: string | null;
  mainnetAddress: null;
  mainnetNote: typeof MAINNET_SLOT;
  graduationThreshold: string;
  decimals: 18;
}

export function quotePairs(chapel: Readonly<Record<StockSymbol, string | null>>): QuotePair[] {
  const pair = (symbol: QuoteSymbol, displayName: string, graduationThreshold: string, chapelTestnet: string | null): QuotePair => ({
    symbol, displayName, riskTier: RISK_BADGE, native: symbol === 'BNB', chapelTestnet, mainnetAddress: null, mainnetNote: MAINNET_SLOT, graduationThreshold, decimals: 18,
  });
  return [pair('BNB', 'BNB', '3', null), ...STOCK_SYMBOLS.map((s) => pair(s, `Mock ${s} (Testnet)`, STOCK_SETTINGS[s].graduation, chapel[s]))];
}
