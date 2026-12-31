import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ethers } from "ethers";
import {
  FLAP_PORTAL,
  assertFlapLaunchBuyCall,
  decodeFlapBuy,
  encodeFlapBuy,
  computeFlapMinOut,
} from "./fastlane.ts";
import { FastLaneService, encryptForRelayerHybrid } from "./fastlane.ts";

const TOKEN = "0xA85Ff926c152383C344e5eD0Cf6b961da4437777";

describe("Flap launch buy path", () => {
  it("encodes Portal swapExactInput for a native tBNB buy", () => {
    const data = encodeFlapBuy({
      token: TOKEN,
      inputAmountWei: 10n ** 15n,
      minOutputAmountWei: 123n,
    });
    assert.equal(data.slice(0, 10), "0xef7ec2e7");
    const decoded = decodeFlapBuy(data);
    assert.equal(decoded.inputToken, ethers.ZeroAddress);
    assert.equal(decoded.outputToken, ethers.getAddress(TOKEN));
    assert.equal(decoded.inputAmount, 10n ** 15n);
    assert.equal(decoded.minOutputAmount, 123n);
    const checked = assertFlapLaunchBuyCall({ target: FLAP_PORTAL, valueWei: 10n ** 15n, data });
    assert.equal(checked.outputToken, ethers.getAddress(TOKEN));
  });

  it("rejects a non-Portal target, a value mismatch, and a non-buy selector", () => {
    const data = encodeFlapBuy({ token: TOKEN, inputAmountWei: 1000n, minOutputAmountWei: 1n });
    assert.throws(
      () => assertFlapLaunchBuyCall({ target: "0xD99D1c33F9fC3444f8101754aBC46c52416550D1", valueWei: 1000n, data }),
      /TARGET_NOT_FLAP_PORTAL/,
    );
    assert.throws(
      () => assertFlapLaunchBuyCall({ target: FLAP_PORTAL, valueWei: 999n, data }),
      /FLAP_BUY_VALUE_MISMATCH/,
    );
    assert.throws(
      () => assertFlapLaunchBuyCall({ target: FLAP_PORTAL, valueWei: 1000n, data: "0x7ff36ab5" }),
      /NOT_FLAP_SWAP_EXACT_INPUT/,
    );
  });

  it("applies slippage to the Flap quote", () => {
    assert.equal(computeFlapMinOut(10_000n, 100), 9_900n);
  });

  it("rejects an encrypted Flap buy aimed at PancakeSwap before any broadcast", async () => {
    const service = new FastLaneService("https://bsc-testnet-rpc.publicnode.com");
    const data = encodeFlapBuy({ token: TOKEN, inputAmountWei: 1000n, minOutputAmountWei: 1n });
    const packet = encryptForRelayerHybrid(
      {
        mode: "flap_launch_buy",
        vaultAddress: "0x4273bE6a3a7D81355fd68588E8D2C6d17393FDb3",
        nonce: "1",
        target: "0xD99D1c33F9fC3444f8101754aBC46c52416550D1",
        valueWei: "1000",
        data,
        deadline: 1_900_000_000,
        pqPublicKeyHex: "0x00",
        pqSignatureHex: "0x00",
      },
      service.getKemPublicKey(),
    );
    const result = await service.submitEncrypted(packet);
    assert.equal(result.ok, false);
    assert.equal(result.receipt.payload.mode, "flap_launch_buy");
    assert.equal(result.error, "TARGET_NOT_FLAP_PORTAL");
    assert.equal(result.txHash, null);
  });
});
