// The PQ Safe rewards registry: signed check-ins, and an admin-only list and export.
// Storage, the chain and the middlewares are passed in, so the whole API is tested without a database.
import { randomBytes } from "node:crypto";
import { Router, type IRouter, type Request, type RequestHandler, type Response } from "express";
import { getAddress, keccak256, toUtf8Bytes, verifyMessage } from "ethers";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

export const DEFAULT_ADMIN = "0x6641584693250DC176756ee0c824F44c976Ca2BD";
export const NONCE_TTL_MS = 5 * 60_000;
export const SESSION_TTL_MS = 30 * 60_000;
const DOMAIN = "pqagents.fun";
const MAX_PENDING = 10_000;
export type Purpose = "checkin" | "admin";
export type WalletType = "pq-extension" | "pq-web";

export interface Adopter {
  address: string;
  pqPubkeyHash: string | null;
  walletType: string;
  adopterNumber: number;
  firstSeenAt: Date;
  lastSeenAt: Date;
  connectCount: number;
  verified: boolean;
  lastSignatureAt: Date | null;
}
export interface AdopterStore {
  /** Inserts, or counts another check-in of the same address. The number never changes. */
  upsert(v: { address: string; pqPubkeyHash: string; walletType: WalletType; now: Date }): Promise<Adopter>;
  get(address: string): Promise<Adopter | null>;
  list(): Promise<Adopter[]>;
}
export interface PqChain {
  codeHash(account: string): Promise<string>;
  publicKeyHash(account: string): Promise<string>;
}

/** Lowercase address, or null. */
export const parseAddress = (value: unknown): string | null => {
  if (typeof value !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(value) || /^0x0{40}$/.test(value)) return null;
  try {
    getAddress(value); // refuses a wrong mixed-case checksum
    return value.toLowerCase();
  } catch {
    return null;
  }
};

/** Single-use, short-lived challenges held in memory: one server instance issues and takes them. */
export function createNonces(now: () => number, ttl = NONCE_TTL_MS, capacity = MAX_PENDING) {
  const pending = new Map<string, { address: string; purpose: Purpose; message: string; expiresAt: number }>();
  return {
    issue(address: string, purpose: Purpose) {
      for (const [k, v] of pending) if (v.expiresAt <= now() || pending.size >= capacity) pending.delete(k);
      const nonce = randomBytes(16).toString("hex");
      const expiresAt = now() + ttl;
      const message = [
        "Post-Quantum Agents wallet verification",
        `Domain: ${DOMAIN}`,
        `Purpose: ${purpose}`,
        `Address: ${getAddress(address)}`,
        "Chain ID: 97",
        `Nonce: ${nonce}`,
        `Expires: ${new Date(expiresAt).toISOString()}`,
      ].join("\n");
      pending.set(nonce, { address, purpose, message, expiresAt });
      return { nonce, message, expiresAt };
    },
    /** Removes the challenge whatever happens next, so it can never be tried twice. */
    take(nonce: unknown, address: string, purpose: Purpose): string | null {
      if (typeof nonce !== "string") return null;
      const entry = pending.get(nonce);
      if (!entry) return null;
      pending.delete(nonce);
      return entry.expiresAt > now() && entry.address === address && entry.purpose === purpose ? entry.message : null;
    },
  };
}

type Proof = { ok: true; pqPubkeyHash: string | null } | { ok: false; status: number; error: string };
const refuse = (error: string, status = 401): Proof => ({ ok: false, status, error });

/**
 * With `publicKey`: an ML-DSA-65 signature whose key is the owner of a published PQAgentAccount at `address`.
 * Without: an EIP-191 signature by the address itself. Only the admin sign-in accepts that; check-ins require the key.
 */
