// PQ Safe wallets that proved their key, for a future reward. Added alongside the other tables; nothing else changes.
import { boolean, integer, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";

export const pqWalletAdoptersTable = pgTable("pq_wallet_adopters", {
  /** Lowercase. */
  address: text("address").primaryKey(),
  /** keccak256 of the ML-DSA-65 key that proved the account; every check-in sets it. */
  pqPubkeyHash: text("pq_pubkey_hash"),
  walletType: text("wallet_type").notNull(),
  adopterNumber: serial("adopter_number").notNull().unique(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  connectCount: integer("connect_count").notNull().default(1),
  verified: boolean("verified").notNull().default(false),
  lastSignatureAt: timestamp("last_signature_at", { withTimezone: true }),
});
