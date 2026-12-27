// What a wallet owner signs to list a wallet or one of its agents in the public registry.
// The domain differs from every contract digest, so this signature can never move money.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export const REGISTRY_KINDS = ['wallet', 'guard', 'treasury'] as const;
export type RegistryKind = (typeof REGISTRY_KINDS)[number];
/** The agent key hash of an entry that lists the wallet itself. */
export const NO_AGENT = '0x' + '0'.repeat(64);

export interface Registration {
  account: string;
  agentKeyHash: string;
  kind: RegistryKind;
  name: string;
  /** Unix seconds. */
  issuedAt: number;
}

const word = (v: bigint) => hexToBytes(v.toString(16).padStart(64, '0'));

export const registryDigest = (r: Registration) =>
  keccak_256(concatBytes(
    keccak_256(utf8ToBytes('PQA_REGISTRY_V1')), word(97n), word(BigInt(r.account)), word(BigInt(r.agentKeyHash)),
    keccak_256(utf8ToBytes(r.kind)), keccak_256(utf8ToBytes(r.name)), word(BigInt(r.issuedAt)),
  ));

export const signRegistration = (secretKey: Uint8Array, r: Registration) => ml_dsa65.sign(registryDigest(r), secretKey);

export function verifyRegistration(publicKey: Uint8Array, signature: Uint8Array, r: Registration): boolean {
  try {
    return ml_dsa65.verify(signature, registryDigest(r), publicKey);
  } catch {
    return false;
  }
}
