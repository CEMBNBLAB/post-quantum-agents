import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ethers } from "ethers";
import {
  DEFAULT_ALLOWED_VAULTS,
  DEMO_SWAP_VAULT,
  FastLaneService,
  allowedRelayerVaults,
  checkRawSwapTransaction,
  isRelayerVaultAllowed,
} from "./fastlane.ts";

describe("Fast Lane relayer guards", () => {
  it("allowlists only the two demo vaults by default and honours FASTLANE_ALLOWED_VAULTS", () => {
    const old = process.env.FASTLANE_ALLOWED_VAULTS;
    try {
      delete process.env.FASTLANE_ALLOWED_VAULTS;
      assert.equal(allowedRelayerVaults().size, 2);
      for (const v of DEFAULT_ALLOWED_VAULTS) assert.equal(isRelayerVaultAllowed(v), true);
      assert.equal(isRelayerVaultAllowed("0x000000000000000000000000000000000000dEaD"), false);
      assert.equal(isRelayerVaultAllowed("not-an-address"), false);
      process.env.FASTLANE_ALLOWED_VAULTS = "0x000000000000000000000000000000000000dEaD";
      assert.equal(isRelayerVaultAllowed(DEMO_SWAP_VAULT), false);
      assert.equal(isRelayerVaultAllowed("0x000000000000000000000000000000000000dEaD"), true);
    } finally {
      if (old === undefined) delete process.env.FASTLANE_ALLOWED_VAULTS;
      else process.env.FASTLANE_ALLOWED_VAULTS = old;
    }
  });

  it("rejects vault swaps for vaults outside the allowlist before any broadcast", async () => {
    const svc = new FastLaneService();
    const res = await svc.submit({
      mode: "vault_swap",
      vaultAddress: "0x000000000000000000000000000000000000dEaD",
      nonce: "1",
      target: "0xD99D1c33F9fC3444f8101754aBC46c52416550D1",
      valueWei: "1000000000000000",
      data: "0x7ff36ab5",
      deadline: 1_900_000_000,
      pqPublicKeyHex: "0x00",
      pqSignatureHex: "0x00",
    });
    assert.equal(res.ok, false);
    assert.equal(res.txHash, null);
  });

  it("refuses raw transactions that are not BSC testnet swaps", async () => {
    const provider = new ethers.JsonRpcProvider("http://127.0.0.1:1");
    const wallet = ethers.Wallet.createRandom();
    const mainnet = await wallet.signTransaction({
      type: 0, chainId: 56, nonce: 0, to: "0x10ED43C718714eb63d5aA57B78B54704E256024E",
      value: 1n, data: "0x7ff36ab5", gasLimit: 200000n, gasPrice: 1n,
    });
    const m = await checkRawSwapTransaction(provider, mainnet);
    assert.equal(m.ok, false);
    assert.match(m.error ?? "", /chain 97/);

    const other = await wallet.signTransaction({
      type: 0, chainId: 97, nonce: 0, to: "0x000000000000000000000000000000000000dEaD",
      value: 1n, data: "0x7ff36ab5", gasLimit: 200000n, gasPrice: 1n,
    });
    const o = await checkRawSwapTransaction(provider, other);
    assert.equal(o.ok, false);
    assert.match(o.error ?? "", /Only swaps/);

    const transfer = await wallet.signTransaction({
      type: 0, chainId: 97, nonce: 0, to: "0xD99D1c33F9fC3444f8101754aBC46c52416550D1",
      value: 1n, data: "0x", gasLimit: 200000n, gasPrice: 1n,
    });
    const t = await checkRawSwapTransaction(provider, transfer);
    assert.equal(t.ok, false);
    assert.match(t.error ?? "", /swap or token approval/);
  });

  it("reports dry-run mode and missing configuration in health without secrets", async () => {
    const oldR = process.env.FASTLANE_RELAYER_PRIVATE_KEY;
    const oldF = process.env.FASTLANE_TESTNET_KEY_FILE;
    try {
      delete process.env.FASTLANE_RELAYER_PRIVATE_KEY;
      delete process.env.FASTLANE_TESTNET_KEY_FILE;
      const h = new FastLaneService().getHealth() as Record<string, unknown>;
      assert.equal(h.relayerConfigured, false);
      assert.equal(h.executionMode, "dry_run");
      assert.equal(h.receiptStorage, "memory");
      process.env.FASTLANE_RELAYER_PRIVATE_KEY = "not-a-key";
      assert.equal((new FastLaneService().getHealth() as Record<string, unknown>).relayerConfigured, false);
    } finally {
      if (oldR === undefined) delete process.env.FASTLANE_RELAYER_PRIVATE_KEY; else process.env.FASTLANE_RELAYER_PRIVATE_KEY = oldR;
      if (oldF === undefined) delete process.env.FASTLANE_TESTNET_KEY_FILE; else process.env.FASTLANE_TESTNET_KEY_FILE = oldF;
    }
  });
});
