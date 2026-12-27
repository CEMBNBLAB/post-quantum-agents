// Which requests of a web page the wallet answers, and how. Pure, so it is tested.
export const CHAIN_HEX = '0x61';

/** Reads that are passed to BSC Testnet unchanged. */
export const READ_METHODS = [
  'eth_blockNumber', 'eth_getBalance', 'eth_call', 'eth_getCode', 'eth_getTransactionReceipt', 'eth_getTransactionByHash',
  'eth_gasPrice', 'eth_estimateGas', 'eth_getBlockByNumber', 'eth_getLogs', 'eth_getTransactionCount',
];

export class ProviderError extends Error {
  code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}
export const rejected = () => new ProviderError(4001, 'The user rejected the request.');
export const unauthorized = () => new ProviderError(4100, 'Connect the wallet first (eth_requestAccounts).');
const unsupported = (why: string) => new ProviderError(4200, why);

export interface PageTx { to: string; value: string; token: boolean }

const word = (data: string, i: number) => data.slice(10 + i * 64, 74 + i * 64);

/**
 * Turns eth_sendTransaction into a payment the wallet contract can make: tBNB without calldata, or a
 * BEP-20 `transfer`. Anything else is refused; the contract has no way to do it.
 */
export function parseTransaction(params: unknown, from: string): PageTx & { recipient: string; amount: bigint } {
  const tx = (Array.isArray(params) ? params[0] : null) as { from?: string; to?: string; value?: string; data?: string; input?: string } | null;
  const address = /^0x[0-9a-fA-F]{40}$/;
  if (!tx || !tx.to || !address.test(tx.to)) throw unsupported('This wallet cannot deploy contracts.');
  if (tx.from && tx.from.toLowerCase() !== from.toLowerCase()) throw unauthorized();
  const data = (tx.data ?? tx.input ?? '0x').toLowerCase();
  const value = tx.value ? BigInt(tx.value) : 0n;
  if (data === '0x' || data === '') return { to: tx.to, value: value.toString(), token: false, recipient: tx.to, amount: value };
  if (value === 0n && data.length === 138 && data.startsWith('0xa9059cbb') && /^0{24}/.test(word(data, 0))) {
    return { to: tx.to, value: '0', token: true, recipient: '0x' + word(data, 0).slice(24), amount: BigInt('0x' + word(data, 1)) };
  }
  throw unsupported('This post-quantum wallet only sends tBNB and BEP-20 transfers. It cannot approve or call contracts.');
}

export function notSupported(method: string) {
  return unsupported(/sign/i.test(method)
    ? 'A post-quantum contract wallet cannot produce the ECDSA signatures that personal_sign and typed data need.'
    : `${method} is not supported.`);
}
