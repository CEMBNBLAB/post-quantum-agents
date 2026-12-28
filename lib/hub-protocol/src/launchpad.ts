// What a founder signs to list a launch proposal. The domain differs from every contract digest,
// so this signature can never move money. The digest is also the proposal's launch ID.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export const LAUNCH_NETWORKS = ['testnet', 'mainnet'] as const;
/** How bids are sealed today. FHE is not used yet. */
export const SEALING_POLICY = 'PQA_SEALED_COMMIT_REVEAL_V1';

export interface LaunchManifest {
  name: string;
  symbol: string;
  network: (typeof LAUNCH_NETWORKS)[number];
  /** The Mua vault that would receive the raise, or empty if not yet created. */
  treasury: string;
  threshold: number;
  members: number;
  softCapWei: string;
  hardCapWei: string;
  maxPerWalletWei: string;
  /** Unix seconds. */
  startTime: number;
  endTime: number;
  /** The most a post-launch payout agent may spend in 30 days. */
  agentCapWei: string;
  issuedAt: number;
}

const WEI = /^[1-9][0-9]{0,26}$/;
// Printable text only: no control or direction-changing characters in a public list.
const text = (s: string, max: number) => s === s.trim() && s.length >= 1 && s.length <= max && !/\p{C}/u.test(s);

/** Returns what is wrong with a manifest, or null. */
export function manifestError(m: LaunchManifest): 'name' | 'symbol' | 'network' | 'treasury' | 'threshold' | 'caps' | 'window' | 'agent' | null {
  if (!text(m.name, 40)) return 'name';
  if (!/^[A-Z0-9]{2,10}$/.test(m.symbol)) return 'symbol';
  if (!LAUNCH_NETWORKS.includes(m.network)) return 'network';
  // Empty while no vault exists yet; otherwise a real address.
  if (m.treasury !== '' && (!/^0x[0-9a-f]{40}$/.test(m.treasury) || /^0x0{40}$/.test(m.treasury))) return 'treasury';
  if (![m.threshold, m.members].every(Number.isInteger) || m.threshold < 2 || m.members > 5 || m.threshold > m.members) return 'threshold';
  if (![m.softCapWei, m.hardCapWei, m.maxPerWalletWei].every((x) => WEI.test(x))
    || BigInt(m.softCapWei) > BigInt(m.hardCapWei) || BigInt(m.maxPerWalletWei) > BigInt(m.hardCapWei)) return 'caps';
  if (![m.startTime, m.endTime, m.issuedAt].every((x) => Number.isInteger(x) && x > 0 && x < 2 ** 40)
    || m.endTime <= m.startTime || m.endTime - m.startTime > 90 * 86400) return 'window';
  if (!WEI.test(m.agentCapWei)) return 'agent';
  return null;
}

export const manifestDigest = (m: LaunchManifest) =>
  keccak_256(concatBytes(
    keccak_256(utf8ToBytes('PQA_LAUNCH_MANIFEST_V1')),
    utf8ToBytes(JSON.stringify([
      m.name, m.symbol, m.network, m.treasury, m.threshold, m.members, m.softCapWei, m.hardCapWei, m.maxPerWalletWei,
      m.startTime, m.endTime, m.agentCapWei, m.issuedAt, SEALING_POLICY,
    ])),
  ));

export const manifestId = (m: LaunchManifest) => `0x${bytesToHex(manifestDigest(m))}`;
export const signManifest = (secretKey: Uint8Array, m: LaunchManifest) => ml_dsa65.sign(manifestDigest(m), secretKey);

export function verifyManifest(publicKey: Uint8Array, signature: Uint8Array, m: LaunchManifest): boolean {
  try {
    return publicKey.length === 1952 && signature.length === 3309 && ml_dsa65.verify(signature, manifestDigest(m), publicKey);
  } catch {
    return false;
  }
}
