// A Mua circle's shared vault (PQAgentCircle) on BSC testnet.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { Contract, ContractFactory, type Provider, type Signer } from 'ethers';
import { fromBase64 } from '@workspace/hub-protocol';
import { keyHash } from '@workspace/hub-protocol/circle';
import { ABI, BYTECODE, RUNTIME } from './circle-contract.ts';
import { RUNTIME_V1 } from './circle-contract-v1.ts';
import { RUNTIME_V2 as CIRCLE_V2 } from './circle-contract-v2.ts';

export const memberKeys = (seed: string) => ml_dsa65.keygen(hexToBytes(seed));

export async function deployVault(signer: Signer, publicKeys: string[], threshold: number, funding: bigint): Promise<string> {
  const factory = new ContractFactory(ABI, BYTECODE, signer);
  const contract = await factory.deploy(publicKeys.map((k) => keyHash(fromBase64(k))), threshold, { value: funding });
  return contract.deploymentTransaction()!.hash;
}

/**
 * Reads a vault and checks it against the circle. The server only tells us an address, so nothing is
 * trusted until the chain shows this exact contract with these members and this threshold.
 */
export async function readVault(provider: Provider, address: string, publicKeys: string[], threshold: number) {
  const code = await provider.getCode(address);
  if (code !== RUNTIME && code !== CIRCLE_V2 && code !== RUNTIME_V1) return { genuine: false as const };
  const vault = new Contract(address, ABI, provider);
  const [hashes, onChainThreshold, nonce, balance, block] = await Promise.all([
    vault.getFunction('members')() as Promise<string[]>,
    vault.getFunction('threshold')() as Promise<bigint>,
    vault.getFunction('nonce')() as Promise<bigint>,
    provider.getBalance(address),
    provider.getBlock('latest'),
  ]);
  const genuine = Number(onChainThreshold) === threshold
    && hashes.every((h, i) => publicKeys[i] !== undefined && h === keyHash(fromBase64(publicKeys[i])));
  if (!genuine) return { genuine: false as const };
  return { genuine: true as const, size: hashes.length, nonce: Number(nonce), balance, now: block!.timestamp };
}

export interface SignedPayment {
  approvals: { member: number; publicKey: string; signature: string }[];
  to: string;
  value: string;
  deadline: number;
}

/** Relays an approved payment; the signer pays the gas. */
export async function sendPayment(signer: Signer, address: string, p: SignedPayment): Promise<string> {
  const vault = new Contract(address, ABI, signer);
  const approvals = p.approvals.map((a) => [a.member, fromBase64(a.publicKey), fromBase64(a.signature)]);
  const tx = await vault.getFunction('execute')(approvals, p.to, BigInt(p.value), p.deadline);
  return tx.hash as string;
}

/** Only vaults running the current code have `rotate`. */
export async function supportsRotation(provider: Provider, address: string): Promise<boolean> {
  const code = await provider.getCode(address);
  if (code === RUNTIME || code === CIRCLE_V2) return true;
  const [{ RUNTIME: current }, { RUNTIME_V4 }, { RUNTIME_V3 }, { RUNTIME_V2 }, { RUNTIME_V5_INITIAL }] = await Promise.all([import('./private-contract.ts'), import('./private-contract-v4.ts'), import('./private-contract-v3.ts'), import('./private-contract-v2.ts'), import('./private-contract-v5-initial.ts')]);
  return code === current || code === RUNTIME_V5_INITIAL || code === RUNTIME_V4 || code === RUNTIME_V3 || code === RUNTIME_V2;
}

export interface SignedRotation {
  approvals: { member: number; publicKey: string; signature: string }[];
  member: number;
  publicKey: string;
  /** Private vaults only. */
  viewer: string | null;
  deadline: number;
}

/** Relays an approved key replacement; the signer pays the gas. */
export async function rotateKey(signer: Signer, address: string, r: SignedRotation): Promise<string> {
  const approvals = r.approvals.map((a) => [a.member, fromBase64(a.publicKey), fromBase64(a.signature)]);
  const hash = keyHash(fromBase64(r.publicKey));
  const abi = r.viewer ? (await import('./private-contract.ts')).ABI : ABI;
  const args = r.viewer ? [approvals, r.member, hash, r.viewer, r.deadline] : [approvals, r.member, hash, r.deadline];
  const tx = await new Contract(address, abi, signer).getFunction('rotate')(...args);
  return tx.hash as string;
}
