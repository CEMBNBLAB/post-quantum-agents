import { jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

/** Launch proposals founders chose to list: public data, each signed with the founder's ML-DSA-65 key. */
export const launchProposalsTable = pgTable("launch_proposals", {
  id: serial("id").primaryKey(),
  launchId: text("launch_id").notNull().unique(),
  manifest: jsonb("manifest").notNull(),
  publicKey: text("public_key").notNull(),
  signature: text("signature").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
