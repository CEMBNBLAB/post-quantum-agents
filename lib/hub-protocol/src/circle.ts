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

const ROTATE_DOMAIN = keccak_256(utf8ToBytes('PQA_CIRCLE_ROTATE_V1'));
const PRIVATE_ROTATE_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_ROTATE_V1'));

/** Replacing member `member`'s key; must match rotationDigest in both vault contracts. */
export interface Rotation {
  vault: string;
  nonce: number;
  member: number;
  newPublicKey: Uint8Array;
  /** Private circles only: the new view address. */
  newViewer?: string | null;
  deadline: number;
}

export const rotationDigest = (r: Rotation) =>
  keccak_256(concatBytes(
    r.newViewer ? PRIVATE_ROTATE_DOMAIN : ROTATE_DOMAIN, word(CHAIN_ID), word(BigInt(r.vault)), word(BigInt(r.nonce)), word(BigInt(r.member)),
    keccak_256(r.newPublicKey), ...(r.newViewer ? [word(BigInt(r.newViewer))] : []), word(BigInt(r.deadline)),
  ));

export const signRotation = (secretKey: Uint8Array, rotation: Rotation) => ml_dsa65.sign(rotationDigest(rotation), secretKey);

export function verifyRotation(publicKey: Uint8Array, signature: Uint8Array, rotation: Rotation): boolean {
  try {
    return ml_dsa65.verify(signature, rotationDigest(rotation), publicKey);
  } catch {
    return false;
  }
}

// A member's ML-KEM key (for notes) is signed by their ML-DSA key, so the server cannot swap it.
const kemDigest = (kemKey: Uint8Array) => keccak_256(concatBytes(utf8ToBytes('PQA_MUA_KEM_V1'), kemKey));
export const signKemKey = (secretKey: Uint8Array, kemKey: Uint8Array) => ml_dsa65.sign(kemDigest(kemKey), secretKey);

export function verifyKemKey(publicKey: Uint8Array, signature: Uint8Array, kemKey: Uint8Array): boolean {
  try {
    return kemKey.length === 1184 && ml_dsa65.verify(signature, kemDigest(kemKey), publicKey);
  } catch {
    return false;
  }
}

const PREPARE_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_PREPARE_V1'));

/** A member's permission to create one encrypted payment slot; matches PQAgentPrivateCircle.prepareDigest. */
export const prepareDigest = (vault: string, to: string, handle: string) =>
  keccak_256(concatBytes(PREPARE_DOMAIN, word(CHAIN_ID), word(BigInt(vault)), word(BigInt(to)), word(BigInt(handle))));

/** What a member signs to let the server record the vault address or a payment's transaction. */
export const vaultRecordDigest = (circleId: string, vault: string) =>
  keccak_256(utf8ToBytes(`PQA_MUA_RECORD_VAULT_V1|${circleId}|${vault.toLowerCase()}`));
export const transactionRecordDigest = (circleId: string, paymentId: number, txHash: string) =>
  keccak_256(utf8ToBytes(`PQA_MUA_RECORD_TX_V1|${circleId}|${paymentId}|${txHash.toLowerCase()}`));

export const signDigest = (secretKey: Uint8Array, digest: Uint8Array) => ml_dsa65.sign(digest, secretKey);

export function verifyDigest(publicKey: Uint8Array, signature: Uint8Array, digest: Uint8Array): boolean {
  try {
    return ml_dsa65.verify(signature, digest, publicKey);
  } catch {
    return false;
  }
}

// --- PQAgentPrivateCircle v5: Encrypted spending limits & sealed counter-offers ---

const PREPARE_LIMIT_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_PREPARE_LIMIT_V1'));
const ACTIVATE_LIMIT_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_ACTIVATE_LIMIT_V1'));
const CLEAR_LIMIT_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_CLEAR_LIMIT_V1'));
const OFFER_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_OFFER_V1'));
const SETTLE_OFFERS_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_SETTLE_OFFERS_V1'));

/** A member's permission to propose one encrypted spending limit; matches PQAgentPrivateCircle.prepareLimitDigest. */
export const prepareLimitDigest = (vault: string, handle: string) =>
  keccak_256(concatBytes(PREPARE_LIMIT_DOMAIN, word(CHAIN_ID), word(BigInt(vault)), word(BigInt(handle))));

/** Activating a proposed encrypted spending limit; matches PQAgentPrivateCircle.activateLimitDigest. */
export const activateLimitDigest = (p: { vault: string; nonce: number; proposalId: number; handle: string; deadline: number }) =>
  keccak_256(concatBytes(
    ACTIVATE_LIMIT_DOMAIN, word(CHAIN_ID), word(BigInt(p.vault)), word(BigInt(p.nonce)),
    word(BigInt(p.proposalId)), word(BigInt(p.handle)), word(BigInt(p.deadline)),
  ));

