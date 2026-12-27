// Read-only check of whether an address's public key is already visible to everyone.
// A quantum computer running Shor's algorithm needs that public key to derive the private key.
import { ed25519 } from '@noble/curves/ed25519.js';

export type EvmNetworkId = 'ethereum' | 'bsc' | 'bsc-testnet' | 'robinhood';
export const EVM_NETWORKS: { id: EvmNetworkId; name: string; rpc: string }[] = [
  { id: 'ethereum', name: 'Ethereum', rpc: 'https://ethereum-rpc.publicnode.com' },
  { id: 'bsc', name: 'BNB Smart Chain', rpc: 'https://bsc-dataseed.bnbchain.org' },
  { id: 'robinhood', name: 'Robinhood Chain', rpc: 'https://rpc.mainnet.chain.robinhood.com' },
];
export const SOLANA_RPC = 'https://solana-rpc.publicnode.com';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';

export type Rpc = (url: string, method: string, params: unknown[]) => Promise<unknown>;

export const httpRpc: Rpc = async (url, method, params) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`RPC ${response.status}`);
  const body = (await response.json()) as { result?: unknown; error?: unknown };
  if (body.error || body.result === undefined) throw new Error('RPC error');
  return body.result;
};

export type NetworkStatus = 'sent' | 'delegated' | 'contract' | 'quiet' | 'unreachable';
export type Outcome =
  | 'exposed' // public key is visible
  | 'notSeen' // no exposure seen on the networks checked
  | 'contract' // EVM smart contract: depends on who controls it
  | 'program' // Solana program-derived address: no private key exists
  | 'programOwned' // Solana key-shaped address that is not a plain wallet
  | 'incomplete'; // a network could not be reached

export interface Report {
  kind: 'evm' | 'solana';
  outcome: Outcome;
  networks: { name: string; status: NetworkStatus; transactions?: number }[];
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function decodeBase58(text: string): Uint8Array | null {
  let value = 0n;
  for (const char of text) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  for (; value > 0n; value >>= 8n) bytes.unshift(Number(value & 0xffn));
  for (let i = 0; text[i] === '1'; i++) bytes.unshift(0);
  return Uint8Array.from(bytes);
}

export function detectAddress(input: string): 'evm' | 'solana' | null {
  const address = input.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(address)) return 'evm';
  if (address.length >= 32 && address.length <= 44 && decodeBase58(address)?.length === 32) return 'solana';
  return null;
}

function isOnCurve(bytes: Uint8Array): boolean {
  try {
    ed25519.Point.fromBytes(bytes, true);
    return true;
  } catch {
    return false;
  }
}

async function checkEvmNetwork(network: (typeof EVM_NETWORKS)[number], address: string, rpc: Rpc): Promise<Report['networks'][number]> {
  const { name, rpc: url } = network;
  try {
    const [code, count] = (await Promise.all([
      rpc(url, 'eth_getCode', [address, 'latest']),
      rpc(url, 'eth_getTransactionCount', [address, 'latest']),
    ])) as [string, string];
    const transactions = Number(BigInt(count));
    // EIP-7702: the owner signed a delegation, which itself reveals the public key.
    if (code.startsWith('0xef0100')) return { name, status: 'delegated', transactions };
    if (code !== '0x') return { name, status: 'contract' };
    return { name, status: transactions > 0 ? 'sent' : 'quiet', transactions };
  } catch {
    return { name, status: 'unreachable' };
  }
}

export async function checkExposure(input: string, rpc: Rpc = httpRpc, evmNetworks = EVM_NETWORKS): Promise<Report> {
  const address = input.trim();
  const kind = detectAddress(address);
  if (!kind) throw new Error('Invalid address');

  if (kind === 'evm') {
    const networks = await Promise.all(evmNetworks.map((n) => checkEvmNetwork(n, address, rpc)));
    const has = (...s: NetworkStatus[]) => networks.some((n) => s.includes(n.status));
    const outcome: Outcome = has('sent', 'delegated') ? 'exposed' : has('contract') ? 'contract' : has('unreachable') ? 'incomplete' : 'notSeen';
    return { kind, outcome, networks };
  }

  // A Solana wallet address IS its Ed25519 public key, so this needs no network at all.
  if (!isOnCurve(decodeBase58(address)!)) return { kind, outcome: 'program', networks: [] };
  try {
    const { value } = (await rpc(SOLANA_RPC, 'getAccountInfo', [address, { encoding: 'base64', dataSlice: { offset: 0, length: 0 } }])) as { value: { owner: string } | null };
    return { kind, outcome: value && value.owner !== SYSTEM_PROGRAM ? 'programOwned' : 'exposed', networks: [] };
  } catch {
    return { kind, outcome: 'exposed', networks: [] };
  }
}
