// PQBondingCurve on BSC testnet: reads, trades and the creator attestation. Also runs under Node.
import { AbiCoder, Contract, Interface, JsonRpcProvider, ZeroHash, getAddress, keccak256, zeroPadValue, type Provider, type Signer } from 'ethers';
import { ABI } from './bonding-curve-contract.ts';
import { ABI as TOKEN_ABI } from './pq-token-contract.ts';
import { ABI as TAX_ABI } from './tax-token-contract.ts';
import { ABI as TRACKER_ABI } from './dividend-tracker-contract.ts';

export const TOTAL_SUPPLY = 1_000_000_000n * 10n ** 18n;
export const CURVE_SUPPLY = 800_000_000n * 10n ** 18n;
/** The public BNB seed nodes refuse eth_getLogs, so the trade feed asks this one. */
export const LOG_RPC = 'https://bsc-testnet-rpc.publicnode.com';

export interface Token {
  address: string; creator: string; name: string; symbol: string; description: string; color: Color;
  pqVerified: boolean; graduated: boolean; migrated: boolean; createdAt: number; lastTradeAt: number;
  bnbReserve: bigint; tokensSold: bigint; volume: bigint; trades: number;
  /** Null for a standard, untaxed token. */
  tax: Tax | null;
}
export interface Tax {
  tracker: string; buyBps: number; sellBps: number; maxBuyBps: number; maxSellBps: number;
  creatorBps: number; dividendBps: number; burnBps: number; lpBps: number; creatorRecipient: string; admin: string;
  minimumShare: bigint; antiFarmer: number; extraLpBnb: bigint;
}
export interface TaxConfig {
  buyTaxBps: number; sellTaxBps: number; creatorFeeRecipient: string; creatorBps: number; dividendBps: number; burnBps: number; lpBps: number;
  minimumShareBalance: bigint; antiFarmerDuration: number;
}
/** Platform cut of a taxed trade, as in the contract. */
export const TAX_PROTOCOL_BPS = 30;
export const MAX_TAX_BPS = 1000;
export interface Params { virtualBnb: bigint; virtualTokens: bigint; target: bigint; feeBps: number }

export const COLORS = ['madder', 'teal', 'ink', 'rose'] as const;
export type Color = (typeof COLORS)[number];

/** Token text comes from anyone: no control or direction-changing characters. */
export const clean = (s: string) => s.replace(/\p{C}/gu, '').trim();

/** Metadata is JSON in a data: URI, kept on chain. Nothing is ever loaded from a URL in it. */
export const metadataUri = (description: string, color: Color) => `data:application/json,${JSON.stringify({ description, color })}`;
export function parseMetadata(uri: string): { description: string; color: Color } {
  let found: { description?: unknown; color?: unknown } = {};
  const body = uri.replace(/^data:application\/json,/, '');
  for (const read of [() => body, () => decodeURIComponent(body)]) {
    try {
      found = JSON.parse(read()) ?? {};
      break;
    } catch {
      // Try the next reading; anything else is shown without a description.
    }
  }
  return {
    description: typeof found.description === 'string' ? clean(found.description).slice(0, 280) : '',
    color: COLORS.includes(found.color as Color) ? (found.color as Color) : 'madder',
  };
}

export const spotPrice = (p: Params, t: Pick<Token, 'bnbReserve' | 'tokensSold'>) =>
  Number(p.virtualBnb + t.bnbReserve) / Number(p.virtualTokens - t.tokensSold);
/** Price of one token times the whole supply, in BNB. */
export const marketCap = (p: Params, t: Pick<Token, 'bnbReserve' | 'tokensSold'>) => spotPrice(p, t) * 1e9;
/** Price along the curve after raising `raised` wei with no sells. */
export const priceAt = (p: Params, raised: bigint) => Number(p.virtualBnb + raised) ** 2 / (Number(p.virtualBnb) * Number(p.virtualTokens));
export const progress = (p: Params, t: Pick<Token, 'bnbReserve' | 'graduated'>) =>
  t.graduated ? 100 : Number((t.bnbReserve * 10_000n) / p.target) / 100;

export const creationDigest = (curve: string, creator: string, name: string, symbol: string, uri: string, chainId = 97) =>
  keccak256(AbiCoder.defaultAbiCoder().encode(['uint256', 'address', 'address', 'string', 'string', 'string'], [chainId, curve, creator, name, symbol, uri]));

