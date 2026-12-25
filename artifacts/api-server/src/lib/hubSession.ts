import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { and, eq, gt } from "drizzle-orm";
import { db, hubAccountsTable, hubSessionsTable } from "@workspace/db";

const COOKIE = "qh_session";
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
// None + Partitioned keeps sign-in working when the app is shown inside an iframe.
const cookieOptions = { httpOnly: true, secure: true, sameSite: "none", partitioned: true, path: "/api" } as const;

export const allowedHosts = () =>
  (process.env.REPLIT_DOMAINS ?? "").split(",").concat(process.env.REPLIT_DEV_DOMAIN ?? "").map((h) => h.trim()).filter(Boolean);

/** Cross-site requests must never change anything, because the cookie is SameSite=None. */
export function requireSameOrigin(req: Request, res: Response, next: NextFunction): void {
  if (req.method === "GET" || req.method === "HEAD") return next();
  let host = "";
  try {
    host = new URL(req.get("origin") ?? "").host;
  } catch {
    /* missing or malformed origin */
  }
  if (!allowedHosts().includes(host)) {
    res.status(403).json({ error: "bad_origin" });
    return;
  }
  next();
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

/** Wallet addresses listed in ADMIN_ADDRESSES (comma separated) may remove any project. */
export const isAdmin = (address: string) =>
  (process.env.ADMIN_ADDRESSES ?? "").split(",").map((a) => a.trim()).includes(address);

export async function currentAccount(req: Request) {
  const token: unknown = req.cookies?.[COOKIE];
  if (typeof token !== "string") return null;
  const [row] = await db
    .select({ account: hubAccountsTable })
    .from(hubSessionsTable)
    .innerJoin(hubAccountsTable, eq(hubAccountsTable.address, hubSessionsTable.address))
    .where(and(eq(hubSessionsTable.tokenHash, hash(token)), gt(hubSessionsTable.expiresAt, new Date())));
  return row?.account ?? null;
}

export async function startSession(res: Response, address: string) {
  const token = randomBytes(32).toString("base64url");
  await db.insert(hubSessionsTable).values({ tokenHash: hash(token), address, expiresAt: new Date(Date.now() + SESSION_MS) });
  res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
}

export async function endSession(req: Request, res: Response) {
  const token: unknown = req.cookies?.[COOKIE];
  if (typeof token === "string") await db.delete(hubSessionsTable).where(eq(hubSessionsTable.tokenHash, hash(token)));
  res.clearCookie(COOKIE, cookieOptions);
}
