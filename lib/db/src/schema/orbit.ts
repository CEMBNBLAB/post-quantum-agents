import { integer, jsonb, pgTable, timestamp } from "drizzle-orm/pg-core";

export const pqOrbitSnapshotsTable = pgTable("pq_orbit_snapshots", {
  id: integer("id").primaryKey(),
  data: jsonb("data").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
