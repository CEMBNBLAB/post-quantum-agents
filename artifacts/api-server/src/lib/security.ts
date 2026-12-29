// Response headers, allowed origins and rate limiting. No imports, so it is tested directly.

export const SECURITY_HEADERS: Record<string, string> = {
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "X-Frame-Options": "DENY",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

/** The PQ Safe Wallet extension. Its ID follows from the "key" in artifacts/pq-safe-extension/manifest.json. */
export const EXTENSION_ORIGIN = "chrome-extension://eplkabkeignipgdcmkdlmppoghmmjgfn";

const SITE_HOSTS = ["pqagents.fun", "www.pqagents.fun"];

/** Hosts this deployment answers for: the site and the domains Replit assigns to the project. */
export const allowedHosts = (env: Record<string, string | undefined> = process.env) =>
  SITE_HOSTS.concat((env["REPLIT_DOMAINS"] ?? "").split(","), env["REPLIT_DEV_DOMAIN"] ?? "").map((h) => h.trim()).filter(Boolean);

export function isAllowedOrigin(origin: string, env: Record<string, string | undefined> = process.env): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  // Local development only; a published server has no business trusting a visitor's own machine.
  if (env["NODE_ENV"] !== "production" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")) return true;
  return url.protocol === "https:" && allowedHosts(env).includes(url.host);
}

/**
 * A fixed window per key, held in memory: enough for one server process.
 * Returns how many seconds to wait, or 0 if the request may pass.
 */
export function createLimiter(max: number, windowMs: number, capacity = 10_000) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  /** Drops the oldest tenth, sparing keys that are being refused, so filling the table lifts no block. */
  const evict = () => {
    let left = Math.ceil(capacity / 10);
    for (const spareBlocked of [true, false]) {
      for (const [k, v] of hits) {
        if (left === 0) return;
        if (spareBlocked && v.count > max) continue;
        hits.delete(k);
        left--;
      }
    }
  };
  return (key: string, now = Date.now()): number => {
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      // Re-inserted below, so the Map's order stays oldest window first.
      hits.delete(key);
      if (hits.size >= capacity) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      if (hits.size >= capacity) evict();
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    return entry.count > max ? Math.ceil((entry.resetAt - now) / 1000) : 0;
  };
}

/** A payment note is either empty or sealed for the circle's members (ML-KEM-768). */
export const isAcceptableNote = (note: string) => note === "" || note.startsWith("enc1:");

/** Below this the relayer may soon be unable to pay; visitors are told to use their own wallet. */
export const LOW_RELAYER_WEI = 5_000_000_000_000_000n; // 0.005 tBNB

/**
 * Remembers an answer for `ttlMs`, failures included, so visitors cannot make the server hammer an RPC.
 * A failed load gives null.
 */
export function cached<T>(load: () => Promise<T>, ttlMs: number) {
  let entry: { value: Promise<T | null>; until: number } | null = null;
  return (now = Date.now()): Promise<T | null> => {
    if (!entry || entry.until <= now) entry = { value: load().catch(() => null), until: now + ttlMs };
    return entry.value;
  };
}

/** The only request accepted without an Origin header: an agent payment with just its own fields. */
const BOT_FIELDS: Record<string, readonly string[]> = {
  agent: ["target", "value"],
  agentToken: ["token", "to", "amount"],
  agentCall: ["target", "value", "data", "approvalAmount"],
};

/** A session agent's payment, token payment or allowlisted call, with exactly the fields that action has. */
export function isBotAgentRequest(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const b = body as Record<string, unknown>;
  const action = String(b["action"]);
  const own = Object.hasOwn(BOT_FIELDS, action) ? BOT_FIELDS[action] : undefined;
  if (!own) return false;
  const allowed = ["account", "action", "publicKey", "signature", "deadline", ...own];
  return Object.keys(b).every((k) => allowed.includes(k)) && allowed.every((k) => k in b)
    && ["account", "target", "token", "to"].every((k) => !(k in b) || (typeof b[k] === "string" && /^0x[0-9a-fA-F]{40}$/.test(b[k])));
}
