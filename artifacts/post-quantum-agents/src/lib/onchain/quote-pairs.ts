// The Quote Pair Registry as the web app sees it: the shared configuration with this build's testnet addresses.
import { quotePairs, type QuoteSymbol } from '@workspace/hub-protocol/quote-pairs';
import { STOCK_CURVE } from './stock-curve-deployment.ts';

export {
  MAINNET_BSTOCK_CONFIG, MAINNET_SLOT, MAINNET_STOCK_SYMBOLS, MAINNET_TICKERS, RISK_BADGE, mainnetQuoteConfig,
  type MainnetBstockQuote, type MainnetOverrides, type MainnetQuoteConfig, type MainnetQuoteSymbol, type MainnetStockSymbol,
  type QuotePair, type QuoteSymbol,
} from '@workspace/hub-protocol/quote-pairs';
export const QUOTE_PAIRS = quotePairs(STOCK_CURVE.quotes);
/** The pair named in a link, or BNB. */
export const quotePair = (symbol: string | null | undefined) => QUOTE_PAIRS.find((p) => p.symbol === symbol) ?? QUOTE_PAIRS[0]!;
