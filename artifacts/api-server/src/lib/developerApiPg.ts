// The developer API store in Postgres. The per-minute windows stay in memory, as in the file store.
import { and, count, desc, eq, lt, notInArray, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { developerApiDailyCapsTable as caps, developerApiEventsTable as events, developerApiKeysTable as keys, developerApiWebhooksTable as hooks } from "@workspace/db/schema";
import {
  DEFAULT_FREE_RELAYS_PER_DAY, DEFAULT_GLOBAL_RELAYS_PER_DAY, MAX_EVENTS_PER_KEY, MAX_KEYS, PLAN_TIERS,
  createRateWindow, hashApiKey, newApiKey, newEvent, newWebhook, usageOf, utcDay,
  type ApiEvent, type DeveloperApiStore, type EventType, type KeyRecord, type Plan, type StoreOptions, type WebhookRecord,
} from "./developerApi";

const toKey = (row: typeof keys.$inferSelect): KeyRecord => ({
  id: row.id, hash: row.hash, plan: row.plan as Plan, label: row.label, createdAt: row.createdAt.toISOString(), day: row.day, relaysToday: row.relaysToday,
  totals: { requests: row.totalRequests, relays: row.totalRelays, violations: row.totalViolations },
});
const toEvent = (row: typeof events.$inferSelect): ApiEvent => ({
  id: row.id, type: row.type as EventType, at: row.at.toISOString(), account: row.account,
  ...(row.action === null ? {} : { action: row.action }), ...(row.txHash === null ? {} : { txHash: row.txHash }), ...(row.reason === null ? {} : { reason: row.reason }),
});
const toHook = (row: typeof hooks.$inferSelect): WebhookRecord => ({
  id: row.id, keyId: row.keyId, url: row.url, events: row.events as EventType[], secret: row.secret, createdAt: row.createdAt.toISOString(),
});

export function createPostgresDeveloperApiStore(
  db: NodePgDatabase<any>,
  { now = () => Date.now(), globalRelaysPerDay = DEFAULT_GLOBAL_RELAYS_PER_DAY, freeRelaysPerDay = DEFAULT_FREE_RELAYS_PER_DAY }: StoreOptions = {},
): DeveloperApiStore {
  const hit = createRateWindow(now);
  class OverQuota extends Error {}

  return {
    async createKey(plan, label = "") {
      const { apiKey, record } = newApiKey(plan, label, now());
      const made = await db.transaction(async (tx) => {
        // One creation at a time, so parallel requests cannot pass the ceiling together.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('developer_api_keys'))`);
        const [row] = await tx.select({ n: count() }).from(keys);
        if (row!.n >= MAX_KEYS) return false;
        await tx.insert(keys).values({ id: record.id, hash: record.hash, plan, label: record.label, createdAt: new Date(record.createdAt), day: record.day });
        return true;
      });
      return made ? { apiKey, record } : null;
    },
    async findKey(apiKey) {
      const [row] = await db.select().from(keys).where(eq(keys.hash, hashApiKey(apiKey)));
      return row ? toKey(row) : null;
    },
    async hit(key) {
      const wait = hit(key);
      if (wait) return wait;
      key.totals.requests++;
      await db.update(keys).set({ totalRequests: sql`${keys.totalRequests} + 1` }).where(eq(keys.id, key.id));
      return 0;
    },
    async reserveRelay(key) {
      const day = utcDay(now());
      const free = key.plan === "free";
      try {
        // Caps first, then the key, here and in the refund: one lock order, so they cannot deadlock.
        // A conditional UPDATE re-reads the row after waiting for its lock, so the ceilings hold under load.
        const relaysToday = await db.transaction(async (tx) => {
          await tx.insert(caps).values({ day }).onConflictDoNothing();
          const capped = await tx.update(caps)
            .set({ totalRelays: sql`${caps.totalRelays} + 1`, freeRelays: sql`${caps.freeRelays} + ${free ? 1 : 0}` })
            .where(and(eq(caps.day, day), lt(caps.totalRelays, globalRelaysPerDay), free ? lt(caps.freeRelays, freeRelaysPerDay) : undefined))
            .returning();
          if (capped.length === 0) throw new OverQuota();
          const used = sql`case when ${keys.day} = ${day} then ${keys.relaysToday} else 0 end`;
          const [row] = await tx.update(keys).set({ day, relaysToday: sql`${used} + 1` })
            .where(and(eq(keys.id, key.id), sql`${used} < ${PLAN_TIERS[key.plan].relaysPerDay}`))
            .returning({ relaysToday: keys.relaysToday });
          if (!row) throw new OverQuota();
          return row.relaysToday;
        });
        key.day = day;
        key.relaysToday = relaysToday;
        return true;
      } catch (error) {
        if (error instanceof OverQuota) return false;
        throw error;
      }
    },
    async refundRelay(key, day = key.day) {
      await db.transaction(async (tx) => {
        await tx.update(caps).set({
          totalRelays: sql`greatest(${caps.totalRelays} - 1, 0)`,
          freeRelays: sql`greatest(${caps.freeRelays} - ${key.plan === "free" ? 1 : 0}, 0)`,
        }).where(eq(caps.day, day));
        await tx.update(keys).set({ relaysToday: sql`greatest(${keys.relaysToday} - 1, 0)` }).where(and(eq(keys.id, key.id), eq(keys.day, day)));
      });
    },
    async countRelay(key) {
      await db.update(keys).set({ totalRelays: sql`${keys.totalRelays} + 1` }).where(eq(keys.id, key.id));
    },
    async usage(key) {
      const [row] = await db.select().from(keys).where(eq(keys.id, key.id));
      return usageOf(row ? toKey(row) : key, now());
    },
    async addEvent(key, event) {
      const full = newEvent(event, now());
      await db.transaction(async (tx) => {
        // Also locks the key's row, so two events of one key are pruned one after the other.
        await tx.update(keys)
          .set({ totalViolations: sql`${keys.totalViolations} + ${event.type === "policy_violation" ? 1 : 0}` })
          .where(eq(keys.id, key.id));
        await tx.insert(events).values({ ...full, keyId: key.id, at: new Date(full.at) });
        const newest = tx.select({ id: events.id }).from(events).where(eq(events.keyId, key.id)).orderBy(desc(events.at), desc(events.id)).limit(MAX_EVENTS_PER_KEY);
        await tx.delete(events).where(and(eq(events.keyId, key.id), notInArray(events.id, newest)));
      });
      return full;
    },
    async events(key, limit = 50) {
      return (await db.select().from(events).where(eq(events.keyId, key.id)).orderBy(desc(events.at), desc(events.id)).limit(limit)).map(toEvent);
    },
    async webhooks(key) {
      return (await db.select().from(hooks).where(eq(hooks.keyId, key.id)).orderBy(hooks.createdAt, hooks.id)).map(toHook);
    },
    async addWebhook(key, url, types) {
      const hook = newWebhook(key, url, types, now());
      const added = await db.transaction(async (tx) => {
        await tx.select({ id: keys.id }).from(keys).where(eq(keys.id, key.id)).for("update");
        const [row] = await tx.select({ n: count() }).from(hooks).where(eq(hooks.keyId, key.id));
        if (row!.n >= PLAN_TIERS[key.plan].webhooks) return false;
        await tx.insert(hooks).values({ ...hook, createdAt: new Date(hook.createdAt) });
        return true;
      });
      return added ? hook : null;
    },
    async deleteWebhook(key, id) {
      // Postgres text cannot hold a NUL, and no webhook id has one.
      if (id.includes("\0")) return false;
      return (await db.delete(hooks).where(and(eq(hooks.id, id), eq(hooks.keyId, key.id))).returning({ id: hooks.id })).length > 0;
    },
  };
}
