import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { toBase64 } from "@workspace/hub-protocol";
import { paymentApprovalDigest, signDigest, signPrivatePayment } from "@workspace/hub-protocol/circle";
import { hasValidV6ApprovalFields, hasValidV6ProposalFields, signedByMember } from "./muaVerify.ts";

const VAULT = "0x4729Afe57f8d9ac12Bb2dC76881F4aDfbe2dFAa3";
const TO = "0x1111111111111111111111111111111111111111";
const EXECUTOR = "0x2222222222222222222222222222222222222222";
const AMOUNT_HANDLE = "0x" + "ab".repeat(32);
const DURESS_HANDLE_0 = "0x" + "cd".repeat(32);
const DURESS_HANDLE_1 = "0x" + "ef".repeat(32);
const DURESS_PROOF = "0x" + "99".repeat(64);

describe("Mua v6 API approval verification and backward compatibility", () => {
  const member0 = ml_dsa65.keygen();
  const member1 = ml_dsa65.keygen();
  const pk0 = toBase64(member0.publicKey);
  const pk1 = toBase64(member1.publicKey);
  const deadline = Math.floor(Date.now() / 1000) + 3600;

  it("verifies v6 propose & approve payloads with (executor, duressHandle, duressProof)", () => {
    assert.equal(hasValidV6ProposalFields(true, { executor: EXECUTOR, duressHandle: DURESS_HANDLE_0, duressProof: DURESS_PROOF }), true);
    assert.equal(hasValidV6ProposalFields(false, { executor: EXECUTOR, duressHandle: DURESS_HANDLE_0, duressProof: DURESS_PROOF }), false);
    assert.equal(hasValidV6ProposalFields(true, { executor: EXECUTOR, duressHandle: DURESS_HANDLE_0, duressProof: null }), false);

    const digest0 = paymentApprovalDigest({
      vault: VAULT, nonce: 0, ref: 1, to: TO, handle: AMOUNT_HANDLE, deadline, member: 0, duressHandle: DURESS_HANDLE_0,
    });
    const sig0 = toBase64(signDigest(member0.secretKey, digest0));
    assert.equal(
      signedByMember(pk0, sig0, true, {
        vault: VAULT, nonce: 0, to: TO, value: "0", deadline, ref: 1, handle: AMOUNT_HANDLE,
        position: 0, duressHandle: DURESS_HANDLE_0, duressProof: DURESS_PROOF,
      }),
      true,
    );

    // Second member approves from another browser
    assert.equal(hasValidV6ApprovalFields(true, { duressHandle: DURESS_HANDLE_1, duressProof: DURESS_PROOF }), true);
    assert.equal(hasValidV6ApprovalFields(true, { duressHandle: null, duressProof: null }), false);
    const digest1 = paymentApprovalDigest({
      vault: VAULT, nonce: 0, ref: 1, to: TO, handle: AMOUNT_HANDLE, deadline, member: 1, duressHandle: DURESS_HANDLE_1,
    });
    const sig1 = toBase64(signDigest(member1.secretKey, digest1));
    assert.equal(
      signedByMember(pk1, sig1, true, {
        vault: VAULT, nonce: 0, to: TO, value: "0", deadline, ref: 1, handle: AMOUNT_HANDLE,
        position: 1, duressHandle: DURESS_HANDLE_1, duressProof: DURESS_PROOF,
      }),
      true,
    );
  });

  it("rejects tampered duressHandle, swapped member position, or missing duressProof", () => {
    const digest0 = paymentApprovalDigest({
      vault: VAULT, nonce: 0, ref: 1, to: TO, handle: AMOUNT_HANDLE, deadline, member: 0, duressHandle: DURESS_HANDLE_0,
    });
    const sig0 = toBase64(signDigest(member0.secretKey, digest0));

    assert.equal(
      signedByMember(pk0, sig0, true, {
        vault: VAULT, nonce: 0, to: TO, value: "0", deadline, ref: 1, handle: AMOUNT_HANDLE,
        position: 0, duressHandle: DURESS_HANDLE_1, duressProof: DURESS_PROOF,
      }),
      false,
    );
    assert.equal(
      signedByMember(pk0, sig0, true, {
        vault: VAULT, nonce: 0, to: TO, value: "0", deadline, ref: 1, handle: AMOUNT_HANDLE,
        position: 1, duressHandle: DURESS_HANDLE_0, duressProof: DURESS_PROOF,
      }),
      false,
    );
    assert.equal(
      signedByMember(pk0, sig0, true, {
        vault: VAULT, nonce: 0, to: TO, value: "0", deadline, ref: 1, handle: AMOUNT_HANDLE,
        position: 0, duressHandle: DURESS_HANDLE_0, duressProof: null,
      }),
      false,
    );
  });

  it("keeps v5 private payment approvals backward compatible without duress fields", () => {
    assert.equal(hasValidV6ProposalFields(true, {}), true);
    assert.equal(hasValidV6ApprovalFields(false, {}), true);
    assert.equal(hasValidV6ApprovalFields(false, { duressHandle: DURESS_HANDLE_0, duressProof: DURESS_PROOF }), false);

    const v5Sig = toBase64(signPrivatePayment(member0.secretKey, {
      vault: VAULT, nonce: 2, ref: 0, to: TO, handle: AMOUNT_HANDLE, deadline,
    }));
    assert.equal(
      signedByMember(pk0, v5Sig, true, {
        vault: VAULT, nonce: 2, to: TO, value: "0", deadline, ref: 0, handle: AMOUNT_HANDLE,
      }),
      true,
    );
  });
});
