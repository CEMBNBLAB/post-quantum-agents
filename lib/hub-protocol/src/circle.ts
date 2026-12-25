// What a Mua circle member signs. Shared by the browser and the server; must match PQAgentCircle.paymentDigest.
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export interface Payment {
  /** The vault contract. */
  vault: string;
  nonce: number;
  to: string;
  /** Wei, as a decimal string. */
  value: string;
  /** Unix seconds. */
  deadline: number;
}

const DOMAIN = keccak_256(utf8ToBytes('PQA_CIRCLE_PAYMENT_V1'));
const CHAIN_ID = 97n;
const word = (v: bigint) => hexToBytes(v.toString(16).padStart(64, '0'));

export const paymentDigest = (p: Payment) =>
  keccak_256(concatBytes(
    DOMAIN, word(CHAIN_ID), word(BigInt(p.vault)), word(BigInt(p.nonce)), word(BigInt(p.to)), word(BigInt(p.value)), word(BigInt(p.deadline)),
  ));

export const keyHash = (publicKey: Uint8Array) => '0x' + bytesToHex(keccak_256(publicKey));

// No ML-DSA context: the on-chain verifier checks the bare digest.
export const signPayment = (secretKey: Uint8Array, payment: Payment) => ml_dsa65.sign(paymentDigest(payment), secretKey);

export function verifyPayment(publicKey: Uint8Array, signature: Uint8Array, payment: Payment): boolean {
  try {
    return ml_dsa65.verify(signature, paymentDigest(payment), publicKey);
  } catch {
    return false;
  }
}

/** A payment whose amount is encrypted on chain; must match PQAgentPrivateCircle.paymentDigest. */
export interface PrivatePayment {
  vault: string;
  nonce: number;
  /** Payment id inside the vault. */
  ref: number;
  to: string;
  /** The encrypted amount's handle (bytes32). */
  handle: string;
  deadline: number;
}

const PRIVATE_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_PAYMENT_V1'));

export const privatePaymentDigest = (p: PrivatePayment) =>
  keccak_256(concatBytes(
    PRIVATE_DOMAIN, word(CHAIN_ID), word(BigInt(p.vault)), word(BigInt(p.nonce)), word(BigInt(p.ref)), word(BigInt(p.to)), word(BigInt(p.handle)), word(BigInt(p.deadline)),
  ));

export const signPrivatePayment = (secretKey: Uint8Array, payment: PrivatePayment) => ml_dsa65.sign(privatePaymentDigest(payment), secretKey);

export function verifyPrivatePayment(publicKey: Uint8Array, signature: Uint8Array, payment: PrivatePayment): boolean {
  try {
    return ml_dsa65.verify(signature, privatePaymentDigest(payment), publicKey);
  } catch {
    return false;
  }
}