/** For any link taken from token metadata: only https:// and ipfs:// pass, everything else is null. */
export function safeMetadataUrl(url: string): string | null {
  if (typeof url !== 'string' || /[\s\p{C}]/u.test(url) || !/^(https|ipfs):\/\/[^/]/i.test(url)) return null;
  try {
    const parsed = new URL(url);
    return ['https:', 'ipfs:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : null;
  } catch {
    return null;
  }
}

const toToken = (r: any): Token => ({
  address: r.token, creator: r.creator, name: clean(r.name), symbol: clean(r.symbol), ...parseMetadata(r.metadataURI),
  pqVerified: r.pqVerified, graduated: r.graduated, migrated: r.migrated, createdAt: Number(r.createdAt), lastTradeAt: Number(r.lastTradeAt),
  bnbReserve: r.bnbReserve, tokensSold: r.tokensSold, volume: r.volume, trades: Number(r.trades),
  tax: r.tax.isTaxToken ? {
    tracker: r.tax.dividendTracker, buyBps: Number(r.tax.buyTaxBps), sellBps: Number(r.tax.sellTaxBps), maxBuyBps: Number(r.tax.maxBuyTaxBps), maxSellBps: Number(r.tax.maxSellTaxBps),
    creatorBps: Number(r.tax.creatorBps), dividendBps: Number(r.tax.dividendBps), burnBps: Number(r.tax.burnBps), lpBps: Number(r.tax.lpBps),
    creatorRecipient: r.tax.creatorFeeRecipient, admin: r.tax.taxAdmin, minimumShare: r.tax.minimumShareBalance, antiFarmer: Number(r.tax.antiFarmerDuration), extraLpBnb: r.tax.extraLpBnb,
  } : null,
});

/** The newest 200 tokens and the curve's settings. */
export async function readBoard(provider: Provider, curve: string) {
  const c = new Contract(curve, ABI, provider);
  const get = (name: string, ...args: unknown[]) => c.getFunction(name)(...args);
  const [virtualBnb, virtualTokens, target, feeBps, count] = await Promise.all(
    ['virtualBnbReserve', 'virtualTokenReserve', 'graduationTarget', 'feeBps', 'getTokenCount'].map((n) => get(n))) as bigint[];
  const from = count! > 200n ? count! - 200n : 0n;
  const pages = await Promise.all(Array.from({ length: Math.ceil(Number(count! - from) / 50) }, (_, i) => get('getTokens', from + BigInt(i * 50), 50)));
  return {
    params: { virtualBnb: virtualBnb!, virtualTokens: virtualTokens!, target: target!, feeBps: Number(feeBps) } satisfies Params,
    tokens: pages.flatMap((page) => [...page].map(toToken)),
  };
}

export interface Trade { hash: string; key: string; trader: string; isBuy: boolean; bnb: bigint; tokens: bigint; time: number }

/** The latest trades in roughly the last 50,000 blocks. */
export async function readTrades(curve: string, token: string, deployBlock: number): Promise<Trade[]> {
  const logs = new JsonRpcProvider(LOG_RPC, 97, { staticNetwork: true });
  const iface = new Interface(ABI);
  const topics = [iface.getEvent('Trade')!.topicHash, zeroPadValue(getAddress(token), 32)];
  let to = await logs.getBlockNumber();
  const found = [];
  for (let i = 0; i < 5 && found.length < 15 && to >= deployBlock; i++, to -= 10_000) {
    found.unshift(...(await logs.getLogs({ address: curve, topics, fromBlock: Math.max(deployBlock, to - 9_999), toBlock: to })));
  }
  return Promise.all(found.slice(-15).reverse().map(async (log) => {
    const a = iface.parseLog(log)!.args;
    return { hash: log.transactionHash, key: `${log.transactionHash}:${log.index}`, trader: a.trader as string, isBuy: a.isBuy as boolean, bnb: a.bnbAmount as bigint, tokens: a.tokenAmount as bigint, time: (await logs.getBlock(log.blockNumber))!.timestamp };
  }));
}

/** What the creator of a tax token signs; it also fixes the tax settings. */
export const taxCreationDigest = (curve: string, creator: string, name: string, symbol: string, uri: string, c: TaxConfig, chainId = 97) =>
  keccak256(AbiCoder.defaultAbiCoder().encode(
    ['uint256', 'address', 'address', 'string', 'string', 'string', 'tuple(uint16,uint16,address,uint16,uint16,uint16,uint16,uint256,uint32)'],
    [chainId, curve, creator, name, symbol, uri, [c.buyTaxBps, c.sellTaxBps, c.creatorFeeRecipient, c.creatorBps, c.dividendBps, c.burnBps, c.lpBps, c.minimumShareBalance, c.antiFarmerDuration]],
  ));

export const createTaxToken = async (signer: Signer, curve: string, t: { name: string; symbol: string; uri: string; config: TaxConfig; publicKey: Uint8Array | '0x'; signature: Uint8Array | '0x'; value: bigint }) =>
  (await new Contract(curve, ABI, signer).getFunction('createTaxToken')(t.name, t.symbol, t.uri, t.config, t.publicKey === '0x' ? ZeroHash : keccak256(t.publicKey), t.publicKey, t.signature, { value: t.value })).hash as string;

export interface Rewards {
  claimable: bigint; locked: bigint; withdrawn: bigint; distributed: bigint; eligibleAt: number;
  /** Creator fees from curve trades, and from PancakeSwap trades. */
  creatorOnCurve: bigint; creatorOnToken: bigint;
}

export async function readRewards(provider: Provider, curve: string, token: string, tracker: string, user: string | null): Promise<Rewards> {
  const t = new Contract(tracker, TRACKER_ABI, provider);
  const of = (name: string, ...args: unknown[]) => t.getFunction(name)(...args) as Promise<bigint>;
  const mine = (read: () => Promise<bigint>) => (user ? read() : Promise.resolve(0n));
  const [claimable, locked, withdrawn, distributed, eligibleAt, creatorOnCurve, creatorOnToken] = await Promise.all([
    mine(() => of('claimableDividendOf', user)), mine(() => of('lockedDividendOf', user)), mine(() => of('withdrawnDividendOf', user)),
    of('totalDividendsDistributed'), mine(() => of('eligibleAt', user)),
    mine(() => new Contract(curve, ABI, provider).getFunction('creatorAccruedFees')(user)),
    mine(() => new Contract(token, TAX_ABI, provider).getFunction('claimableCreatorFees')(user)),
  ]);
  return { claimable, locked, withdrawn, distributed, eligibleAt: Number(eligibleAt), creatorOnCurve, creatorOnToken };
}

/** Fees waiting for a recipient that is a contract, such as a Mua vault: it cannot claim, so anyone may send them. */
export async function readVaultFees(provider: Provider, curve: string, token: string, recipient: string) {
  const [code, onCurve, onToken] = await Promise.all([
    provider.getCode(recipient),
    new Contract(curve, ABI, provider).getFunction('creatorAccruedFees')(recipient) as Promise<bigint>,
    new Contract(token, TAX_ABI, provider).getFunction('claimableCreatorFees')(recipient) as Promise<bigint>,
  ]);
  return code === '0x' ? { onCurve: 0n, onToken: 0n } : { onCurve, onToken };
}
export const sendCreatorFees = async (signer: Signer, source: string, isCurve: boolean, recipient: string): Promise<string> =>
  (await new Contract(source, isCurve ? ABI : TAX_ABI, signer).getFunction('claimCreatorFeesFor')(recipient)).hash;

export const claimDividend = async (signer: Signer, tracker: string): Promise<string> =>
  (await new Contract(tracker, TRACKER_ABI, signer).getFunction('claimDividend')()).hash;
/** `source` is the curve or the tax token: each holds the fees of its own trades. */
export const claimCreatorFees = async (signer: Signer, source: string, isCurve: boolean): Promise<string> =>
  (await new Contract(source, isCurve ? ABI : TAX_ABI, signer).getFunction('claimCreatorFees')()).hash;

export const lowerTax = async (signer: Signer, token: string, buyBps: number, sellBps: number): Promise<string> =>
  (await new Contract(token, TAX_ABI, signer).getFunction('lowerTax')(buyBps, sellBps)).hash;
export const renounceTax = async (signer: Signer, token: string): Promise<string> =>
  (await new Contract(token, TAX_ABI, signer).getFunction('renounceTax')()).hash;

export async function quoteBuy(provider: Provider, curve: string, token: string, value: bigint) {
  const [tokensOut, fee, refund, graduates] = await new Contract(curve, ABI, provider).getFunction('quoteBuy')(token, value);
  return { tokensOut: tokensOut as bigint, fee: fee as bigint, refund: refund as bigint, graduates: graduates as boolean };
}
export async function quoteSell(provider: Provider, curve: string, token: string, amount: bigint) {
  const [bnbOut, fee] = await new Contract(curve, ABI, provider).getFunction('quoteSell')(token, amount);
  return { bnbOut: bnbOut as bigint, fee: fee as bigint };
}
export const tokenBalance = async (provider: Provider, token: string, owner: string): Promise<bigint> =>
  new Contract(token, TOKEN_ABI, provider).getFunction('balanceOf')(owner);

export const withSlippage = (amount: bigint, percent: number) => (amount * BigInt(10_000 - Math.round(percent * 100))) / 10_000n;

export const buy = async (signer: Signer, curve: string, token: string, value: bigint, min: bigint): Promise<string> =>
  (await new Contract(curve, ABI, signer).getFunction('buy')(token, min, { value })).hash;

/** Approves exactly `amount` first, if needed. */
export async function sell(signer: Signer, curve: string, token: string, amount: bigint, min: bigint): Promise<string> {
  const erc20 = new Contract(token, TOKEN_ABI, signer);
  if (((await erc20.getFunction('allowance')(await signer.getAddress(), curve)) as bigint) < amount) {
    await (await erc20.getFunction('approve')(curve, amount)).wait();
  }
  return (await new Contract(curve, ABI, signer).getFunction('sell')(token, amount, min)).hash;
}

export const createToken = async (signer: Signer, curve: string, t: { name: string; symbol: string; uri: string; publicKey: Uint8Array | '0x'; signature: Uint8Array | '0x'; min: bigint; value: bigint }) =>
  (await new Contract(curve, ABI, signer).getFunction('createToken')(t.name, t.symbol, t.uri, t.publicKey, t.signature, t.min, { value: t.value })).hash as string;

export const migrate = async (signer: Signer, curve: string, token: string): Promise<string> =>
  (await new Contract(curve, ABI, signer).getFunction('migrateLiquidity')(token)).hash;