export async function verifyProof(
  chain: PqChain, codeHashes: readonly string[], p: { address: string; message: string; signature: unknown; publicKey?: unknown },
): Promise<Proof> {
  if (typeof p.signature !== "string" || p.signature.length > 8000) return refuse("bad_signature");
  if (p.publicKey === undefined || p.publicKey === null) {
    if (!/^0x[0-9a-fA-F]{130}$/.test(p.signature)) return refuse("bad_signature");
    try {
      return verifyMessage(p.message, p.signature).toLowerCase() === p.address ? { ok: true, pqPubkeyHash: null } : refuse("bad_signature");
    } catch {
      return refuse("bad_signature");
    }
  }
  if (typeof p.publicKey !== "string" || p.publicKey.length > 4000) return refuse("bad_signature");
  const publicKey = Buffer.from(p.publicKey, "base64");
  const signature = Buffer.from(p.signature, "base64");
  if (publicKey.length !== 1952 || signature.length !== 3309 || !ml_dsa65.verify(signature, toUtf8Bytes(p.message), publicKey)) return refuse("bad_signature");
  try {
    if (!codeHashes.includes(await chain.codeHash(p.address))) return refuse("not_a_pq_account", 422);
    const hash = keccak256(publicKey);
    if (hash !== (await chain.publicKeyHash(p.address))) return refuse("not_the_owner", 403);
    return { ok: true, pqPubkeyHash: hash };
  } catch {
    return refuse("chain_unavailable", 502);
  }
}

/** ADMIN_WALLETS, comma separated; the default only when it is not set at all. */
export const adminWallets = (env: Record<string, string | undefined>) =>
  (env["ADMIN_WALLETS"]?.trim() || DEFAULT_ADMIN).split(",").map((a) => parseAddress(a.trim())).filter((a): a is string => !!a);

/** Quotes what CSV needs, and defuses cells a spreadsheet would run as a formula. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
const COLUMNS = ["adopterNumber", "address", "walletType", "verified", "pqPubkeyHash", "connectCount", "firstSeenAt", "lastSeenAt", "lastSignatureAt"] as const;
export const toCsv = (rows: Adopter[]) => [COLUMNS.join(","), ...rows.map((r) => COLUMNS.map((c) => csvCell(r[c])).join(","))].join("\r\n") + "\r\n";
export const validAmount = (amount: unknown): amount is string => typeof amount === "string" && /^\d{1,9}(\.\d{1,18})?$/.test(amount) && /[1-9]/.test(amount);
/** address,amount for a bulk sender. */
export const toDisperse = (rows: Adopter[], amount: string) => ["address,amount", ...rows.map((r) => `${csvCell(getAddress(r.address))},${csvCell(amount)}`)].join("\r\n") + "\r\n";

export function stats(rows: Adopter[], now: number) {
  const verified = rows.filter((r) => r.verified);
  return {
    totalVerified: verified.length,
    extension: verified.filter((r) => r.walletType === "pq-extension").length,
    web: verified.filter((r) => r.walletType === "pq-web").length,
    activeLast7Days: verified.filter((r) => now - r.lastSeenAt.getTime() <= 7 * 86_400_000).length,
  };
}

