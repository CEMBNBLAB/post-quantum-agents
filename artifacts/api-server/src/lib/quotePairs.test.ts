import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import express from "express";
import { createQuotePairsRouter } from "./quotePairs.ts";
import { STOCK_CURVE } from "./stock-curve-deployment.ts";

test("GET /launchpad/quote-pairs returns the registry with the deployed addresses", async () => {
  const app = express();
  app.use(createQuotePairsRouter(STOCK_CURVE));
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const res = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/launchpad/quote-pairs`);
  const body = await res.json() as { chainId: number; stockCurve: string | null; pairs: Array<Record<string, unknown>>; mainnet: { chainId: number; network: string; deployed: boolean; stockCurve: string | null; quotes: Record<string, Record<string, unknown>> } };
  server.close();
  assert.equal(res.status, 200);
  assert.equal(body.chainId, 97);
  assert.equal(body.stockCurve, STOCK_CURVE.address);
  assert.deepEqual(body.pairs.map((p) => p["symbol"]), ["BNB", "bNVDA", "bAAPL", "bMSFT", "bTSLA", "bSPY"]);
  assert.equal(body.pairs[1]!["chapelTestnet"], STOCK_CURVE.quotes.bNVDA);
  for (const p of body.pairs) assert.deepEqual([p["riskTier"], p["mainnetAddress"], p["decimals"]], ["Blue-Chip · Non-Rebasing Verified", null, 18]);
  assert.deepEqual(body.pairs.map((p) => p["mainnetSymbol"]), ["BNB", "NVDAB", "AAPLB", "MSFTB", "TSLAB", "SPYB"]);
  assert.deepEqual(body.pairs.map((p) => p["underlying"]), ["BNB", "NVIDIA", "Apple", "Microsoft", "Tesla", "S&P 500"]);
  for (const p of body.pairs) assert.equal(p["network"], "bsc-chapel-testnet");
  assert.deepEqual([body.mainnet.chainId, body.mainnet.network, body.mainnet.deployed, body.mainnet.stockCurve], [56, "bsc-mainnet", false, null]);
  assert.deepEqual(Object.keys(body.mainnet.quotes), ["NVDAB", "AAPLB", "MSFTB", "TSLAB", "SPYB"]);
  for (const q of Object.values(body.mainnet.quotes)) assert.deepEqual([q["address"], q["status"], q["decimals"]], [null, "pending-mainnet-deployment", 18]);
});

test("the API and the web app record the same deployment", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  assert.equal(read("./stock-curve-deployment.ts"), read("../../../post-quantum-agents/src/lib/onchain/stock-curve-deployment.ts"));
});
