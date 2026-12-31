
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { ethers } from "ethers";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import {
  FLAP_PORTAL,
  FastLaneService,
  JUDGE_DEMO_LIMITS,
  JUDGE_DEMO_TOKEN,
  JUDGE_DEMO_VAULT,
  JudgeDemoLimiter,
  assertJudgeDemoIntent,
  assertJudgeDemoRequest,
  bytesToHex,
  encodeFlapBuy,
  encryptForRelayerHybrid,
  judgeDemoAmountWei,
  loadJudgeDemoOwnerKey,
  verifyMlDsa65Digest,
} from "./fastlane.ts";

const amount = ethers.parseEther("0.0005");

describe("Flap judge demo guards", () => {
  it("uses a fixed configured amount within 0.0001 to 0.001 tBNB", () => {
    const old = process.env.FASTLANE_FLAP_DEMO_AMOUNT;
    try {
      delete process.env.FASTLANE_FLAP_DEMO_AMOUNT;
      assert.equal(judgeDemoAmountWei(), amount);
      for (const ok of ["0.0001", "0.001"]) {
        process.env.FASTLANE_FLAP_DEMO_AMOUNT = ok;
        assert.equal(judgeDemoAmountWei(), ethers.parseEther(ok));
      }
      for (const bad of ["0", "0.00001", "0.002", "1", "-0.001", "abc"]) {
        process.env.FASTLANE_FLAP_DEMO_AMOUNT = bad;
        assert.throws(() => judgeDemoAmountWei());
      }
      assert.doesNotThrow(() => assertJudgeDemoRequest({}));
      for (const body of [{ amountIn: "1" }, { target: ethers.ZeroAddress }, { chainId: 56 }, [], "x"]) {
        assert.throws(() => assertJudgeDemoRequest(body));
      }
    } finally {
      if (old === undefined) delete process.env.FASTLANE_FLAP_DEMO_AMOUNT;
      else process.env.FASTLANE_FLAP_DEMO_AMOUNT = old;
    }
  });

  it("allows only the fixed vault, token, amount, chain and Flap Portal", () => {
    const data = encodeFlapBuy({ token: JUDGE_DEMO_TOKEN, inputAmountWei: amount, minOutputAmountWei: 1n });
    const good = { target: FLAP_PORTAL, vaultAddress: JUDGE_DEMO_VAULT, valueWei: amount.toString(), data, chainId: 97 };
    assert.doesNotThrow(() => assertJudgeDemoIntent(good));
    assert.throws(() => assertJudgeDemoIntent({ ...good, chainId: 56 }));
    assert.throws(() => assertJudgeDemoIntent({ ...good, target: "0xD99D1c33F9fC3444f8101754aBC46c52416550D1" }));
    assert.throws(() => assertJudgeDemoIntent({ ...good, vaultAddress: "0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F" }));
    assert.throws(() => assertJudgeDemoIntent({ ...good, valueWei: (amount * 2n).toString() }));
    const other = encodeFlapBuy({ token: "0x1f71A04453C0919152d2Fa47fa9f072bd5ed7777", inputAmountWei: amount, minOutputAmountWei: 1n });
    assert.throws(() => assertJudgeDemoIntent({ ...good, data: other }));
  });

  it("enforces per-IP, global and persistent daily limits", () => {
    const dir = mkdtempSync(join(tmpdir(), "flap-demo-limit-"));
    try {
      const file = join(dir, "limits.json");
      const limiter = new JudgeDemoLimiter(() => file);
      let now = Date.UTC(2027, 0, 1, 12, 0, 0);
      limiter.reserve("ip-a", now);
      assert.throws(() => limiter.reserve("ip-a", now + 3000), /wait a minute/);
      for (let i = 1; i < JUDGE_DEMO_LIMITS.perIpDaily; i++) {
        now += 61_000;
        limiter.reserve("ip-a", now);
      }
      now += 61_000;
      assert.throws(() => limiter.reserve("ip-a", now), /your connection/);

      assert.throws(() => {
        limiter.reserve("ip-b", now + 1);
        limiter.reserve("ip-c", now + 2);
      }, /busy/);
      for (let i = 1; i < JUDGE_DEMO_LIMITS.globalPerMinute; i++) limiter.reserve("global-" + i, now + 1 + i * 2100);
      assert.throws(() => limiter.reserve("global-extra", now + 50_000), /busy/);

      let count = JUDGE_DEMO_LIMITS.dailyCap - limiter.remaining(now);
      let n = 0;
      while (count < JUDGE_DEMO_LIMITS.dailyCap) {
        now += 61_000;
        limiter.reserve("day-" + n++, now);
        count++;
      }
      const restarted = new JudgeDemoLimiter(() => file);
      assert.equal(restarted.remaining(now), 0);
      assert.throws(() => restarted.reserve("another", now + 61_000), /Today's judge demo limit/);
      assert.equal(restarted.remaining(Date.UTC(2027, 0, 2, 0, 0, 1)), JUDGE_DEMO_LIMITS.dailyCap);

      writeFileSync(file, "broken");
      assert.throws(() => restarted.reserve("x", now), /could not be read/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("loads the demo key only from protected server configuration", () => {
    const dir = mkdtempSync(join(tmpdir(), "flap-demo-key-"));
    const oldEnv = process.env.FASTLANE_FLAP_DEMO_OWNER_KEY;
    const oldFile = process.env.FASTLANE_FLAP_DEMO_OWNER_KEY_FILE;
    try {
      delete process.env.FASTLANE_FLAP_DEMO_OWNER_KEY;
      const kp = ml_dsa65.keygen(randomBytes(32));
      const json = JSON.stringify({ publicKeyHex: bytesToHex(kp.publicKey), secretKeyHex: bytesToHex(kp.secretKey) });
      const file = join(dir, "key.json");
      writeFileSync(file, json, { mode: 0o600 });
      process.env.FASTLANE_FLAP_DEMO_OWNER_KEY_FILE = file;
      assert.equal(loadJudgeDemoOwnerKey()?.publicKeyHex, bytesToHex(kp.publicKey));
      chmodSync(file, 0o644);
      assert.equal(loadJudgeDemoOwnerKey(), null);
      process.env.FASTLANE_FLAP_DEMO_OWNER_KEY = json;
      assert.equal(loadJudgeDemoOwnerKey()?.publicKeyHex, bytesToHex(kp.publicKey));
    } finally {
      if (oldEnv === undefined) delete process.env.FASTLANE_FLAP_DEMO_OWNER_KEY; else process.env.FASTLANE_FLAP_DEMO_OWNER_KEY = oldEnv;
      if (oldFile === undefined) delete process.env.FASTLANE_FLAP_DEMO_OWNER_KEY_FILE; else process.env.FASTLANE_FLAP_DEMO_OWNER_KEY_FILE = oldFile;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("refuses to sign on a chain other than BSC testnet and is disabled without a key", async () => {
    const service = new FastLaneService("http://127.0.0.1:1");
    const limiter = new JudgeDemoLimiter();
    const oldEnv = process.env.FASTLANE_FLAP_DEMO_OWNER_KEY;
    const oldFile = process.env.FASTLANE_FLAP_DEMO_OWNER_KEY_FILE;
    try {
      delete process.env.FASTLANE_FLAP_DEMO_OWNER_KEY;
      delete process.env.FASTLANE_FLAP_DEMO_OWNER_KEY_FILE;
      (service as any).provider = { send: async () => "0x38" };
      await assert.rejects(() => service.prepareJudgeDemoBuy({}, "ip", limiter), /only on BSC testnet/);
      (service as any).provider = { send: async () => "0x61" };
      await assert.rejects(() => service.prepareJudgeDemoBuy({}, "ip", limiter), /not enabled/);
      assert.equal(limiter.remaining(), JUDGE_DEMO_LIMITS.dailyCap);
    } finally {
      if (oldEnv !== undefined) process.env.FASTLANE_FLAP_DEMO_OWNER_KEY = oldEnv;
      if (oldFile !== undefined) process.env.FASTLANE_FLAP_DEMO_OWNER_KEY_FILE = oldFile;
    }
  });

  it("signs a simulated demo buy without returning the secret and requires encrypted submission", async () => {
    const kp = ml_dsa65.keygen(randomBytes(32));
    const publicKeyHex = bytesToHex(kp.publicKey);
    const secretKeyHex = bytesToHex(kp.secretKey);
    const relayer = ethers.Wallet.createRandom();
    const old = {
      key: process.env.FASTLANE_FLAP_DEMO_OWNER_KEY,
      relayer: process.env.FASTLANE_RELAYER_PRIVATE_KEY,
    };
    const vaultIface = new ethers.Interface([
      "function allowedTargets(address) view returns (bool)",
      "function ownerPublicKey() view returns (bytes)",
      "function frozen() view returns (bool)",
      "function usedNonces(uint256) view returns (bool)",
      "function perTxLimitWei() view returns (uint256)",
      "function dailyLimitWei() view returns (uint256)",
      "function dailySpentWei() view returns (uint256)",
      "function currentDay() view returns (uint256)",
      "function executeWithPQ(uint256 nonce, address target, uint256 value, bytes data, uint256 deadline, bytes pqSignature) returns (bool isDuress, uint256 transferred)",
    ]);
    const portalIface = new ethers.Interface([
      "function quoteExactInput((address inputToken, address outputToken, uint256 inputAmount) params) returns (uint256 outputAmount)",
    ]);
    const tokenIface = new ethers.Interface(["function symbol() view returns (string)", "function decimals() view returns (uint8)"]);
    const provider = new ethers.AbstractProvider(97);
    let broadcasts = 0;
    const p = provider as any;
    p._perform = async () => { throw new Error("unsupported"); };
    p.resolveName = async (n: string) => n;
    p.getNetwork = async () => ethers.Network.from(97);
    p.send = async (method: string) => {
      if (method === "eth_chainId") return "0x61";
      throw new Error("unsupported " + method);
    };
    p.getBalance = async () => ethers.parseEther("0.02");
    p.getBlock = async () => ({ timestamp: Math.floor(Date.now() / 1000) });
    p.broadcastTransaction = async () => { broadcasts++; throw new Error("no broadcast in tests"); };
    p.call = async (tx: { to: string; data: string }) => {
      const to = tx.to.toLowerCase();
      if (to === JUDGE_DEMO_VAULT.toLowerCase()) {
        const parsed = vaultIface.parseTransaction({ data: tx.data })!;
        const name = parsed.name;
        let value: unknown;
        if (name === "allowedTargets") value = String(parsed.args[0]).toLowerCase() === FLAP_PORTAL.toLowerCase();
        else if (name === "ownerPublicKey") value = publicKeyHex;
        else if (name === "frozen" || name === "usedNonces") value = false;
        else if (name === "perTxLimitWei") value = ethers.parseEther("0.01");
        else if (name === "dailyLimitWei") value = ethers.parseEther("0.02");
        else if (name === "executeWithPQ") return vaultIface.encodeFunctionResult(name, [false, amount]);
        else value = 0n;
        return vaultIface.encodeFunctionResult(name, [value]);
      }
      if (to === FLAP_PORTAL.toLowerCase()) return portalIface.encodeFunctionResult("quoteExactInput", [ethers.parseEther("100")]);
      if (to === JUDGE_DEMO_TOKEN.toLowerCase()) {
        const parsed = tokenIface.parseTransaction({ data: tx.data })!;
        return tokenIface.encodeFunctionResult(parsed.name, [parsed.name === "symbol" ? "PSEAL" : 18]);
      }
      throw new Error("unknown contract");
    };
    const service = new FastLaneService("http://127.0.0.1:1");
    (service as any).provider = provider;
    try {
      process.env.FASTLANE_FLAP_DEMO_OWNER_KEY = JSON.stringify({ publicKeyHex, secretKeyHex });
      process.env.FASTLANE_RELAYER_PRIVATE_KEY = relayer.privateKey;
      const signed = await service.prepareJudgeDemoBuy({}, "test-ip", new JudgeDemoLimiter());
      const serialized = JSON.stringify(signed);
      assert.equal(serialized.includes(secretKeyHex.slice(2)), false);
      assert.equal(signed.payload.target, FLAP_PORTAL);
      assert.equal(signed.payload.valueWei, amount.toString());
      assert.equal(verifyMlDsa65Digest(signed.payload.intentDigest, publicKeyHex, signed.payload.pqSignatureHex), true);
      await assert.rejects(() => service.submit(signed.payload), /encrypted Flap buy flow/);
      await assert.rejects(() => service.submitEncrypted(encryptForRelayerHybrid({ ...signed.payload, mode: "vault_swap" }, service.getKemPublicKey())), /encrypted Flap buy flow/);
      assert.equal(broadcasts, 0);

      const matched = await service.inspectFlapVault({ publicKeys: [publicKeyHex], vaultAddresses: [JUDGE_DEMO_VAULT] });
      assert.equal(matched.matched, true);
      const other = ml_dsa65.keygen(randomBytes(32));
      const none = await service.inspectFlapVault({ publicKeys: [bytesToHex(other.publicKey)], vaultAddresses: [JUDGE_DEMO_VAULT] });
      assert.equal(none.matched, false);
      assert.match(none.message, /No matching Fast Lane vault/);
    } finally {
      if (old.key === undefined) delete process.env.FASTLANE_FLAP_DEMO_OWNER_KEY; else process.env.FASTLANE_FLAP_DEMO_OWNER_KEY = old.key;
      if (old.relayer === undefined) delete process.env.FASTLANE_RELAYER_PRIVATE_KEY; else process.env.FASTLANE_RELAYER_PRIVATE_KEY = old.relayer;
      provider.destroy();
    }
  });
});
