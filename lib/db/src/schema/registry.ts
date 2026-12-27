import { integer, pgTable, serial, text, timestamp, unique } from "drizzle-orm/pg-core";

/** Wallets and agents their owners chose to list. Public data only; policy and status are read from chain. */
export const agentRegistryTable = pgTable(
  "agent_registry",
  {
    id: serial("id").primaryKey(),
    account: text("account").notNull(),
    agentKeyHash: text("agent_key_hash").notNull(),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    publicKey: text("public_key").notNull(),
    signature: text("signature").notNull(),
    issuedAt: integer("issued_at").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("agent_registry_account_agent").on(t.account, t.agentKeyHash)],
);
