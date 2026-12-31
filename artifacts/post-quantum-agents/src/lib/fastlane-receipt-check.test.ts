import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  computeReceiptDigest,
  generateClientMlDsa65KeyPair,
  signDigestMlDsa65,
  type FastLaneSubmitResponse,
} from './fastlane.ts';
import { createFlapReceiptCheck, type ReceiptCheckState } from './fastlane-receipt-check.ts';

const kp = generateClientMlDsa65KeyPair();
const intent = ('0x' + '11'.repeat(32)) as `0x${string}`;
const tx = ('0x' + '22'.repeat(32)) as `0x${string}`;
const payload = {
  domain: 'PQA_DELIVERY_RECEIPT_V1' as const,
  receiptId: 'rcpt-flap',
  timestampMs: 1_767_200_000_000,
  chainId: 97,
  intentDigest: intent,
  mode: 'flap_launch_buy' as const,
  status: 'submitted' as const,
  routeUsed: 'public_mempool_fallback' as const,
  txHash: tx,
  acceptedBuilders: [],
  bundleHashes: [],
  publicMempoolExposed: true,
  decryptedViaHybridPq: true,
};
const receiptDigest = computeReceiptDigest(payload);
const submitted = {
  ok: true,
  txHash: tx,
  receipt: {
    payload,
    algorithm: 'ML-DSA-65',
    precompileAddress: '0x0000000000000000000000000000000000000071',
    receiptDigest,
    relayerPublicKeyHex: kp.publicKeyHex,
    signatureHex: signDigestMlDsa65(receiptDigest, kp.secretKey),
  },
} as unknown as FastLaneSubmitResponse;

function deferredHealth() {
  let resolve!: (v: { relayerPublicKeyHex?: string }) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<{ relayerPublicKeyHex?: string }>((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

describe('Flap receipt verification', () => {
  it('waits for the pending automatic verification when the button is clicked early', async () => {
    const h = deferredHealth();
    const states: ReceiptCheckState[] = [];
    let calls = 0;
    const check = createFlapReceiptCheck(submitted, intent, (s) => states.push(s), () => {
      calls++;
      return h.promise;
    });

    const automatic = check.verify();
    const manual = check.verify();
    await Promise.resolve();
    assert.deepEqual(states, ['verifying']);
    assert.equal(calls, 1);

    h.resolve({ relayerPublicKeyHex: kp.publicKeyHex });
    assert.equal(await automatic, 'verified');
    assert.equal(await manual, 'verified');
    assert.deepEqual(states, ['verifying', 'verified']);

    assert.equal(await check.verify(), 'verified');
    assert.equal(calls, 2);
  });

  it('starts verification when clicked and marks a tampered receipt invalid', async () => {
    const tampered: FastLaneSubmitResponse = {
      ...submitted,
      receipt: { ...submitted.receipt, payload: { ...payload, receiptId: 'tampered' } },
    };
    const states: ReceiptCheckState[] = [];
    const check = createFlapReceiptCheck(tampered, intent, (s) => states.push(s), async () => ({
      relayerPublicKeyHex: kp.publicKeyHex,
    }));
    assert.equal(await check.verify(), 'invalid');
    assert.deepEqual(states, ['verifying', 'invalid']);
  });

  it('marks the receipt invalid if the relayer key or transaction does not match', async () => {
    const otherKey = createFlapReceiptCheck(submitted, intent, () => {}, async () => ({
      relayerPublicKeyHex: '0x00',
    }));
    assert.equal(await otherKey.verify(), 'invalid');
    const otherTx = createFlapReceiptCheck(
      { ...submitted, txHash: ('0x' + '33'.repeat(32)) as `0x${string}` },
      intent,
      () => {},
      async () => ({ relayerPublicKeyHex: kp.publicKeyHex }),
    );
    assert.equal(await otherTx.verify(), 'invalid');
  });

  it('does not mark the receipt invalid when the relayer key cannot be fetched, and allows retry', async () => {
    const states: ReceiptCheckState[] = [];
    let fail = true;
    const check = createFlapReceiptCheck(submitted, intent, (s) => states.push(s), async () => {
      if (fail) throw new Error('network error');
      return { relayerPublicKeyHex: kp.publicKeyHex };
    });
    assert.equal(await check.verify(), 'unavailable');
    fail = false;
    assert.equal(await check.verify(), 'verified');
    assert.deepEqual(states, ['verifying', 'unavailable', 'verifying', 'verified']);
  });

  it('ignores a late result after the user switches mode or starts another purchase', async () => {
    const h = deferredHealth();
    const states: ReceiptCheckState[] = [];
    const check = createFlapReceiptCheck(submitted, intent, (s) => states.push(s), () => h.promise);
    const p = check.verify();
    check.cancel();
    h.resolve({ relayerPublicKeyHex: kp.publicKeyHex });
    await p;
    assert.deepEqual(states, ['verifying']);
  });
});