export function createWalletRegistry({ store, chain, codeHashes, sameOrigin, createLimiter, env = process.env, now = Date.now, onError = () => {} }: {
  store: AdopterStore;
  chain: PqChain;
  codeHashes: readonly string[];
  sameOrigin: RequestHandler;
  createLimiter: (max: number, windowMs: number) => (key: string, now?: number) => number;
  env?: Record<string, string | undefined>;
  now?: () => number;
  onError?: (error: unknown) => void;
}): IRouter {
  const router: IRouter = Router();
  const nonces = createNonces(now);
  const sessions = new Map<string, { address: string; expiresAt: number }>();
  const limits = {
    nonce: createLimiter(20, 60_000),
    checkin: createLimiter(5, 60_000),
    checkinDay: createLimiter(40, 86_400_000),
    admin: createLimiter(5, 60_000),
    adminRead: createLimiter(30, 60_000),
  };
  const limited = (res: Response, ...waits: number[]) => {
    const wait = waits.find((w) => w > 0);
    if (!wait) return false;
    res.set("Retry-After", String(wait)).status(429).json({ error: "rate_limited" });
    return true;
  };
  const ip = (req: Request) => req.ip ?? "unknown";
  /** A missing table or a database outage is a clear 503, never a crash. */
  const stored = async <T>(res: Response, work: () => Promise<T>): Promise<{ value: T } | null> => {
    try {
      return { value: await work() };
    } catch (error) {
      onError(error);
      res.status(503).json({ error: "registry_unavailable" });
      return null;
    }
  };

  router.use("/wallet-registry", (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });

  router.get("/wallet-registry/nonce", (req, res) => {
    if (limited(res, limits.nonce(ip(req), now()))) return;
    const address = parseAddress(req.query["address"]);
    const purpose = req.query["purpose"];
    if (!address || (purpose !== "checkin" && purpose !== "admin")) return void res.status(400).json({ error: "invalid_input" });
    res.json(nonces.issue(address, purpose));
  });

  /** Takes the challenge and checks the signature over it; answers the request itself when it fails. */
  const prove = async (req: Request, res: Response, purpose: Purpose) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const address = parseAddress(body["address"]);
    if (!address) return void res.status(400).json({ error: "invalid_input" });
    const message = nonces.take(body["nonce"], address, purpose);
    if (!message) return void res.status(401).json({ error: "bad_nonce" });
    const proof = await verifyProof(chain, codeHashes, { address, message, signature: body["signature"], publicKey: body["publicKey"] });
    if (!proof.ok) return void res.status(proof.status).json({ error: proof.error });
    return { address, pqPubkeyHash: proof.pqPubkeyHash };
  };

  router.post("/wallet-registry/checkin", sameOrigin, async (req, res) => {
    if (limited(res, limits.checkin(ip(req), now()), limits.checkinDay(ip(req), now()))) return;
    const walletType = (req.body as { walletType?: unknown } | undefined)?.walletType;
    if (walletType !== "pq-extension" && walletType !== "pq-web") return void res.status(400).json({ error: "wallet_type_not_eligible" });
    // A plain address can sign for itself; the rewards list holds PQ Safe accounts only.
    if (!(req.body as { publicKey?: unknown }).publicKey) return void res.status(422).json({ error: "pq_proof_required" });
    const proven = await prove(req, res, "checkin");
    if (!proven) return;
    const saved = await stored(res, () => store.upsert({ address: proven.address, pqPubkeyHash: proven.pqPubkeyHash!, walletType, now: new Date(now()) }));
    if (saved) res.json({ registered: true, adopterNumber: saved.value.adopterNumber, verified: saved.value.verified });
  });

  router.get("/wallet-registry/me", async (req, res) => {
    if (limited(res, limits.nonce(ip(req), now()))) return;
    const address = parseAddress(req.query["address"]);
    if (!address) return void res.status(400).json({ error: "invalid_input" });
    const found = await stored(res, () => store.get(address));
    if (!found) return;
    const row = found.value;
    res.json(row ? { registered: true, adopterNumber: row.adopterNumber, verified: row.verified } : { registered: false });
  });

  router.post("/wallet-registry/admin/session", sameOrigin, async (req, res) => {
    if (limited(res, limits.admin(ip(req), now()))) return;
    const proven = await prove(req, res, "admin");
    if (!proven) return;
    if (!adminWallets(env).includes(proven.address)) return void res.status(403).json({ error: "not_admin" });
    for (const [k, v] of sessions) if (v.expiresAt <= now() || sessions.size >= 100) sessions.delete(k);
    const token = randomBytes(32).toString("base64url");
    const expiresAt = now() + SESSION_TTL_MS;
    sessions.set(token, { address: proven.address, expiresAt });
    res.json({ token, expiresAt });
  });

  const adminOnly: RequestHandler = (req, res, next) => {
    if (limited(res, limits.adminRead(ip(req), now()))) return;
    const token = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(req.get("authorization") ?? "")?.[1];
    const session = token ? sessions.get(token) : undefined;
    if (!session || session.expiresAt <= now()) return void res.status(401).json({ error: "admin_signature_required" });
    // Checked on every request: removing a wallet from the list ends its access at once.
    if (!adminWallets(env).includes(session.address)) return void res.status(403).json({ error: "not_admin" });
    next();
  };

  router.get("/wallet-registry/list", adminOnly, async (_req, res) => {
    const all = await stored(res, () => store.list());
    if (all) res.json({ stats: stats(all.value, now()), rows: all.value });
  });

  router.get("/wallet-registry/export", adminOnly, async (req, res) => {
    const { format, amount } = req.query;
    if (format !== "csv" && format !== "json" && format !== "disperse") return void res.status(400).json({ error: "invalid_format" });
    if (format === "disperse" && !validAmount(amount)) return void res.status(400).json({ error: "invalid_amount" });
    const all = await stored(res, () => store.list());
    if (!all) return;
    const rows = all.value;
    res.set("Content-Disposition", `attachment; filename="pq-adopters${format === "disperse" ? "-disperse" : ""}.${format === "json" ? "json" : "csv"}"`);
    if (format === "json") return void res.json(rows);
    res.type("text/csv");
    res.send(format === "csv" ? toCsv(rows) : toDisperse(rows.filter((r) => r.verified), amount as string));
  });

  return router;
}
