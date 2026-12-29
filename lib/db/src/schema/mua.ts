import { boolean, integer, pgTable, primaryKey, serial, text, timestamp, unique } from "drizzle-orm/pg-core";

const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

// Public data only: names, public keys and signatures. Member secret keys never leave the browser.
export const muaCirclesTable = pgTable("mua_circles", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  threshold: integer("threshold").notNull(),
  vault: text("vault"),
  private: boolean("private").notNull().default(false),
  // After this moment the invite link no longer admits new members. Null: no expiry.
  inviteExpiresAt: timestamp("invite_expires_at", { withTimezone: true }),
  createdAt,
});

export const muaMembersTable = pgTable(
  "mua_members",
  {
    circleId: text("circle_id").notNull().references(() => muaCirclesTable.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    publicKey: text("public_key").notNull(),
    // Private circles only: the address allowed to decrypt the vault's amounts.
    viewer: text("viewer"),
    // ML-KEM-768 key for reading notes, signed by publicKey. Null for members who joined before it existed.
    kemKey: text("kem_key"),
    kemSignature: text("kem_signature"),
  },
  (t) => [primaryKey({ columns: [t.circleId, t.position] }), unique("mua_members_key").on(t.circleId, t.publicKey)],
);

export const muaPaymentsTable = pgTable("mua_payments", {
  id: serial("id").primaryKey(),
  circleId: text("circle_id").notNull().references(() => muaCirclesTable.id, { onDelete: "cascade" }),
  nonce: integer("nonce").notNull(),
  recipient: text("recipient").notNull(),
  value: text("value").notNull(),
  deadline: integer("deadline").notNull(),
  note: text("note").notNull(),
  txHash: text("tx_hash"),
  // Private circles only: the payment id inside the vault and the encrypted amount's handle.
  ref: integer("ref"),
  handle: text("handle"),
  // Private v6 circles only: designated msg.sender wallet address that Zama FHE duressProofs are bound to.
  executor: text("executor"),
  createdAt,
});

export const muaApprovalsTable = pgTable(
  "mua_approvals",
  {
    paymentId: integer("payment_id").notNull().references(() => muaPaymentsTable.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    signature: text("signature").notNull(),
    // The key that made it, so old signatures stay checkable after a key is replaced.
    publicKey: text("public_key"),
    // Private v6 circles only: Zama FHE encrypted duress bit handle & ZK input proof (never plaintext).
    duressHandle: text("duress_handle"),
    duressProof: text("duress_proof"),
  },
  (t) => [primaryKey({ columns: [t.paymentId, t.position] })],
);

export const muaRotationsTable = pgTable("mua_rotations", {
  id: serial("id").primaryKey(),
  circleId: text("circle_id").notNull().references(() => muaCirclesTable.id, { onDelete: "cascade" }),
  position: integer("position").notNull(),
  nonce: integer("nonce").notNull(),
  deadline: integer("deadline").notNull(),
  publicKey: text("public_key").notNull(),
  viewer: text("viewer"),
  kemKey: text("kem_key").notNull(),
  kemSignature: text("kem_signature").notNull(),
  applied: boolean("applied").notNull().default(false),
  createdAt,
});

export const muaRotationApprovalsTable = pgTable(
  "mua_rotation_approvals",
  {
    rotationId: integer("rotation_id").notNull().references(() => muaRotationsTable.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    signature: text("signature").notNull(),
  },
  (t) => [primaryKey({ columns: [t.rotationId, t.position] })],
);
