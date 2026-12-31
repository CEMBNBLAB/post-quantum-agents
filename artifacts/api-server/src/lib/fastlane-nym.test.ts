import assert from "node:assert/strict";
import {describe, it, beforeEach, afterEach } from "node:test";
import {
  FailClosedNymTransport,
  NYM_FLOW_INVENTORY,
  NymRoutingError,
  type NymTransportDeps,
  getNymStatus,
  readNymDataFile,
} from "./fastlane-nym.ts";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

describe("PQ Fast Lane over Nym transport guards", () => {
  it("refuses calls before the tunnel is ready (no clearnet fallback)", async () => {
    const t = new FailClosedNymTransport({ setupTunnel: async () => {}, mixFetch: async () => json({}) });
    await assert.rejects(t.fetchOverMixnet("https://api.ipify.org"), (e: unknown) => e instanceof NymRoutingError && e.code === "NYM_TUNNEL_NOT_READY");
  });

  it("blocks plain HTTP and hosts outside the allowlist", async () => {
    const t = new FailClosedNymTransport({ setupTunnel: async () => {}, mixFetch: async () => json({}) });
    await t.connect();
    await assert.rejects(t.fetchOverMixnet("http://api.ipify.org"), (e: unknown) => e instanceof NymRoutingError && e.code === "NYM_PLAINTEXT_HTTP_BLOCKED");
    await assert.rejects(t.fetchOverMixnet("https://tracker.example.com/x"), (e: unknown) => e instanceof NymRoutingError && e.code === "NYM_HOST_NOT_ALLOWLISTED");
  });

  it("trips the circuit breaker when the exit IP equals the server IP", async () => {
    const t = new FailClosedNymTransport({
      setupTunnel: async () => {},
      mixFetch: async () => json({ ip: "203.0.113.7" }),
      clearnetFetch: async () => json({ ip: "203.0.113.7" }),
    });
    await t.connect();
    await assert.rejects(t.verifyNoBypass(), (e: unknown) => e instanceof NymRoutingError && e.code === "NYM_ROUTING_BYPASS_DETECTED");
    await assert.rejects(
      t.jsonRpc("https://data-seed-prebsc-1-s1.bnbchain.org:8545", "eth_blockNumber"),
      (e: unknown) => e instanceof NymRoutingError && e.code === "NYM_CIRCUIT_BREAKER_OPEN",
    );
  });

  it("passes the bypass check and reads JSON-RPC over the mixnet when IPs differ", async () => {
    const t = new FailClosedNymTransport({
      setupTunnel: async () => {},
      mixFetch: async (url) => (url.includes("ipify") ? json({ ip: "198.51.100.9" }) : json({ jsonrpc: "2.0", id: 1, result: "0x10" })),
      clearnetFetch: async () => json({ ip: "203.0.113.7" }),
    });
    await t.connect();
    const check = await t.verifyNoBypass();
    assert.equal(check.passed, true);
    const r = await t.jsonRpc<string>("https://data-seed-prebsc-1-s1.bnbchain.org:8545", "eth_blockNumber");
    assert.equal(r.result, "0x10");
  });
});

describe("PQ Fast Lane over Nym status data", () => {
  it("lists mixnet flows and explains every clearnet exception", () => {
    assert.ok(NYM_FLOW_INVENTORY.filter((f) => f.route === "mixnet").length >= 5);
    for (const f of NYM_FLOW_INVENTORY) assert.ok(f.justification.length > 20, f.id);
  });

  it("serves the recorded live proof and routing report from nym-data", () => {
    const status = getNymStatus();
    assert.equal(status.mode, "PQ Fast Lane over Nym");
    assert.ok(status.proof, "proof should be bundled in nym-data");
    assert.equal(status.routingReportAvailable, true);
    assert.ok((readNymDataFile("ROUTING-REPORT.md") ?? "").includes("Routing Report"));
  });
});


describe("PQ Fast Lane over Nym timeouts and recovery", () => {
  const originalFetch = globalThis.fetch;
  const directCalls: string[] = [];

  beforeEach(() => {
    directCalls.length = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      directCalls.push(String(input));
      return json({ ip: "203.0.113.7", result: "0x1" });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  const healthy = (overrides: Partial<NymTransportDeps> = {}): NymTransportDeps => ({
    setupTunnel: async () => {},
    mixFetch: async (url, init) => {
      if (url.includes("ipify")) return json({ ip: "198.51.100.9" });
      const body = JSON.parse(String(init?.body ?? "{}"));
      return json({ jsonrpc: "2.0", id: 1, result: body.method === "eth_call" ? "0x0" : "0x10" });
    },
    clearnetFetch: async () => json({ ip: "203.0.113.7" }),
    startupTimeoutMs: 30,
    requestTimeoutMs: 30,
    ...overrides,
  });

  const cases: { name: string; code?: string; make: (dispose: () => void) => NymTransportDeps }[] = [
    {
      name: "startup timeout",
      code: "NYM_STARTUP_TIMEOUT",
      make: (dispose) => healthy({ setupTunnel: () => new Promise(() => {}), dispose }),
    },
    {
      name: "startup failure",
      make: (dispose) => healthy({ setupTunnel: async () => { throw new Error("startup failed"); }, dispose }),
    },
    {
      name: "request timeout",
      code: "NYM_REQUEST_TIMEOUT",
      make: (dispose) => healthy({ mixFetch: () => new Promise(() => {}), dispose }),
    },
    {
      name: "request failure",
      make: (dispose) => healthy({
        mixFetch: async () => { throw new Error("hyper error: operation was canceled"); },
        dispose,
      }),
    },
    {
      name: "late opBNB request timeout",
      code: "NYM_REQUEST_TIMEOUT",
      make: (dispose) => {
        const h = healthy({ dispose });
        return {
          ...h,
          mixFetch: (url, init) => url.includes("opbnb") ? new Promise(() => {}) : h.mixFetch(url, init),
        };
      },
    },
  ];

  for (const c of cases) {
    it("resets after " + c.name + ", fails closed, and starts a fresh tunnel on retry", async () => {
      // Use a fresh module instance so each case has its own shared tunnel.
      const m = await import("./fastlane-nym.ts?case=" + encodeURIComponent(c.name));
      let disposed = 0;
      await assert.rejects(
        m.runPrivateRpcCheck(async () => c.make(() => { disposed++; }), Date.now() + 60_000),
        (err: unknown) => !c.code || (err instanceof m.NymRoutingError && err.code === c.code),
      );
      assert.equal(disposed, 1);
      // Diagnostic clearnet RPC timings only happen after the matching mixnet read succeeds.
      assert.equal(directCalls.filter((u) => u.includes("opbnb")).length, 0);
      if (c.name !== "late opBNB request timeout") assert.deepEqual(directCalls, []);

      let created = 0;
      const retry = await m.runPrivateRpcCheck(async () => {
        created++;
        return healthy({ dispose: () => { disposed++; } });
      }, Date.now() + 120_000);
      assert.equal(retry.ok, true);
      assert.equal(retry.tunnelReused, false);
      assert.equal(created, 1);
    });
  }
});
