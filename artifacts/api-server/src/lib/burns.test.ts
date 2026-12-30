import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { BURNS, LEDGER_SUM_WEI, formatPqa, percentOfFixedSupply } from "@workspace/hub-protocol/burns";
import { BSC_RPCS, createBurnTracker, createBurnsRouter } from "./burns.ts";

const E18 = 10n ** 18n;
const SUPPLY = 1_000_000_000n * E18;

/** A fake RPC. `bad` says which URLs fail; `calls` records every request. */
function fake({ splitter = "", stats = {} as Record<string, bigint>, dead = LEDGER_SUM_WEI, supply = SUPPLY, chainId = 56n, bad = (_url: string) => false } = {}) {
  const state = { dead, supply, chainId, bad, calls: [] as { url: string; method: string; data?: string }[], time: 1_000_000 };
  const request = (async (url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body)) as { method: string; params: Array<{ data: string; to?: string }> };
    state.calls.push({ url, method, data: params[0]?.data });
    assert.ok(init.signal, "every request has a timeout");
    if (state.bad(url)) throw new Error("down");
    if (splitter && params[0]?.to === splitter) {
      const stat = stats[params[0].data];
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: stat === undefined ? "0x" : `0x${stat.toString(16).padStart(64, "0")}` }));
    }
    const value = method === "eth_chainId" ? state.chainId : method === "eth_blockNumber" ? 141_972_000n : params[0]!.data === "0x18160ddd" ? state.supply : state.dead;
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: `0x${value.toString(16)}` }));
  }) as unknown as typeof fetch;
  return { state, tracker: createBurnTracker({ fetch: request, now: () => state.time, splitter }) };
}

test("amounts and percentages round half up with bigint math", () => {
  assert.equal(formatPqa(2261022836671367471762740n), "2261022.84");
  assert.equal(formatPqa(5n * 10n ** 15n), "0.01");
  assert.equal(formatPqa(5n * 10n ** 15n - 1n), "0.00");
  assert.equal(formatPqa(999999999n * E18 + 995n * 10n ** 15n), "1000000000.00");
  assert.equal(percentOfFixedSupply(LEDGER_SUM_WEI), "0.2947");
  assert.equal(percentOfFixedSupply(500n * E18), "0.0001");
  assert.equal(percentOfFixedSupply(SUPPLY), "100.0000");
});

test("a live reading gives the burned and circulating amounts and checks them against the ledger", async () => {
  const { state, tracker } = fake();
  const r = await tracker.get();
  assert.deepEqual([r.chainId, r.source, r.blockNumber, r.fixedSupply], [56, "live", 141_972_000, "1000000000"]);
  assert.equal(r.deadBalance.formatted, "2947383.30");
  assert.equal(r.totalBurned.raw, LEDGER_SUM_WEI.toString());
  assert.equal(r.burnedPercentOfFixedSupply, 0.2947);
  assert.equal(r.netCirculatingSupply.raw, (SUPPLY - LEDGER_SUM_WEI).toString());
  assert.equal(r.netCirculatingSupply.formatted, "997052616.70");
  assert.equal(r.ledgerMatchesDeadBalance, true);
  assert.equal(r.updatedAt, new Date(state.time).toISOString());
  assert.deepEqual(r.burns.map((b) => [b.index, b.amount, b.block]), [[1, "1068230.72", 141849723], [2, "1192792.12", 141971986], [3, "686360.46", 142257832]]);
  assert.equal(state.calls.find((c) => c.data?.startsWith("0x70a08231"))!.data, `0x70a08231${"dead".padStart(64, "0")}`);
});

test("a balance the ledger does not explain is reported as a mismatch", async () => {
  const r = await fake({ dead: LEDGER_SUM_WEI + 1n }).tracker.get();
  assert.equal(r.ledgerMatchesDeadBalance, false);
  assert.equal(r.ledgerSum.raw, LEDGER_SUM_WEI.toString());
});

test("answers are cached for 60 seconds and concurrent requests share one read", async () => {
  const { state, tracker } = fake();
  const [a, b] = await Promise.all([tracker.get(), tracker.get()]);
  assert.equal(a, b);
  assert.equal(state.calls.length, 4);
  state.time += 59_999;
  await tracker.get();
  assert.equal(state.calls.length, 4);
  state.time += 1;
  await tracker.get();
  assert.equal(state.calls.length, 8);
});

