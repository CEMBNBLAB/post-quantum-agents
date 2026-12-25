import { integer, pgTable, serial, text, timestamp, unique } from "drizzle-orm/pg-core";

const createdAt = timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const expiresAt = timestamp("expires_at", { withTimezone: true }).notNull();

export const hubAccountsTable = pgTable("hub_accounts", {
  address: text("address").primaryKey(),
  publicKey: text("public_key").notNull(),
  username: text("username").notNull().unique(),
  createdAt,
});

export const hubChallengesTable = pgTable("hub_challenges", {
  id: text("id").primaryKey(),
  nonce: text("nonce").notNull(),
  expiresAt,
});

export const hubSessionsTable = pgTable("hub_sessions", {
  tokenHash: text("token_hash").primaryKey(),
  address: text("address").notNull().references(() => hubAccountsTable.address, { onDelete: "cascade" }),
  expiresAt,
});

export const hubProjectsTable = pgTable("hub_projects", {
  id: serial("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  repoUrl: text("repo_url").notNull(),
  ownerAddress: text("owner_address").notNull().references(() => hubAccountsTable.address),
  createdAt,
});

export const hubUploadsTable = pgTable("hub_uploads", {
  path: text("path").primaryKey(),
  address: text("address").notNull(),
  createdAt,
});

export const hubReleasesTable = pgTable(
  "hub_releases",
  {
    id: serial("id").primaryKey(),
    projectId: integer("project_id").notNull().references(() => hubProjectsTable.id, { onDelete: "cascade" }),
    version: text("version").notNull(),
    fileName: text("file_name").notNull(),
    size: integer("size").notNull(),
    sha256: text("sha256").notNull(),
    signature: text("signature").notNull(),
    objectPath: text("object_path").notNull(),
    createdAt,
  },
  (t) => [unique("hub_releases_project_version").on(t.projectId, t.version)],
);
