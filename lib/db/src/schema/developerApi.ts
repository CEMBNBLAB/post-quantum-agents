// The developer API (/api/v1): hashed keys, their events and webhooks, and the shared daily relay counts.
import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

export const developerApiKeysTable = pgTable("developer_api_keys", {
  id: text("id").primaryKey(),
  /** SHA-256 of the API key. The key itself is never stored. */
  hash: text("hash").notNull().unique(),
  plan: text("plan").notNull(),
  label: text("label").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  /** The UTC day `relaysToday` counts. */
  day: text("day").notNull(),
  relaysToday: integer("relays_today").notNull().default(0),
  totalRequests: integer("total_requests").notNull().default(0),
  totalRelays: integer("total_relays").notNull().default(0),
  totalViolations: integer("total_violations").notNull().default(0),
});

export const developerApiEventsTable = pgTable("developer_api_events", {
  id: text("id").primaryKey(),
  keyId: text("key_id").notNull().references(() => developerApiKeysTable.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  account: text("account").notNull(),
  action: text("action"),
  txHash: text("tx_hash"),
  reason: text("reason"),
}, (t) => [index("developer_api_events_key_at_idx").on(t.keyId, t.at)]);

export const developerApiWebhooksTable = pgTable("developer_api_webhooks", {
  id: text("id").primaryKey(),
  keyId: text("key_id").notNull().references(() => developerApiKeysTable.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  events: text("events").array().notNull(),
  /** Signs deliveries, so it has to be readable. */
  secret: text("secret").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("developer_api_webhooks_key_idx").on(t.keyId)]);

export const developerApiDailyCapsTable = pgTable("developer_api_daily_caps", {
  day: text("day").primaryKey(),
  totalRelays: integer("total_relays").notNull().default(0),
  freeRelays: integer("free_relays").notNull().default(0),
});
