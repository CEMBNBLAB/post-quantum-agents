// The bStock-paired part of /profile: which tokens belong on it, their quote pair and their trade link.
import { MAINNET_TICKERS, type QuoteSymbol } from '@workspace/hub-protocol/quote-pairs';
import type { Token } from './onchain/curve.ts';
import type { StockToken } from './onchain/stock-curve.ts';
import type { Profile, Position } from './profile-data.ts';

export type Quotes = Readonly<Record<string, string | null>>;

/** `bNVDA` and so on, or null for a quote token this build does not list. */
export const quoteSymbolOf = (quoteToken: string, quotes: Quotes): string | null =>
  Object.entries(quotes).find(([, address]) => address?.toLowerCase() === quoteToken.toLowerCase())?.[0] ?? null;

/** A stock token needs its quote in the link: without it the launchpad opens the BNB board. */
export const tradeLink = (token: string, quote?: string) => (quote ? `/launchpad?quote=${quote}&token=${token}` : `/launchpad?token=${token}`);
export const pairLabel = (quote?: string) => quote ?? 'BNB';
/** The mainnet ticker a testnet bStock stands in for; null for BNB and anything unlisted. */
export const mainnetTarget = (quote?: string) => (quote && quote !== 'BNB' && Object.hasOwn(MAINNET_TICKERS, quote) ? MAINNET_TICKERS[quote as QuoteSymbol].mainnetSymbol : null);

export interface StockProfile { positions: Position[]; missing: number }

/** Keeps the stock tokens `address` launched or holds. */
export async function stockPositions(tokens: StockToken[], address: string, quotes: Quotes, balanceOf: (token: string) => Promise<bigint>): Promise<StockProfile> {
  const me = address.toLowerCase();
  let missing = 0;
  const found: (Position | null)[] = [];
  // A few at a time, so a public RPC is not flooded.
  for (let i = 0; i < tokens.length; i += 8) {
    found.push(...await Promise.all(tokens.slice(i, i + 8).map(async (token) => {
      const quote = quoteSymbolOf(token.quoteToken, quotes);
      // The launchpad cannot open a token whose quote it does not list.
      if (!quote) return null;
      let balance = 0n;
      try {
        balance = await balanceOf(token.address);
      } catch {
        missing++;
      }
      const launched = token.creator.toLowerCase() === me;
      return launched || balance > 0n ? { token: token as Token, balance, rewards: null, launched, quote } : null;
    })));
  }
  return { positions: found.filter((p): p is NonNullable<typeof p> => !!p), missing };
}

/** BNB positions first, unchanged; stock positions after them. Either side may be absent. */
export function mergeProfile(bnb: Profile, stock: StockProfile | undefined): Profile {
  return stock ? { ...bnb, positions: [...bnb.positions, ...stock.positions] } : bnb;
}