/** Disabling the encrypted spending limit; matches PQAgentPrivateCircle.clearLimitDigest. */
export const clearLimitDigest = (p: { vault: string; nonce: number; deadline: number }) =>
  keccak_256(concatBytes(CLEAR_LIMIT_DOMAIN, word(CHAIN_ID), word(BigInt(p.vault)), word(BigInt(p.nonce)), word(BigInt(p.deadline))));

/** One member's sealed counter-offer ceiling on a payment; matches PQAgentPrivateCircle.offerDigest. */
export const offerDigest = (p: { vault: string; ref: number; member: number; handle: string }) =>
  keccak_256(concatBytes(
    OFFER_DOMAIN, word(CHAIN_ID), word(BigInt(p.vault)), word(BigInt(p.ref)), word(BigInt(p.member)), word(BigInt(p.handle)),
  ));

/** Settling sealed counter-offers in a single round; matches PQAgentPrivateCircle.settleOffersDigest. */
export const settleOffersDigest = (p: { vault: string; nonce: number; ref: number; offeredMask: number; deadline: number }) =>
  keccak_256(concatBytes(
    SETTLE_OFFERS_DOMAIN, word(CHAIN_ID), word(BigInt(p.vault)), word(BigInt(p.nonce)),
    word(BigInt(p.ref)), word(BigInt(p.offeredMask)), word(BigInt(p.deadline)),
  ));

// --- PQAgentPrivateCircle v6: Silent duress approval & hidden voting weights ---

const DURESS_PAYMENT_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_PAYMENT_V6'));
const DURESS_SETTLE_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_SETTLE_OFFERS_V6'));
const PREPARE_WEIGHTS_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_PREPARE_WEIGHTS_V1'));
const ACTIVATE_WEIGHTS_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_ACTIVATE_WEIGHTS_V1'));
const CLEAR_WEIGHTS_DOMAIN = keccak_256(utf8ToBytes('PQA_PRIVATE_CLEAR_WEIGHTS_V1'));

/** Per-member payment approval digest binding member index and encrypted duress handle; matches PQAgentPrivateCircle.paymentApprovalDigest. */
export const paymentApprovalDigest = (p: {
  vault: string;
  nonce: number;
  ref: number;
  to: string;
  handle: string;
  deadline: number;
  member: number;
  duressHandle: string;
}) =>
  keccak_256(concatBytes(
    DURESS_PAYMENT_DOMAIN,
    word(CHAIN_ID),
    word(BigInt(p.vault)),
    word(BigInt(p.nonce)),
    word(BigInt(p.ref)),
    word(BigInt(p.to)),
    word(BigInt(p.handle)),
    word(BigInt(p.deadline)),
    word(BigInt(p.member)),
    word(BigInt(p.duressHandle)),
  ));

/** Per-member counter-offer settlement digest binding member index and encrypted duress handle; matches PQAgentPrivateCircle.settleApprovalDigest. */
export const settleApprovalDigest = (p: {
  vault: string;
  nonce: number;
  ref: number;
  offeredMask: number;
  deadline: number;
  member: number;
  duressHandle: string;
}) =>
  keccak_256(concatBytes(
    DURESS_SETTLE_DOMAIN,
    word(CHAIN_ID),
    word(BigInt(p.vault)),
    word(BigInt(p.nonce)),
    word(BigInt(p.ref)),
    word(BigInt(p.offeredMask)),
    word(BigInt(p.deadline)),
    word(BigInt(p.member)),
    word(BigInt(p.duressHandle)),
  ));

/** Proposing encrypted member voting weights and quorum; matches PQAgentPrivateCircle.prepareWeightsDigest. */
export const prepareWeightsDigest = (vault: string, weightHandles: string[], quorumHandle: string) =>
  keccak_256(concatBytes(
    PREPARE_WEIGHTS_DOMAIN,
    word(CHAIN_ID),
    word(BigInt(vault)),
    keccak_256(concatBytes(...weightHandles.map((h) => word(BigInt(h))))),
    word(BigInt(quorumHandle)),
  ));

/** Activating a proposed hidden voting weights configuration; matches PQAgentPrivateCircle.activateWeightsDigest. */
export const activateWeightsDigest = (p: {
  vault: string;
  nonce: number;
  proposalId: number;
  weightHandles: string[];
  quorumHandle: string;
  deadline: number;
}) =>
  keccak_256(concatBytes(
    ACTIVATE_WEIGHTS_DOMAIN,
    word(CHAIN_ID),
    word(BigInt(p.vault)),
    word(BigInt(p.nonce)),
    word(BigInt(p.proposalId)),
    keccak_256(concatBytes(...p.weightHandles.map((h) => word(BigInt(h))))),
    word(BigInt(p.quorumHandle)),
    word(BigInt(p.deadline)),
  ));

/** Disabling hidden voting weights; matches PQAgentPrivateCircle.clearWeightsDigest. */
export const clearWeightsDigest = (p: { vault: string; nonce: number; deadline: number }) =>
  keccak_256(concatBytes(
    CLEAR_WEIGHTS_DOMAIN,
    word(CHAIN_ID),
    word(BigInt(p.vault)),
    word(BigInt(p.nonce)),
    word(BigInt(p.deadline)),
  ));
