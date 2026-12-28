// PQStockBondingCurve on BSC testnet: tokens quoted in a whitelisted test bStock. Also runs under Node.
import { AbiCoder, Contract, keccak256, type Provider, type Signer } from 'ethers';
import { parseMetadata, clean, type Params, type Token } from './curve.ts';
import { ABI, STOCK_ABI } from './stock-curve-contract.ts';

export interface StockToken extends Token {
  quoteToken: string;
  /** Fixed for this token at launch. `bnbReserve` on the token holds the quote reserve. */
  params: Params;
}
export interface QuoteState { enabled: boolean; paused: boolean; threshold: bigint; creationFee: bigint; virtualQuote: bigint }

export const stockCreationDigest = (curve: string, creator: string, quoteToken: string, name: string, symbol: string, uri: string, chainId = 97) =>
  keccak256(AbiCoder.defaultAbiCoder().encode(['uint256', 'address', 'address', 'address', 'string', 'string', 'string'], [chainId, curve, creator, quoteToken, name, symbol, uri]));

const curveAt = (curve: string, runner: Provider | Signer) => new Contract(curve, ABI, runner);
const stockAt = (token: string, runner: Provider | Signer) => new Contract(token, STOCK_ABI, runner);

export const toStockToken = (r: any, feeBps: number): StockToken => ({
  address: r.token, creator: r.creator, quoteToken: r.quoteToken, name: clean(r.name), symbol: clean(r.symbol), ...parseMetadata(r.metadataURI),
  pqVerified: r.pqVerified, graduated: r.graduated, migrated: r.migrated, createdAt: Number(r.createdAt), lastTradeAt: Number(r.lastTradeAt),
  bnbReserve: r.quoteReserve, tokensSold: r.tokensSold, volume: r.volume, trades: Number(r.trades), tax: null,
  params: { virtualBnb: r.virtualQuoteReserve, virtualTokens: r.virtualTokenReserve, target: r.graduationThreshold, feeBps },
});

/** The newest 200 stock-paired tokens, for every quote. */
export async function readStockBoard(provider: Provider, curve: string) {
  const c = curveAt(curve, provider);
  const [feeBps, count] = (await Promise.all([c.getFunction('feeBps')(), c.getFunction('getTokenCount')()])) as [bigint, bigint];
  const from = count > 200n ? count - 200n : 0n;
  const pages = await Promise.all(Array.from({ length: Math.ceil(Number(count - from) / 50) }, (_, i) => c.getFunction('getTokens')(from + BigInt(i * 50), 50)));
  return pages.flatMap((page) => [...page].map((r) => toStockToken(r, Number(feeBps))));
}

export async function readQuoteState(provider: Provider, curve: string, quoteToken: string): Promise<QuoteState> {
  const q = await curveAt(curve, provider).getFunction('getQuoteConfig')(quoteToken);
  return { enabled: q.enabled, paused: q.paused, threshold: q.graduationThreshold, creationFee: q.creationFee, virtualQuote: q.virtualQuoteReserve };
}

export async function stockQuoteBuy(provider: Provider, curve: string, token: string, amount: bigint) {
  const [tokensOut, fee, refund, graduates] = await curveAt(curve, provider).getFunction('quoteBuy')(token, amount);
  return { tokensOut: tokensOut as bigint, fee: fee as bigint, refund: refund as bigint, graduates: graduates as boolean };
}
export async function stockQuoteSell(provider: Provider, curve: string, token: string, amount: bigint) {
  const [quoteOut, fee] = await curveAt(curve, provider).getFunction('quoteSell')(token, amount);
  return { quoteOut: quoteOut as bigint, fee: fee as bigint };
}

/** Approves exactly `amount` and waits for it, unless the allowance already covers it. */
export async function approveExact(signer: Signer, token: string, spender: string, amount: bigint) {
  const erc20 = stockAt(token, signer);
  if (((await erc20.getFunction('allowance')(await signer.getAddress(), spender)) as bigint) >= amount) return;
  await (await erc20.getFunction('approve')(spender, amount)).wait();
}

export async function stockBuy(signer: Signer, curve: string, token: string, quoteToken: string, amount: bigint, min: bigint): Promise<string> {
  await approveExact(signer, quoteToken, curve, amount);
  return (await curveAt(curve, signer).getFunction('buy')(token, amount, min)).hash;
}
export async function stockSell(signer: Signer, curve: string, token: string, amount: bigint, min: bigint): Promise<string> {
  await approveExact(signer, token, curve, amount);
  return (await curveAt(curve, signer).getFunction('sell')(token, amount, min)).hash;
}
export const stockMigrate = async (signer: Signer, curve: string, token: string): Promise<string> =>
  (await curveAt(curve, signer).getFunction('migrateLiquidity')(token)).hash;

/** Approves the creation fee plus the first buy, then launches. */
export async function createStockToken(signer: Signer, curve: string, t: { quoteToken: string; name: string; symbol: string; uri: string; publicKey: Uint8Array | '0x'; signature: Uint8Array | '0x'; initial: bigint; creationFee: bigint }): Promise<string> {
  if (t.initial + t.creationFee > 0n) await approveExact(signer, t.quoteToken, curve, t.initial + t.creationFee);
  return (await curveAt(curve, signer).getFunction('createToken')(t.quoteToken, t.name, t.symbol, t.uri, t.publicKey, t.signature, t.initial, 0n)).hash;
}

export async function readStockWallet(provider: Provider, quoteToken: string, owner: string) {
  const s = stockAt(quoteToken, provider);
  const [balance, nextAt] = (await Promise.all([s.getFunction('balanceOf')(owner), s.getFunction('nextFaucetAt')(owner)])) as [bigint, bigint];
  return { balance, nextFaucetAt: Number(nextAt) };
}
export const callFaucet = async (signer: Signer, quoteToken: string): Promise<string> => (await stockAt(quoteToken, signer).getFunction('faucet')()).hash;
