import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { randomBytes } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { ethers } from "ethers";
import {
  BSC_TESTNET_CHAIN_ID,
  DEMO_SWAP_VAULT,
  PANCAKE_V2_ROUTER,
  WBNB_TESTNET,
  FastLaneService,
  buildSwapPath,
  bytesToHex,
  computeMinOut,
  computeVaultIntentDigest,
  decryptFromClientHybrid,
  encryptForRelayerHybrid,
  findToken,
  generateHybridTransportKeyPair,
  hexToBytes,
  resolvePartnerFee,
  type FastLaneFeeModel,
  simulateBuilderFanoutDryRun,
  verifyMlDsa65Digest,
  verifySignedReceipt,
} from "./fastlane.ts";

describe("PQ Fast Lane relayer library", () => {
  it("resolves supported BSC testnet tokens and builds direct or 2-hop paths", () => {
    const tbnb = findToken("tBNB");
    const busd = findToken("BUSD");
    const usdt = findToken("USDT");
    assert.ok(tbnb && busd && usdt);

    const direct = buildSwapPath(tbnb, busd);
    assert.deepEqual(direct.path, [WBNB_TESTNET, busd.address]);

    const twoHop = buildSwapPath(busd, usdt);
    assert.deepEqual(twoHop.path, [busd.address, WBNB_TESTNET, usdt.address]);
    assert.deepEqual(twoHop.symbols, ["BUSD", "WBNB", "USDT"]);

    assert.throws(() => buildSwapPath(busd, busd), /IDENTICAL_TOKENS/);
  });

  it("computes slippage-adjusted minimum output with safe clamping", () => {
    assert.equal(computeMinOut(10_000n, 100), 9_900n);
    assert.equal(computeMinOut(10_000n, 50), 9_950n);
    assert.equal(computeMinOut(10_000n, 0), 9_990n); // clamped to 10 bps min
    assert.equal(computeMinOut(10_000n, 9999), 5_000n); // clamped to 5000 bps max
  });

  it("round-trips hybrid X25519 + ML-KEM-768 + AES-256-GCM encryption and rejects tampering", () => {
    const kp = generateHybridTransportKeyPair();
    assert.equal(hexToBytes(kp.publicKey.x25519PublicKeyHex).length, 32);
    assert.equal(hexToBytes(kp.publicKey.mlKem768PublicKeyHex).length, 1184);

    const payload = { mode: "intent_preview", tokenIn: "tBNB", amountIn: "0.005" };
    const packet = encryptForRelayerHybrid(payload, kp.publicKey);
    const decrypted = decryptFromClientHybrid<typeof payload>(packet, kp);
    assert.deepEqual(decrypted, payload);

    // Flip 1 byte in ciphertext -> AES-GCM auth tag must reject
    const ct = hexToBytes(packet.ciphertextHex);
    ct[0] ^= 0xff;
    assert.throws(() =>
      decryptFromClientHybrid({ ...packet, ciphertextHex: bytesToHex(ct) }, kp),
    );
  });

  it("verifies ML-DSA-65 vault intent signatures and rejects 1-bit tamper", () => {
    const dsa = ml_dsa65.keygen(randomBytes(32));
    const digest = computeVaultIntentDigest({
      chainId: BSC_TESTNET_CHAIN_ID,
      vaultAddress: DEMO_SWAP_VAULT,
      nonce: 42n,
      target: PANCAKE_V2_ROUTER,
      valueWei: 1_000_000_000_000_000n,
      data: "0x7ff36ab5",
      deadline: 1_900_000_000n,
    });
    const sig = ml_dsa65.sign(hexToBytes(digest), dsa.secretKey);
    assert.equal(verifyMlDsa65Digest(digest, bytesToHex(dsa.publicKey), bytesToHex(sig)), true);

    const tampered = new Uint8Array(sig);
    tampered[10] ^= 0x01;
    assert.equal(verifyMlDsa65Digest(digest, bytesToHex(dsa.publicKey), bytesToHex(tampered)), false);
  });

  it("processes encrypted vault_swap submission, issues verifiable ML-DSA-65 receipt, and rejects bad sigs", async () => {
    const svc = new FastLaneService();
    const dsa = ml_dsa65.keygen(randomBytes(32));
    const digest = computeVaultIntentDigest({
      chainId: BSC_TESTNET_CHAIN_ID,
      vaultAddress: DEMO_SWAP_VAULT,
      nonce: 7n,
      target: PANCAKE_V2_ROUTER,
      valueWei: 1_000_000_000_000_000n,
      data: "0x7ff36ab5",
      deadline: 1_900_000_000n,
    });
    const sig = ml_dsa65.sign(hexToBytes(digest), dsa.secretKey);

    const packet = encryptForRelayerHybrid(
      {
        mode: "vault_swap",
        vaultAddress: DEMO_SWAP_VAULT,
        nonce: "7",
        target: PANCAKE_V2_ROUTER,
        valueWei: "1000000000000000",
        data: "0x7ff36ab5",
        deadline: 1_900_000_000,
        pqPublicKeyHex: bytesToHex(dsa.publicKey),
        pqSignatureHex: bytesToHex(sig),
      },
      svc.getKemPublicKey(),
    );

    const res = await svc.submitEncrypted(packet);
    // The signature is valid for the supplied key, but that key is not the vault owner,
    // so the relayer must refuse before spending any gas.
    assert.equal(res.ok, false);
    assert.equal(res.status, "rejected");
    assert.equal(res.txHash, null);
    assert.match(res.error ?? "", /not the vault owner/);
    assert.equal(res.decryptedViaHybridPq, true);
    assert.equal(verifySignedReceipt(res.receipt), true);
    assert.ok(svc.getReceipt(res.receiptId));

    // Tamper signature -> rejected
    const badSig = new Uint8Array(sig);
    badSig[0] ^= 0xff;
    const rejected = await svc.submit({
      mode: "vault_swap",
      vaultAddress: DEMO_SWAP_VAULT,
      nonce: "8",
      target: PANCAKE_V2_ROUTER,
      valueWei: "1000000000000000",
      data: "0x7ff36ab5",
      deadline: 1_900_000_000,
      pqPublicKeyHex: bytesToHex(dsa.publicKey),
      pqSignatureHex: bytesToHex(badSig),
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.status, "rejected");
    assert.equal(verifySignedReceipt(rejected.receipt), true);
  });

  it("blocks disallowed methods on PQ Protect RPC proxy and validates dry-run builders", async () => {
    const svc = new FastLaneService();
    const denied = await svc.handleRpcProxy({ jsonrpc: "2.0", id: 1, method: "admin_peers", params: [] });
    assert.equal(denied.error?.code, -32601);

    const invalidRaw = await svc.handleRpcProxy({
      jsonrpc: "2.0",
      id: 2,
      method: "eth_sendRawTransaction",
      params: ["not-hex"],
    });
    assert.equal(invalidRaw.error?.code, -32602);

    const builders = simulateBuilderFanoutDryRun("0x" + "ab".repeat(32) as `0x${string}`);
    assert.equal(builders.length, 4);
    assert.ok(builders.every((b) => b.mode === "dry_run" && b.accepted));
  });

  it("uses flat $0.02/tx retail pricing with a 50/30/20 split", () => {
    const svc = new FastLaneService();
    const def = resolvePartnerFee(undefined, svc.partnerConfigs);
    assert.equal(def.feeType, "flat_per_tx");
    assert.equal(def.relayerFeeUsd, "$0.02");
    assert.deepEqual(
      [def.buybackBurnPct, def.infrastructurePct, def.treasuryRewardsPartnerPct],
      [50, 30, 20],
    );
    assert.deepEqual(
      [def.allocation.buybackBurnUsd, def.allocation.infrastructureUsd, def.allocation.treasuryRewardsPartnerUsd],
      ["$0.01", "$0.006", "$0.004"],
    );
    assert.equal(def.partnerShareConfigurable, true);
    assert.equal(def.partnerSharePct, 0);
    const retailHighVolume = resolvePartnerFee(undefined, svc.partnerConfigs, {
      channel: "retail", monthlyTxCount: 2_000_000,
    });
    assert.equal(retailHighVolume.relayerFeeUsd, "$0.02");
  });

  it("applies monthly API tiers only above 100k and 1M transactions", () => {
    const cases: [number, string, string][] = [
      [0, "$0.02", "$0.018"],
      [99_999, "$0.02", "$0.018"],
      [100_000, "$0.01", "$0.009"],
      [999_999, "$0.01", "$0.009"],
      [1_000_000, "$0.005", "$0.0045"],
      [2_000_000, "$0.005", "$0.0045"],
    ];
    for (const [monthlyTxCount, fee, pqaFee] of cases) {
      const standard = resolvePartnerFee(undefined, new Map(), { channel: "api", monthlyTxCount });
      const pqa = resolvePartnerFee(undefined, new Map(), { channel: "api", monthlyTxCount, payFeeInPqa: true });
      assert.equal(standard.relayerFeeUsd, fee);
      assert.equal(pqa.relayerFeeUsd, pqaFee);
      assert.equal(standard.apiTiers.length, 3);
    }
  });

  it("funds the 10% PQA discount by halving the treasury allocation", () => {
    const fee = resolvePartnerFee(undefined, new Map(), { payFeeInPqa: true });
    assert.equal(fee.pqaDiscountPct, 10);
    assert.equal(fee.relayerFeeUsd, "$0.018");
    assert.equal(fee.allocation.buybackBurnUsd, "$0.01");
    assert.equal(fee.allocation.infrastructureUsd, "$0.006");
    assert.equal(fee.allocation.treasuryRewardsPartnerUsd, "$0.002");
    assert.equal(fee.pqaDiscountFundedBy, "treasury_rewards_partner");
  });

  it("takes each partner's configurable share only from the treasury allocation", () => {
    const svc = new FastLaneService();
    svc.setPartnerConfig({ partnerId: "terminal-alpha", revenueSharePct: 50 });
    svc.setPartnerConfig({ partnerId: "terminal-beta", revenueSharePct: 100 });
    const alpha = resolvePartnerFee("terminal-alpha", svc.partnerConfigs);
    assert.equal(alpha.partnerId, "terminal-alpha");
    assert.equal(alpha.partnerSharePct, 50);
    assert.equal(alpha.relayerFeeUsd, "$0.02");
    assert.equal(alpha.allocation.partnerUsd, "$0.002");
    assert.equal(alpha.allocation.treasuryRewardsUsd, "$0.002");

    const beta = resolvePartnerFee("terminal-beta", svc.partnerConfigs, { payFeeInPqa: true });
    assert.equal(beta.allocation.partnerUsd, "$0.002");
    assert.equal(beta.allocation.treasuryRewardsUsd, "$0.00");
    assert.equal(beta.allocation.buybackBurnUsd, "$0.01");
    assert.equal(beta.allocation.infrastructureUsd, "$0.006");
    assert.throws(() => svc.setPartnerConfig({ partnerId: "bad", revenueSharePct: 101 }), /INVALID_PARTNER_SHARE/);
    assert.throws(() => svc.setPartnerConfig({ partnerId: "bad", revenueSharePct: Number.NaN }), /INVALID_PARTNER_SHARE/);
  });

  it("serves pricing and quote fee estimates over HTTP and rejects invalid fee queries", async () => {
    const { default: express } = await import("express");
    // Bundle the router as the server build does; production routes use extensionless imports.
    const { build } = await import("esbuild");
    const { mkdtemp, rm } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const { fileURLToPath, pathToFileURL } = await import("node:url");
    const packageDir = fileURLToPath(new URL("../../", import.meta.url));
    const tempDir = await mkdtemp(join(packageDir, ".fastlane-test-"));
    const outfile = join(tempDir, "routes.mjs");
    let bundled: { default: import("express").Router; fastLaneService: FastLaneService };
    try {
      await build({
        stdin: {
          contents: "export { default } from './src/routes/fastlane'; export { fastLaneService } from './src/lib/fastlane';",
          resolveDir: packageDir,
          loader: "ts",
        },
        bundle: true,
        platform: "node",
        format: "esm",
        packages: "external",
        outfile,
        logLevel: "silent",
      });
      bundled = await import(pathToFileURL(outfile).href);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
    const fastlaneRouter = bundled.default;
    const fastLaneService = bundled.fastLaneService;
    const app = express();
    app.use("/api", fastlaneRouter);
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((resolve) => server.once("listening", () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = "http://127.0.0.1:" + address.port + "/api/fastlane";

    fastLaneService.setPartnerConfig({ partnerId: "test-partner", revenueSharePct: 25 });
    const provider = (fastLaneService as unknown as { provider: { call: ethers.JsonRpcProvider["call"] } }).provider;
    const originalCall = provider.call;
    provider.call = async () => ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint256[]"], [[1_000_000_000_000_000n, 2_000_000_000_000_000n]],
    );
    try {
      const pricing = await fetch(base + "/pricing?channel=api&monthlyTxCount=100000&payFeeInPqa=true&partnerId=test-partner");
      assert.equal(pricing.status, 200);
      const data = await pricing.json() as FastLaneFeeModel;
      assert.equal(data.relayerFeeUsd, "$0.009");
      assert.equal(data.partnerSharePct, 25);

      const quoteRes = await fetch(base + "/quote?tokenIn=tBNB&tokenOut=BUSD&amountIn=0.001&payFeeInPqa=true");
      assert.equal(quoteRes.status, 200);
      const quote = await quoteRes.json() as { feeModel: FastLaneFeeModel };
      assert.equal(quote.feeModel.channel, "retail");
      assert.equal(quote.feeModel.relayerFeeUsd, "$0.018");

      const apiQuoteRes = await fetch(base + "/quote?tokenIn=tBNB&tokenOut=BUSD&amountIn=0.001&channel=api&monthlyTxCount=1000000");
      const apiQuote = await apiQuoteRes.json() as { feeModel: FastLaneFeeModel };
      assert.equal(apiQuote.feeModel.relayerFeeUsd, "$0.005");

      for (const query of ["channel=other", "monthlyTxCount=-1", "monthlyTxCount=1.5", "payFeeInPqa=yes", "partnerId=unknown", "channel=api&channel=retail"]) {
        assert.equal((await fetch(base + "/pricing?" + query)).status, 400, query);
        assert.equal((await fetch(base + "/quote?" + query)).status, 400, query);
      }
    } finally {
      provider.call = originalCall;
      fastLaneService.partnerConfigs.delete("test-partner");
      await new Promise<void>((resolve, reject) => server.close((err) => err ? reject(err) : resolve()));
    }
  });
});
