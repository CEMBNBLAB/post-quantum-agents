// BNB Chain networks and whether they have the BEP-736 precompiles. The table is a snapshot; ask the chain
// with probePqPrecompile before relying on it.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { encodeMlDsa65PrecompileInput, isPrecompileSuccess, MLDSA65_PRECOMPILE } from './verify.ts';

export const STATUS_CHECKED_ON = '2026-12-27';

/** `active`: live. `pending`: the Hooke hard fork has not happened there. `unavailable`: no precompile. */
export type PqStatus = 'active' | 'pending' | 'unavailable';

export interface BnbNetwork {
  /** Shaped like a viem chain, so it can be passed to createPublicClient. */
  id: number;
  name: string;
  nativeCurrency: { name: string; symbol: string; decimals: number };
  rpcUrls: { default: { http: readonly string[] } };
  blockExplorers: { default: { name: string; url: string } };
  testnet: boolean;
  pq: { status: PqStatus; note: string };
}

const network = (id: number, name: string, symbol: string, rpc: string, explorer: string, testnet: boolean, status: PqStatus, note: string): BnbNetwork => ({
  id, name, testnet, pq: { status, note },
  nativeCurrency: { name: symbol, symbol, decimals: 18 },
  rpcUrls: { default: { http: [rpc] } },
  blockExplorers: { default: { name: testnet ? 'BscScan Testnet' : 'BscScan', url: explorer } },
});

export const bscTestnet = network(97, 'BNB Smart Chain Testnet', 'tBNB', 'https://data-seed-prebsc-1-s1.bnbchain.org:8545', 'https://testnet.bscscan.com', true,
  'active', 'Hooke active since 21 December 2026, 06:30 UTC.');
export const bsc = network(56, 'BNB Smart Chain', 'BNB', 'https://bsc-dataseed.bnbchain.org', 'https://bscscan.com', false,
  'pending', 'Hooke not active. No confirmed date: BNB Chain docs target mid to late January 2027, its PQC tracker says TBD.');
export const opBnbTestnet = network(5611, 'opBNB Testnet', 'tBNB', 'https://opbnb-testnet-rpc.bnbchain.org', 'https://testnet.opbnbscan.com', true,
  'unavailable', 'No post-quantum precompile.');
export const opBnb = network(204, 'opBNB', 'BNB', 'https://opbnb-mainnet-rpc.bnbchain.org', 'https://opbnbscan.com', false,
  'unavailable', 'No post-quantum precompile.');

export const BNB_NETWORKS: readonly BnbNetwork[] = [bscTestnet, bsc, opBnbTestnet, opBnb];
export const getBnbNetwork = (chainId: number) => BNB_NETWORKS.find((n) => n.id === chainId);

/** A viem client or an EIP-1193 provider. */
export interface RpcClient { request(args: any): Promise<unknown> }

export type ProbeResult =
  | { supported: true; chainId: number }
  | { supported: false; chainId: number; reason: 'wrong_chain' | 'no_precompile' | 'accepts_bad_signature' | 'rpc_error' };

let vector: { good: `0x${string}`; bad: `0x${string}` } | undefined;

/** A fixed, deterministic signature over a fixed message, and the same with one bit changed. */
export function probeVector() {
  if (!vector) {
    const keys = ml_dsa65.keygen(new Uint8Array(32).fill(1));
    const message = new Uint8Array(32).fill(2);
    const signature = ml_dsa65.sign(message, keys.secretKey, { extraEntropy: false });
    const tampered = signature.slice();
    tampered[0]! ^= 1;
    vector = {
      good: encodeMlDsa65PrecompileInput(keys.publicKey, message, signature),
      bad: encodeMlDsa65PrecompileInput(keys.publicKey, message, tampered),
    };
  }
  return vector;
}

/**
 * Asks the chain: 0x71 must accept a known-good signature and reject a tampered one. Anything else,
 * including an RPC error or a client on another chain, reports unsupported.
 */
export async function probePqPrecompile(client: RpcClient, chainId: number): Promise<ProbeResult> {
  const no = (reason: Extract<ProbeResult, { supported: false }>['reason']): ProbeResult => ({ supported: false, chainId, reason });
  try {
    if (Number(await client.request({ method: 'eth_chainId' })) !== chainId) return no('wrong_chain');
    const { good, bad } = probeVector();
    const call = (data: string) => client.request({ method: 'eth_call', params: [{ to: MLDSA65_PRECOMPILE, data }, 'latest'] });
    if (!isPrecompileSuccess(await call(good))) return no('no_precompile');
    if ((await call(bad)) !== `0x${'0'.repeat(64)}`) return no('accepts_bad_signature');
    return { supported: true, chainId };
  } catch {
    return no('rpc_error');
  }
}
