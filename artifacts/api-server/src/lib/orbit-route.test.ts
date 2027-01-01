import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { build } from "esbuild";
import express from "express";
import { ORBIT_SNAPSHOT } from "./orbit-snapshot.ts";
import { ORBIT_RPC_URL, ORBIT_FALLBACK_RPC_URL } from "./orbit.ts";

// The route imports "./orbit" without an extension, which the bundler resolves but node cannot.
// Bundle the route the same way the server build does, then call it over HTTP.
test("GET /api/orbit/transactions serves saved history and uses the fallback RPC", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-route-"));
  const out = join(dir, "route.mjs");
  const route = fileURLToPath(new URL("../routes/orbit.ts", import.meta.url));
  await build({
    entryPoints: [route],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: out,
    logLevel: "error",
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  });
  const originalFetch = globalThis.fetch;
  let rpcCalls = 0;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url !== ORBIT_RPC_URL && url !== ORBIT_FALLBACK_RPC_URL) return originalFetch(input, init);
    rpcCalls++;
    const req = JSON.parse(String(init?.body)) as { method: string; params: { fromBlock: string }[] };
    if (req.method === "eth_blockNumber") {
      return Response.json({ jsonrpc: "2.0", id: 1, result: "0x" + (ORBIT_SNAPSHOT.scannedToBlock + 103).toString(16) });
    }
    if (req.method === "eth_getLogs") {
      assert.ok(Number.parseInt(req.params[0]!.fromBlock, 16) > ORBIT_SNAPSHOT.scannedToBlock);
      if (url === ORBIT_RPC_URL) return Response.json({ jsonrpc: "2.0", id: 1, error: { code: 4444, message: "pruned history unavailable" } });
      return Response.json({ jsonrpc: "2.0", id: 1, result: [] });
    }
    throw new Error("Unexpected RPC method " + req.method);
  }) as typeof fetch;
  const app = express();
  const server = app.listen(0);
  const mockedFetch = globalThis.fetch;
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => { release = resolve; });
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === ORBIT_RPC_URL || url === ORBIT_FALLBACK_RPC_URL) await blocked;
    return mockedFetch(input, init);
  }) as typeof fetch;
  delete process.env.DATABASE_URL;
  process.env.ORBIT_SNAPSHOT_PATH = join(dir, "snapshot.json");
  let stop = () => {};
  try {
    const { default: orbitRouter, orbitStore } = await import(pathToFileURL(out).href);
    stop = () => orbitStore.stop();
    app.use("/api", orbitRouter);
    const { port } = server.address() as { port: number };
    const res = await originalFetch("http://127.0.0.1:" + port + "/api/orbit/transactions");
    const body = (await res.json()) as { chainId?: number; network?: string; total?: number; stale?: boolean; transactions?: { url: string; hash: string }[] };
    assert.equal(res.status, 200);
    assert.equal(body.chainId, 97);
    assert.equal(body.network, "BSC testnet");
    assert.equal(body.stale, false);
    assert.ok(Array.isArray(body.transactions));
    assert.equal(body.total, ORBIT_SNAPSHOT.transactions.length);
    assert.equal(body.total, body.transactions!.length);
    assert.ok(body.total! >= 51);
    for (const tx of body.transactions!) assert.equal(tx.url, "https://testnet.bscscan.com/tx/" + tx.hash);
    assert.match(res.headers.get("cache-control") ?? "", /max-age=30/);
    // The snapshot was served even though every blockchain request was still blocked.
    assert.equal(rpcCalls, 0);
    release();
    await orbitStore.tick();
    const updated = await originalFetch("http://127.0.0.1:" + port + "/api/orbit/transactions");
    const after = (await updated.json()) as { scannedToBlock: number; stale: boolean };
    assert.equal(updated.status, 200);
    assert.equal(after.stale, false);
    assert.equal(after.scannedToBlock, ORBIT_SNAPSHOT.scannedToBlock + 100);
    const saved = JSON.parse(readFileSync(join(dir, "snapshot.json"), "utf8"));
    assert.equal(saved.snapshot.scannedToBlock, ORBIT_SNAPSHOT.scannedToBlock + 100);

    const calls = rpcCalls;
    const again = await originalFetch("http://127.0.0.1:" + port + "/api/orbit/transactions");
    assert.equal(again.status, 200);
    await again.arrayBuffer();
    const conditional = await originalFetch("http://127.0.0.1:" + port + "/api/orbit/transactions", {
      headers: { "If-None-Match": updated.headers.get("etag") ?? "" },
    });
    assert.equal(conditional.status, 304);
    assert.equal(rpcCalls, calls, "cached responses do not call the RPC again");
  } finally {
    release();
    stop();
    delete process.env.ORBIT_SNAPSHOT_PATH;
    globalThis.fetch = originalFetch;
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
