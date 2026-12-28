import { test } from "node:test";
import assert from "node:assert/strict";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { signManifest, type LaunchManifest } from "@workspace/hub-protocol/launchpad";
import { checkProposal } from "./launchpad.ts";

const keys = ml_dsa65.keygen();
const now = 1_800_000_000;
const m: LaunchManifest = {
  name: "Sample", symbol: "SMPL", network: "testnet", treasury: "", threshold: 2, members: 3,
  softCapWei: "1000", hardCapWei: "2000", maxPerWalletWei: "100", startTime: now, endTime: now + 86400, agentCapWei: "10", issuedAt: now,
};
const check = (manifest: LaunchManifest, signed = manifest) => checkProposal(manifest, keys.publicKey, signManifest(keys.secretKey, signed), now);

test("a proposal is listed only with a fresh, matching ML-DSA-65 signature and sane terms", () => {
  assert.equal(check(m), null);
  assert.equal(check({ ...m, hardCapWei: "3000" }, m), "bad_signature");
  assert.equal(check({ ...m, issuedAt: now - 601 }), "stale_signature");
  assert.equal(check({ ...m, threshold: 1 }), "invalid_threshold");
  assert.equal(check({ ...m, treasury: `0x${"0".repeat(40)}` }), "invalid_treasury");
  assert.equal(check({ ...m, treasury: "0x12" }), "invalid_treasury");
  assert.equal(check({ ...m, treasury: `0x${"a".repeat(40)}` }), null);
  assert.equal(check({ ...m, softCapWei: "3000" }), "invalid_caps");
  assert.equal(check({ ...m, name: "a‮b" }), "invalid_name");
  assert.equal(check({ ...m, endTime: now - 1 }), "invalid_window");
});
