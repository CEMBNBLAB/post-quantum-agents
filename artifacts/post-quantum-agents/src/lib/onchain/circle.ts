// A Mua circle's shared vault (PQAgentCircle) on BSC testnet.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { Contract, ContractFactory, type Provider, type Signer } from 'ethers';
import { fromBase64 } from '@workspace/hub-protocol';
import { keyHash } from '@workspace/hub-protocol/circle';
import { ABI, BYTECODE, RUNTIME } from './circle-contract.ts';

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
  if (code !== RUNTIME) return { genuine: false as const };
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
