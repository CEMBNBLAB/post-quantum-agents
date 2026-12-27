// What the wallet does on chain. Digests and contract calls are the website's own code.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { bytesToHex, randomBytes } from '@noble/hashes/utils.js';
import { JsonRpcProvider, Wallet, formatUnits, getAddress, hexlify, parseEther, ZeroHash } from 'ethers';
import {
  DAY, actionDigest, deploySafe, hashOfKey, parseSafe, readSafe, readToken, relayAction, relayTransfer, safeKeys,
  signSafeAction, signTokenTransfer, tokenDigest, type SafeRecord, type SafeState,
} from '../../post-quantum-agents/src/lib/onchain/safe.ts';
import { toBase64 } from './vault.ts';

declare const __API_BASE__: string;
export const API = typeof __API_BASE__ === 'string' ? __API_BASE__ : 'https://pqagents.fun';
export const EXPLORER = 'https://testnet.bscscan.com';
export const FAUCET = 'https://www.bnbchain.org/en/testnet-faucet';
export const RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
export const provider = new JsonRpcProvider(RPC, 97, { staticNetwork: true });

export const PRESET_TOKENS = [
  '0x337610d27c682E347C9cD60BD4b3b107C9d34dDd', // USDT
  '0x64544969ed7EBf5f083679233325356EbE738930', // USDC
  '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC', // USDCMock
];

export { DAY, hashOfKey, readSafe, readToken, safeKeys, type SafeRecord, type SafeState };

export const newSeed = () => bytesToHex(randomBytes(32));
export const newGasKey = () => Wallet.createRandom().privateKey;
export const gasWallet = (key: string) => new Wallet(key, provider);

export function walletRecord(secrets: Record<string, string>): SafeRecord | null {
  try {
    return secrets['safe'] ? parseSafe(secrets['safe']) : null;
  } catch {
    return null;
  }
}

export function draftRecord(funding: string, limit: string, daily: string): SafeRecord {
  const [f, l, d] = [funding, limit, daily].map((x) => parseEther(x.trim().replace(',', '.')));
  if (!(f! > 0n && l! > 0n && d! >= l!)) throw new Error('AMOUNTS');
  return { v: 1, seed: newSeed(), limit: l!.toString(), periodLimit: d!.toString(), delay: 2 * DAY, guardianKeyHash: ZeroHash, funding: f!.toString() };
}

/** Deploys the wallet contract, paid by the extension's small classical gas account. */
export async function deploy(record: SafeRecord, gasKey: string, save: (r: SafeRecord) => Promise<void>) {
  let next = record;
  if (!next.deployTx) {
    next = { ...next, deployTx: await deploySafe(gasWallet(gasKey), next) };
    await save(next);
  }
  const receipt = await provider.waitForTransaction(next.deployTx!, 1, 180_000);
  if (receipt?.status !== 1 || !receipt.contractAddress) {
    if (receipt) await save({ ...next, deployTx: undefined });
    throw new Error('DEPLOY_FAILED');
  }
  await save({ ...next, address: getAddress(receipt.contractAddress) });
}

/** `token` is null for tBNB. */
export interface Payment { to: string; amount: bigint; token: string | null }

/** A signed payment that anyone can submit, verify or check by hand. */
export interface Bundle {
  v: 1;
  kind: 'pqa-signed';
  chainId: 97;
  account: string;
  action: 'execute' | 'token';
  target?: string;
  value?: string;
  data?: string;
  token?: string;
  to?: string;
  amount?: string;
  deadline: number;
  digest: string;
  publicKey: string;
  signature: string;
}

/** Why the contract would refuse this payment, or null. */
export async function refusal(record: SafeRecord, state: SafeState, p: Payment): Promise<string | null> {
  if (state.keyHash !== hashOfKey(safeKeys(record.seed).publicKey)) return 'wrongKey';
  if (p.amount <= 0n) return 'amount';
  if (!p.token) {
    if (p.amount > state.limit) return 'overLimit';
    if (state.periodLimit && state.periodSpent + p.amount > state.periodLimit) return 'overDaily';
    return p.amount > state.balance ? 'balance' : null;
  }
  if (state.version < 3) return 'noTokens';
  const t = await readToken(provider, record.address!, p.token, state.version);
  if (!t.limit) return 'noTokenLimit';
  if (p.amount > t.limit) return 'overLimit';
  if (t.periodLimit && t.periodSpent + p.amount > t.periodLimit) return 'overDaily';
  return p.amount > t.balance ? 'balance' : null;
}

export function sign(record: SafeRecord, state: SafeState, p: Payment): Bundle {
  const account = record.address!;
  const to = getAddress(p.to);
  const common = { v: 1 as const, kind: 'pqa-signed' as const, chainId: 97 as const, account };
  if (p.token) {
    const s = signTokenTransfer(record, state, p.token, to, p.amount);
    if (!s.valid) throw new Error('BAD_SIGNATURE');
    return { ...common, action: 'token', token: p.token, to, amount: p.amount.toString(), deadline: s.deadline, digest: hexlify(tokenDigest(account, state.nonce, p.token, to, p.amount, s.deadline)), publicKey: toBase64(s.publicKey), signature: toBase64(s.signature) };
  }
  const s = signSafeAction(record, state, to, p.amount);
  if (!s.valid) throw new Error('BAD_SIGNATURE');
  return { ...common, action: 'execute', target: to, value: p.amount.toString(), data: '0x', deadline: s.deadline, digest: hexlify(actionDigest(account, state.nonce, to, p.amount, '0x', s.deadline)), publicKey: toBase64(s.publicKey), signature: toBase64(s.signature) };
}

/** Hands the bundle to the gasless relayer. Throws with the relayer's reason; then use `selfRelay` or copy it. */
export async function relay(bundle: Bundle): Promise<string> {
  const { v: _v, kind: _k, chainId: _c, digest: _d, ...body } = bundle;
  const response = await fetch(`${API}/api/relay`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const result = (await response.json().catch(() => ({}))) as { txHash?: string; reason?: string; error?: string };
  if (!result.txHash) throw new Error(result.reason ?? result.error ?? `HTTP ${response.status}`);
  return result.txHash;
}

/** Submits a signed bundle with the gas account paying. */
export async function selfRelay(bundle: Bundle, gasKey: string): Promise<string> {
  const signed = { publicKey: bytes(bundle.publicKey), signature: bytes(bundle.signature), deadline: bundle.deadline, valid: true };
  return bundle.action === 'token'
    ? relayTransfer(gasWallet(gasKey), bundle.account, { ...signed, token: bundle.token!, to: bundle.to!, amount: BigInt(bundle.amount!) })
    : relayAction(gasWallet(gasKey), bundle.account, { ...signed, target: bundle.target!, value: BigInt(bundle.value!), data: bundle.data! });
}

const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

export async function confirmTx(hash: string) {
  const receipt = await provider.waitForTransaction(hash, 1, 180_000);
  if (receipt?.status !== 1) throw new Error('TX_FAILED');
}

export function verifySignature(publicKey: string, message: string, signature: string): boolean {
  const decode = (text: string) => {
    const clean = text.replace(/\s+/g, '');
    const hex = clean.startsWith('0x') ? clean.slice(2) : clean;
    return /^[0-9a-fA-F]+$/.test(hex) && hex.length % 2 === 0 ? Uint8Array.from(hex.match(/../g)!, (b) => parseInt(b, 16)) : bytes(clean);
  };
  return ml_dsa65.verify(decode(signature), decode(message), decode(publicKey));
}

export const show = (value: bigint, decimals = 18) => formatUnits(value, decimals);
