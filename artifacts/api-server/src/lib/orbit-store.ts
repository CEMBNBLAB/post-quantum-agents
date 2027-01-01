import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import type { OrbitIndex, OrbitPayload, OrbitSnapshot } from "./orbit.ts";

export const ORBIT_BACKGROUND_MS = 3 * 60_000;

export interface StoredOrbit {
  chainId: 97;
  updatedAt: string;
  snapshot: OrbitSnapshot;
}

export interface OrbitBackend {
  load(): Promise<StoredOrbit | null>;
  save(data: StoredOrbit): Promise<StoredOrbit>;
}

function valid(value: unknown): StoredOrbit | null {
  const d = value as StoredOrbit | null;
  if (!d || d.chainId !== 97 || !d.snapshot || !Number.isSafeInteger(d.snapshot.scannedToBlock) ||
      !Array.isArray(d.snapshot.transactions) || !Array.isArray(d.snapshot.sources)) return null;
  return d;
}

export function mergeStored(a: StoredOrbit | null, b: StoredOrbit): StoredOrbit {
  if (!a) return b;
  const sources = new Map(a.snapshot.sources.map((s) => [s.address, s]));
  for (const s of b.snapshot.sources) if (!sources.has(s.address)) sources.set(s.address, s);
  const txs = new Map(a.snapshot.transactions.map((t) => [t.hash, t]));
  for (const t of b.snapshot.transactions) if (!txs.has(t.hash)) txs.set(t.hash, t);
  const newer = b.snapshot.scannedToBlock >= a.snapshot.scannedToBlock ? b : a;
  return {
    chainId: 97,
    updatedAt: newer.updatedAt,
    snapshot: {
      scannedToBlock: Math.max(a.snapshot.scannedToBlock, b.snapshot.scannedToBlock),
      sources: [...sources.values()],
      transactions: [...txs.values()].sort((x, y) => x.block - y.block || x.hash.localeCompare(y.hash)),
    },
  };
}

export function fileBackend(path: string) {
  const loadSync = (): StoredOrbit | null => {
    try {
      return valid(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      return null;
    }
  };
  return {
    loadSync,
    async load() { return loadSync(); },
    async save(data: StoredOrbit) {
      const merged = mergeStored(loadSync(), data);
      mkdirSync(dirname(path), { recursive: true });
      const temp = path + "." + process.pid + ".tmp";
      writeFileSync(temp, JSON.stringify(merged));
      renameSync(temp, path);
      return merged;
    },
  };
}

/** Shared durable storage: production Autoscale instances and restarts all read the same snapshot. */
function databaseBackend(): OrbitBackend {
  let ready: Promise<typeof import("@workspace/db")> | null = null;
  const get = () => {
    if (!ready) {
      ready = import("@workspace/db").then(async (db) => {
        await db.pool.query(`CREATE TABLE IF NOT EXISTS pq_orbit_snapshots (
          id integer PRIMARY KEY,
          data jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`);
        return db;
      }).catch((err) => {
        ready = null;
        throw err;
      });
    }
    return ready;
  };
  return {
    async load() {
      const { pool } = await get();
      const r = await pool.query("SELECT data FROM pq_orbit_snapshots WHERE id = 97");
      return valid(r.rows[0]?.data);
    },
    async save(data) {
      const { pool } = await get();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("INSERT INTO pq_orbit_snapshots (id, data) VALUES (97, $1::jsonb) ON CONFLICT (id) DO NOTHING", [JSON.stringify(data)]);
        const r = await client.query("SELECT data FROM pq_orbit_snapshots WHERE id = 97 FOR UPDATE");
        const merged = mergeStored(valid(r.rows[0]?.data), data);
        await client.query("UPDATE pq_orbit_snapshots SET data = $1::jsonb, updated_at = now() WHERE id = 97", [JSON.stringify(merged)]);
        await client.query("COMMIT");
        return merged;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

/** Visitor requests only read the serialized snapshot held here. All storage and RPC work is background work. */
export class OrbitStore {
  readonly index: OrbitIndex;
  private readonly backend: OrbitBackend;
  private body = "";
  private etag = "";
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private lastTick = 0;
  private loaded = false;

  constructor(index: OrbitIndex, backend: OrbitBackend, initial?: StoredOrbit | null) {
    this.index = index;
    this.backend = backend;
    if (initial) this.restore(initial);
    this.publish();
  }

  read() {
    return { body: this.body, etag: this.etag };
  }

  private restore(data: StoredOrbit) {
    this.index.restoreSnapshot(data.snapshot, data.updatedAt);
  }

  private publish() {
    const p: OrbitPayload = this.index.payload();
    const body = JSON.stringify(p);
    if (body === this.body) return;
    this.body = body;
    this.etag = '"' + createHash("sha1").update(body).digest("base64url") + '"';
  }

  tick(): Promise<void> {
    if (this.running) return this.running;
    this.lastTick = Date.now();
    this.running = this.work().finally(() => { this.running = null; });
    return this.running;
  }

  private async work() {
    try {
      const saved = await this.backend.load();
      this.loaded = true;
      if (saved) {
        this.hasSaved = true;
        this.restore(saved);
        this.publish();
      }
    } catch (err) {
      console.error("Orbit snapshot load failed:", err instanceof Error ? err.message : String(err));
    }
    try {
      // Persist the verified starting history before attempting any blockchain reads.
      if (this.loaded && !this.hasSaved) {
        const p = this.index.payload();
        await this.backend.save({ chainId: 97, updatedAt: p.updatedAt, snapshot: this.index.exportSnapshot() });
        this.hasSaved = true;
      }
      const current = this.index.payload();
      const age = Date.now() - Date.parse(current.updatedAt);
      // Another server instance may already have refreshed the shared snapshot.
      const recent = this.loaded && age >= 0 && age < ORBIT_BACKGROUND_MS - 5_000 && this.hasSaved;
      if (!recent) await this.index.refresh(true);
      const p = this.index.payload();
      if (!recent && p.stale) {
        console.error("Orbit background scan failed:", this.index.error ?? "unknown error");
      }
      if (!recent && !p.stale && this.loaded) {
        const saved = await this.backend.save({ chainId: 97, updatedAt: p.updatedAt, snapshot: this.index.exportSnapshot() });
        this.hasSaved = true;
        this.restore(saved);
      }
    } catch (err) {
      console.error("Orbit background refresh failed:", err instanceof Error ? err.message : String(err));
    } finally {
      this.publish();
    }
  }

  private hasSaved = false;

  start() {
    if (this.timer) return;
    void this.tick();
    this.timer = setInterval(() => { void this.tick(); }, ORBIT_BACKGROUND_MS);
    this.timer.unref();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** Triggers background work only if the periodic refresh is overdue; never waits for it. */
  ensureStarted() {
    if (!this.timer) this.start();
    else if (!this.running && Date.now() - this.lastTick >= ORBIT_BACKGROUND_MS) void this.tick();
  }
}

export function createOrbitStore(_initial: OrbitSnapshot, createIndex: () => OrbitIndex): OrbitStore {
  if (process.env.DATABASE_URL && !process.env.NODE_TEST_CONTEXT) {
    return new OrbitStore(createIndex(), databaseBackend());
  }
  const path = process.env.ORBIT_SNAPSHOT_PATH || join(tmpdir(), "pq-orbit-snapshots", "orbit-97.json");
  const backend = fileBackend(path);
  return new OrbitStore(createIndex(), backend, backend.loadSync());
}
