// BNB Quantum Risk Scanner: exposure, known post-quantum contracts and multisig owners, with one score.
// Read-only and free of browser APIs, so it also runs under Node.
import { AbiCoder, getAddress } from 'ethers';
import { EVM_NETWORKS, checkExposure, detectAddress, httpRpc, type Report, type Rpc } from './pqa/exposure.ts';

export const SCAN_NETWORKS = [
  EVM_NETWORKS.find((n) => n.id === 'bsc')!,
  { id: 'bsc-testnet' as const, name: 'BNB Smart Chain Testnet', rpc: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545' },
  ...EVM_NETWORKS.filter((n) => n.id !== 'bsc'),
];
const TESTNET_RPC = SCAN_NETWORKS[1].rpc;
const MAX_OWNERS = 20;
/** Selector of anyRecipient(). */
const ANY_RECIPIENT = '064fff5a';

export interface Published { kind: 'account' | 'circle' | 'privateCircle' | 'launchpad'; version: number; name: string }
export type Verified = Published & { safeWallet: boolean };
export interface Multisig { network: string; threshold: number; owners: { address: string; exposed: boolean | null }[] }
export interface Scan {
  address: string;
  report: Report;
  verified: Verified | null;
  multisig: Multisig | null;
  /** Null when there is not enough to judge. */
  score: number | null;
}

const coder = AbiCoder.defaultAbiCoder();

export function scoreOf(report: Report, verified: Verified | null, multisig: Multisig | null): number | null {
  // Spending from these needs ML-DSA-65. Never 100: testnet only and unaudited.
  if (verified) return verified.kind === 'account' && verified.version >= 2 ? 90 : 80;
  if (report.outcome === 'exposed') return 20;
  if (report.outcome === 'notSeen') return 60;
  if (report.outcome === 'contract' && multisig) {
    const exposed = multisig.owners.filter((o) => o.exposed).length;
    if (exposed >= multisig.threshold) return 20;
    return multisig.owners.some((o) => o.exposed === null) ? null : 60;
  }
  return null;
}

async function readMultisig(address: string, rpc: Rpc, url: string, network: string): Promise<Multisig | null> {
  try {
    const call = (data: string) => rpc(url, 'eth_call', [{ to: address, data }, 'latest']) as Promise<string>;
    // Safe-style getOwners() and getThreshold().
    const [owners, threshold] = await Promise.all([call('0xa0e67e2b'), call('0xe75235b8')]);
    const list = [...(coder.decode(['address[]'], owners)[0] as string[])];
    const needed = Number(coder.decode(['uint256'], threshold)[0]);
    if (!list.length || list.length > MAX_OWNERS || needed < 1 || needed > list.length) return null;
    return {
      network, threshold: needed,
      owners: await Promise.all(list.map(async (owner) => {
        const { outcome } = await checkExposure(owner, rpc, SCAN_NETWORKS);
        return { address: getAddress(owner), exposed: outcome === 'exposed' ? true : outcome === 'incomplete' ? null : false };
      })),
    };
  } catch {
    return null; // not a multisig of this shape
  }
}

export async function scanAddress(input: string, identify: (code: string) => Promise<Published | null>, rpc: Rpc = httpRpc): Promise<Scan> {
  const address = input.trim();
  const report = await checkExposure(address, rpc, SCAN_NETWORKS);
  let verified: Verified | null = null;
  let multisig: Multisig | null = null;
  if (detectAddress(address) === 'evm') {
    const status = (id: string) => report.networks[SCAN_NETWORKS.findIndex((n) => n.id === id)]?.status;
    if (status('bsc-testnet') === 'contract') {
      try {
        const found = await identify((await rpc(TESTNET_RPC, 'eth_getCode', [address, 'latest'])) as string);
        // The launchpad is a published contract, but not a wallet or vault to score.
        if (found && found.kind !== 'launchpad') {
          let safeWallet = false;
          if (found.kind === 'account' && found.version >= 2) {
            // anyRecipient(): a wallet can pay anyone, an agent account only its listed recipient.
            safeWallet = BigInt((await rpc(TESTNET_RPC, 'eth_call', [{ to: address, data: '0x' + ANY_RECIPIENT }, 'latest'])) as string) === 1n;
          }
          verified = { ...found, safeWallet };
        }
      } catch {
        // Unverified is the safe answer.
      }
    }
    if (!verified) {
      for (const network of SCAN_NETWORKS.slice(0, 2)) {
        if (status(network.id) === 'contract') multisig ??= await readMultisig(address, rpc, network.rpc, network.name);
      }
    }
  }
  return { address, report, verified, multisig, score: scoreOf(report, verified, multisig) };
}
