// Sealed bids on PQLaunchpad. Digests are built here, never taken from an RPC server. Also runs under Node.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { AbiCoder, Contract, getBytes, hexlify, id, keccak256, randomBytes, type Provider, type Signer } from 'ethers';
import { ABI } from './launchpad-contract.ts';

export const REVEAL_WINDOW = 3 * 24 * 60 * 60;
const coder = AbiCoder.defaultAbiCoder();

export const newSalt = () => hexlify(randomBytes(32));

export const commitmentOf = (pad: string, launchId: string, bidder: string, amount: bigint, salt: string) =>
  keccak256(coder.encode(
    ['bytes32', 'uint256', 'address', 'bytes32', 'address', 'uint256', 'bytes32'],
    [id('PQA_LAUNCH_COMMITMENT_V1'), 97, pad, launchId, bidder, amount, salt],
  ));

export const bidDigest = (pad: string, launchId: string, bidder: string, commitment: string, recipient: string) =>
  keccak256(coder.encode(
    ['bytes32', 'uint256', 'address', 'bytes32', 'address', 'bytes32', 'address'],
    [id('PQA_LAUNCH_BID_V1'), 97, pad, launchId, bidder, commitment, recipient],
  ));

/** Signs a bid with ML-DSA-65 and packs the proof the contract takes. */
export function signBid(secretKey: Uint8Array, publicKey: Uint8Array, digest: string, recipient: string) {
  const signature = ml_dsa65.sign(getBytes(digest), secretKey);
  if (!ml_dsa65.verify(signature, getBytes(digest), publicKey)) throw new Error('BAD_SIGNATURE');
  return { signature, proof: coder.encode(['address', 'bytes', 'bytes'], [recipient, publicKey, signature]) };
}

export async function readLaunch(provider: Provider, pad: string, launchId: string, bidder: string | null) {
  const c = new Contract(pad, ABI, provider);
  const [l, b, block] = await Promise.all([c.getFunction('launch')(launchId), bidder ? c.getFunction('bid')(launchId, bidder) : null, provider.getBlock('latest')]);
  return {
    treasury: l.treasury as string, softCap: l.softCap as bigint, hardCap: l.hardCap as bigint, maxPerWallet: l.maxPerWallet as bigint,
    startTime: Number(l.startTime), endTime: Number(l.endTime), finalized: l.finalized as boolean, succeeded: l.succeeded as boolean,
    bidders: Number(l.bidders), revealedTotal: l.revealedTotal as bigint, now: block!.timestamp,
    bid: b && b.commitment !== '0x' + '0'.repeat(64)
      ? { commitment: b.commitment as string, recipient: b.recipient as string, amount: b.amount as bigint, refunded: b.refunded as boolean }
      : null,
  };
}

const send = async (signer: Signer, pad: string, name: string, args: unknown[], value?: bigint): Promise<string> =>
  (await new Contract(pad, ABI, signer).getFunction(name)(...args, ...(value === undefined ? [] : [{ value }]))).hash as string;

export const commitBid = (signer: Signer, pad: string, launchId: string, commitment: string, proof: string, deposit: bigint) =>
  send(signer, pad, 'commitSealedBid', [launchId, commitment, proof], deposit);
export const revealBid = (signer: Signer, pad: string, launchId: string, amount: bigint, salt: string) => send(signer, pad, 'revealBid', [launchId, amount, salt]);
export const finalizeLaunch = (signer: Signer, pad: string, launchId: string) => send(signer, pad, 'finalizeLaunch', [launchId]);
/** Anyone may send it for `bidder`; the money goes to the recipient bound in that bid. */
export const claimRefund = (signer: Signer, pad: string, launchId: string, bidder: string) => send(signer, pad, 'refund', [launchId, bidder]);
