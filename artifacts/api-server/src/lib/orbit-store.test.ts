import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OrbitIndex } from "./orbit.ts";
import { ORBIT_SNAPSHOT } from "./orbit-snapshot.ts";
import { OrbitStore, fileBackend, mergeStored, type StoredOrbit } from "./orbit-store.ts";

test("persisted orbit snapshots survive restarts and never lose transactions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "orbit-store-"));
  try {
    const path = join(dir, "orbit.json");
    const backend = fileBackend(path);
    const extra = { ...ORBIT_SNAPSHOT.transactions[0]!, hash: "0x" + "ab".repeat(32), block: ORBIT_SNAPSHOT.scannedToBlock + 1 };
    const initial: StoredOrbit = { chainId: 97, updatedAt: new Date().toISOString(), snapshot: ORBIT_SNAPSHOT };
    const newer: StoredOrbit = {
      chainId: 97,
      updatedAt: new Date().toISOString(),
      snapshot: { ...ORBIT_SNAPSHOT, scannedToBlock: ORBIT_SNAPSHOT.scannedToBlock + 10, transactions: [...ORBIT_SNAPSHOT.transactions, extra] },
    };
    await backend.save(newer);
    await backend.save(initial);
    const saved = backend.loadSync()!;
    assert.equal(saved.snapshot.transactions.length, ORBIT_SNAPSHOT.transactions.length + 1);
    assert.equal(saved.snapshot.scannedToBlock, newer.snapshot.scannedToBlock);
    assert.deepEqual(mergeStored(saved, initial).snapshot, saved.snapshot);

    let calls = 0;
    const rpc = async () => { calls++; throw new Error("rpc down"); };
    const store = new OrbitStore(new OrbitIndex(rpc, ORBIT_SNAPSHOT), backend, saved);
    assert.equal(JSON.parse(store.read().body).total, ORBIT_SNAPSHOT.transactions.length + 1);
    await store.tick();
    assert.equal(calls, 0, "a recently refreshed shared snapshot is reused");

    const offline = new OrbitStore(new OrbitIndex(rpc, ORBIT_SNAPSHOT), {
      async load() { return { ...saved, updatedAt: "2020-01-01T00:00:00.000Z" }; },
      async save(d) { throw new Error("should not overwrite storage after a failed scan " + d.chainId); },
    });
    await offline.tick();
    const p = JSON.parse(offline.read().body);
    assert.equal(p.total, ORBIT_SNAPSHOT.transactions.length + 1);
    assert.equal(p.stale, true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
