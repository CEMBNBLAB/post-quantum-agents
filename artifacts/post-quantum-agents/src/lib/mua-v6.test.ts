import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { fromBase64, toBase64 } from '@workspace/hub-protocol';
import {
  activateWeightsDigest, clearWeightsDigest, paymentApprovalDigest, prepareWeightsDigest,
  settleApprovalDigest, signDigest, signPrivatePayment, verifyDigest, verifyPrivatePayment,
} from '@workspace/hub-protocol/circle';
import { resolveSigningPin, savePinConfig } from './duress-pin.ts';

describe('Mua v6 privacy protocol & multi-browser flow', () => {
  const vault = '0x4729Afe57f8d9ac12Bb2dC76881F4aDfbe2dFAa3';
  const to = '0x1111111111111111111111111111111111111111';
  const executor = '0x2222222222222222222222222222222222222222';
  const amountHandle = '0x' + '11'.repeat(32);
  const duressHandleFalse = '0x' + '22'.repeat(32);
  const duressHandleTrue = '0x' + '33'.repeat(32);
  const fakeProof = '0x' + 'aa'.repeat(64);

  it('binds per-member duress handle to ML-DSA-65 signature and rejects handle swap', () => {
    const keys = ml_dsa65.keygen();
    const d0 = paymentApprovalDigest({
      vault, nonce: 0, ref: 0, to, handle: amountHandle, deadline: 1_900_000_000, member: 0, duressHandle: duressHandleFalse,
    });
    const sig = signDigest(keys.secretKey, d0);
    assert.equal(verifyDigest(keys.publicKey, sig, d0), true);

    const dSwapped = paymentApprovalDigest({
      vault, nonce: 0, ref: 0, to, handle: amountHandle, deadline: 1_900_000_000, member: 0, duressHandle: duressHandleTrue,
    });
    assert.equal(verifyDigest(keys.publicKey, sig, dSwapped), false);
  });

  it('binds member index and duress handle into settleApprovalDigest', () => {
    const keys = ml_dsa65.keygen();
    const d = settleApprovalDigest({
      vault, nonce: 1, ref: 2, offeredMask: 7, deadline: 1_900_000_000, member: 1, duressHandle: duressHandleTrue,
    });
    const sig = signDigest(keys.secretKey, d);
    assert.equal(verifyDigest(keys.publicKey, sig, d), true);

    const wrongMember = settleApprovalDigest({
      vault, nonce: 1, ref: 2, offeredMask: 7, deadline: 1_900_000_000, member: 0, duressHandle: duressHandleTrue,
    });
    assert.equal(verifyDigest(keys.publicKey, sig, wrongMember), false);
  });

  it('computes distinct digests for prepareWeights, activateWeights, and clearWeights', () => {
    const weights = ['0x' + 'aa'.repeat(32), '0x' + 'bb'.repeat(32), '0x' + 'cc'.repeat(32)];
    const quorum = '0x' + 'dd'.repeat(32);
    const p = prepareWeightsDigest(vault, weights, quorum);
    const a = activateWeightsDigest({ vault, nonce: 0, proposalId: 0, weightHandles: weights, quorumHandle: quorum, deadline: 1_900_000_000 });
    const c = clearWeightsDigest({ vault, nonce: 1, deadline: 1_900_000_000 });
    assert.equal(p.length, 32);
    assert.equal(a.length, 32);
    assert.equal(c.length, 32);
    assert.notDeepEqual(p, a);
    assert.notDeepEqual(a, c);
  });

  it('resolves discreet signing passphrases without storing plaintext pins', () => {
    const cfg = savePinConfig('circle-test-v6', 'sunflower-42', 'quiet-storm-99');
    assert.equal(cfg.normalHash.includes('sunflower'), false);
    assert.equal(cfg.duressHash.includes('quiet-storm'), false);
    assert.equal(resolveSigningPin('circle-test-v6', 'sunflower-42', cfg), false);
    assert.equal(resolveSigningPin('circle-test-v6', 'quiet-storm-99', cfg), true);
    assert.equal(resolveSigningPin('circle-test-v6', 'wrong-pin', cfg), null);
    assert.throws(() => savePinConfig('circle-test-v6', 'same', 'same'));
  });

  it('simulates multi-browser v6 approval flow: configured normal, unconfigured member, and coerced duress are wire-indistinguishable', () => {
    const circleId = 'circle-multi-browser-v6';
    const deadline = 1_900_000_000;
    const browserAKeys = ml_dsa65.keygen();
    const browserBKeys = ml_dsa65.keygen(); // never configured passphrases
    const browserCKeys = ml_dsa65.keygen();

    // Browser A configures passphrases; Browser B never configures passphrases; Browser C configures passphrases
    const cfgA = savePinConfig(circleId, 'alpha-normal', 'alpha-duress');
    const cfgB = null;
    const cfgC = savePinConfig(circleId, 'charlie-normal', 'charlie-duress');

    // Mock Zama encryptDuressBit bound to designated executor (opaque ciphertext handles)
    const mockEncrypt = (execAddr: string, isDuress: boolean) => {
      assert.equal(execAddr, executor);
      return { handle: isDuress ? duressHandleTrue : duressHandleFalse, proof: fakeProof };
    };

    // Browser A proposes payment with normal passphrase -> false
    const bitA = resolveSigningPin(circleId, 'alpha-normal', cfgA);
    assert.equal(bitA, false);
    const encA = mockEncrypt(executor, bitA);
    const sigA = toBase64(signDigest(browserAKeys.secretKey, paymentApprovalDigest({
      vault, nonce: 0, ref: 0, to, handle: amountHandle, deadline, member: 0, duressHandle: encA.handle,
    })));
    const payloadA = { position: 0, signature: sigA, executor, duressHandle: encA.handle, duressProof: encA.proof };

    // Browser B (no passphrases configured) approves normally with empty passphrase -> false
    const bitB = resolveSigningPin(circleId, '', cfgB);
    assert.equal(bitB, false);
    const encB = mockEncrypt(payloadA.executor, bitB);
    const sigB = toBase64(signDigest(browserBKeys.secretKey, paymentApprovalDigest({
      vault, nonce: 0, ref: 0, to, handle: amountHandle, deadline, member: 1, duressHandle: encB.handle,
    })));
    const payloadB = { position: 1, signature: sigB, duressHandle: encB.handle, duressProof: encB.proof };

    // Browser C (coerced) enters duress passphrase -> true, wire payload has identical keys & shape
    const bitC = resolveSigningPin(circleId, 'charlie-duress', cfgC);
    assert.equal(bitC, true);
    const encC = mockEncrypt(payloadA.executor, bitC);
    const sigC = toBase64(signDigest(browserCKeys.secretKey, paymentApprovalDigest({
      vault, nonce: 0, ref: 0, to, handle: amountHandle, deadline, member: 2, duressHandle: encC.handle,
    })));
    const payloadC = { position: 2, signature: sigC, duressHandle: encC.handle, duressProof: encC.proof };

    assert.deepEqual(Object.keys(payloadB).sort(), Object.keys(payloadC).sort());
    assert.equal(JSON.stringify(payloadC).includes('true'), false);
    assert.equal(JSON.stringify(payloadC).includes('duress":'), false);

    // PqCheck verification succeeds for v6 approvals AND v5 approvals
    const verifyV6 = (pk: Uint8Array, sig: Uint8Array, pos: number, dh: string) =>
      verifyDigest(pk, sig, paymentApprovalDigest({ vault, nonce: 0, ref: 0, to, handle: amountHandle, deadline, member: pos, duressHandle: dh }));
    assert.equal(verifyV6(browserAKeys.publicKey, fromBase64(payloadA.signature), 0, payloadA.duressHandle), true);
    assert.equal(verifyV6(browserBKeys.publicKey, fromBase64(payloadB.signature), 1, payloadB.duressHandle), true);
    assert.equal(verifyV6(browserCKeys.publicKey, fromBase64(payloadC.signature), 2, payloadC.duressHandle), true);

    // Cross-browser v6 settleOffers token exchange ({ m, s, d, p })
    const settleSigC = toBase64(signDigest(browserCKeys.secretKey, settleApprovalDigest({
      vault, nonce: 1, ref: 0, offeredMask: 7, deadline, member: 2, duressHandle: encC.handle,
    })));
    const token = JSON.stringify({ m: 2, s: settleSigC, d: encC.handle, p: encC.proof });
    const parsed = JSON.parse(token) as { m: number; s: string; d: string; p: string };
    assert.equal(
      verifyDigest(browserCKeys.publicKey, fromBase64(parsed.s), settleApprovalDigest({
        vault, nonce: 1, ref: 0, offeredMask: 7, deadline, member: parsed.m, duressHandle: parsed.d,
      })),
      true,
    );

    // v5 approval still verifies cleanly with verifyPrivatePayment
    const v5Sig = signPrivatePayment(browserAKeys.secretKey, { vault, nonce: 0, ref: 0, to, handle: amountHandle, deadline });
    assert.equal(verifyPrivatePayment(browserAKeys.publicKey, v5Sig, { vault, nonce: 0, ref: 0, to, handle: amountHandle, deadline }), true);
  });
});
