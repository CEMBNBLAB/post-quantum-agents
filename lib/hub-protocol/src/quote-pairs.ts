// What the Quantum Launchpad can quote a token in. Shared by the web app, the API and the deploy script.
// Static configuration only: whether a quote is paused is read from the stock curve on chain.

export const STOCK_SYMBOLS = ['bNVDA', 'bAAPL', 'bMSFT', 'bTSLA', 'bSPY'] as const;
export type StockSymbol = (typeof STOCK_SYMBOLS)[number];
export type QuoteSymbol = 'BNB' | StockSymbol;

/** The BNB Chain mainnet bStocks each testnet mock stands in for. None of this is live on mainnet here. */
export const MAINNET_STOCK_SYMBOLS = ['NVDAB', 'AAPLB', 'MSFTB', 'TSLAB', 'SPYB'] as const;
export type MainnetStockSymbol = (typeof MAINNET_STOCK_SYMBOLS)[number];
export type MainnetQuoteSymbol = 'BNB' | MainnetStockSymbol;

export const MAINNET_TICKERS: Record<QuoteSymbol, { mainnetSymbol: MainnetQuoteSymbol; underlying: string }> = {
  BNB: { mainnetSymbol: 'BNB', underlying: 'BNB' },
  bNVDA: { mainnetSymbol: 'NVDAB', underlying: 'NVIDIA' },
  bAAPL: { mainnetSymbol: 'AAPLB', underlying: 'Apple' },
  bMSFT: { mainnetSymbol: 'MSFTB', underlying: 'Microsoft' },
  bTSLA: { mainnetSymbol: 'TSLAB', underlying: 'Tesla' },
  bSPY: { mainnetSymbol: 'SPYB', underlying: 'S&P 500' },
};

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
  mainnetSymbol: MainnetQuoteSymbol;
  underlying: string;
  /** The network this entry describes; see `mainnetQuoteConfig` for mainnet. */
  network: 'bsc-chapel-testnet';
}

export function quotePairs(chapel: Readonly<Record<StockSymbol, string | null>>): QuotePair[] {
  const pair = (symbol: QuoteSymbol, displayName: string, graduationThreshold: string, chapelTestnet: string | null): QuotePair => ({
    symbol, displayName, riskTier: RISK_BADGE, native: symbol === 'BNB', chapelTestnet, mainnetAddress: null, mainnetNote: MAINNET_SLOT, graduationThreshold, decimals: 18, ...MAINNET_TICKERS[symbol], network: 'bsc-chapel-testnet',
  });
  return [pair('BNB', 'BNB', '3', null), ...STOCK_SYMBOLS.map((s) => pair(s, `Mock ${s} (Testnet)`, STOCK_SETTINGS[s].graduation, chapel[s]))];
}

export interface MainnetBstockQuote {
  mainnetSymbol: MainnetStockSymbol;
  testnetSymbol: StockSymbol;
  underlying: string;
  address: string | null;
  decimals: 18;
  graduationThreshold: string;
  virtualQuoteReserve: string;
  status: 'pending-mainnet-deployment' | 'configured';
}

export interface MainnetQuoteConfig {
  chainId: 56;
  network: 'bsc-mainnet';
  /** True only once the curve and all five token addresses are configured. */
  deployed: boolean;
  stockCurve: string | null;
  quotes: Record<MainnetStockSymbol, MainnetBstockQuote>;
}

export interface MainnetOverrides {
  stockCurve?: string | null;
  quotes?: Partial<Record<MainnetStockSymbol, Partial<Pick<MainnetBstockQuote, 'address' | 'graduationThreshold' | 'virtualQuoteReserve'>>>>;
}

/** The mainnet target registry. The curve settings are copies of the testnet ones until mainnet values are chosen. */
export function mainnetQuoteConfig(overrides: MainnetOverrides = {}): MainnetQuoteConfig {
  const checked = (address: string | null | undefined) => {
    if (address == null) return null;
    if (!/^0x[0-9a-fA-F]{40}$/.test(address) || /^0x0{40}$/.test(address)) throw new Error(`Not a contract address: ${address}`);
    return address;
  };
  const quotes = Object.fromEntries(STOCK_SYMBOLS.map((testnetSymbol) => {
    const { underlying } = MAINNET_TICKERS[testnetSymbol];
    const mainnetSymbol = MAINNET_TICKERS[testnetSymbol].mainnetSymbol as MainnetStockSymbol;
    const set = overrides.quotes?.[mainnetSymbol];
    const address = checked(set?.address);
    return [mainnetSymbol, {
      mainnetSymbol, testnetSymbol, underlying, address, decimals: 18,
      graduationThreshold: set?.graduationThreshold ?? STOCK_SETTINGS[testnetSymbol].graduation,
      virtualQuoteReserve: set?.virtualQuoteReserve ?? STOCK_SETTINGS[testnetSymbol].virtualQuote,
      status: address ? 'configured' : 'pending-mainnet-deployment',
    } satisfies MainnetBstockQuote];
  })) as Record<MainnetStockSymbol, MainnetBstockQuote>;
  const stockCurve = checked(overrides.stockCurve);
  return { chainId: 56, network: 'bsc-mainnet', deployed: stockCurve !== null && Object.values(quotes).every((q) => q.address), stockCurve, quotes };
}

export const MAINNET_BSTOCK_CONFIG = mainnetQuoteConfig();