test("RPCs are tried in order, and a wrong chain is skipped", async () => {
  const down = fake({ bad: (url) => url !== BSC_RPCS[2] });
  assert.equal((await down.tracker.get()).source, "live");
  assert.deepEqual([...new Set(down.state.calls.map((c) => c.url))], BSC_RPCS.slice(0, 3));
  const wrong = fake({ chainId: 97n });
  assert.equal((await wrong.tracker.get()).source, "ledger-fallback");
  assert.deepEqual([...new Set(wrong.state.calls.map((c) => c.url))], BSC_RPCS);
});

test("when every RPC fails the last reading is served as stale, then recovers", async () => {
  const { state, tracker } = fake({ dead: 5n * E18 });
  const first = await tracker.get();
  state.bad = () => true;
  state.time += 60_000;
  const stale = await tracker.get();
  assert.deepEqual([stale.source, stale.deadBalance.formatted, stale.updatedAt], ["stale-cache", "5.00", first.updatedAt]);
  state.bad = () => false;
  state.time += 10_000;
  assert.equal((await tracker.get()).source, "live");
});

test("with no reading at all the endpoint answers 200 from the ledger, on both paths", async () => {
  const { tracker } = fake({ bad: () => true });
  const app = express();
  app.use(createBurnsRouter(tracker));
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  try {
    for (const path of ["/token/burns", "/burns"]) {
      const res = await fetch(base + path);
      assert.equal(res.status, 200);
      const body = (await res.json()) as Awaited<ReturnType<typeof tracker.get>>;
      assert.deepEqual([body.source, body.updatedAt, body.blockNumber, body.ledgerMatchesDeadBalance], ["ledger-fallback", null, null, null]);
      assert.equal(body.totalSupply.formatted, "1000000000.00");
      assert.equal(body.totalBurned.formatted, "2947383.30");
      assert.equal(body.burns.length, BURNS.length);
    }
  } finally {
    server.close();
  }
});

const SPLITTER = `0x${"5a".repeat(20)}`;
const STATS = { "0xa686f400": 3n, "0xc1f5138a": 9n * E18, "0x2cb8a2fa": 4n * E18, "0x6a47fcfd": 12345n * E18 };

test("without a splitter address the flywheel is staged, and nothing extra is read", async () => {
  for (const splitter of ["", "0x123", `0x${"0".repeat(40)}`]) {
    const { state, tracker } = fake({ splitter });
    const { flywheel } = await tracker.get();
    assert.deepEqual([flywheel.contractName, flywheel.status, flywheel.splitterAddress, state.calls.length], ["PQABuybackSplitter", "staged-ready", null, 4]);
    assert.deepEqual(flywheel.split, { buybackBps: 5000, devBps: 3000, relayerBps: 2000, minBuybackBps: 2500 });
    assert.deepEqual([flywheel.timelockHours, flywheel.burnDestination], [24, "0x000000000000000000000000000000000000dEaD"]);
    assert.deepEqual(flywheel.revenueSources.map((s) => [s.tag, s.name]), [["LAUNCHPAD", "Quantum Launchpad"], ["PQ_NFT", "Post-Quantum NFTs"], ["PRO_API", "Agent Studio Pro"], ["B2B_AUDIT", "B2B Quantum Audits"]]);
    assert.deepEqual(flywheel.onChainStats, { epochs: "0", totalBnbProcessed: "0", totalBuybackBnb: "0", totalPqaBurned: "0" });
  }
});

test("with a splitter address the flywheel is live and reads its counters", async () => {
  const { flywheel } = await fake({ splitter: SPLITTER, stats: STATS }).tracker.get();
  assert.deepEqual([flywheel.status, flywheel.splitterAddress], ["live", SPLITTER]);
  assert.deepEqual(flywheel.onChainStats, { epochs: "3", totalBnbProcessed: (9n * E18).toString(), totalBuybackBnb: (4n * E18).toString(), totalPqaBurned: (12345n * E18).toString() });
});

test("a failed flywheel read gives zeros and leaves the burn figures alone", async () => {
  const zero = { epochs: "0", totalBnbProcessed: "0", totalBuybackBnb: "0", totalPqaBurned: "0" };
  const partial = await fake({ splitter: SPLITTER, stats: { "0xa686f400": 3n } }).tracker.get();
  assert.deepEqual([partial.source, partial.totalBurned.formatted, partial.flywheel.status, partial.flywheel.onChainStats], ["live", "2947383.30", "live", zero]);
  const down = await fake({ splitter: SPLITTER, stats: STATS, bad: () => true }).tracker.get();
  assert.deepEqual([down.source, down.flywheel.status, down.flywheel.onChainStats], ["ledger-fallback", "live", zero]);
});
