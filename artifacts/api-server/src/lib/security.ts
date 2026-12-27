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
export function createLimiter(max: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (key: string, now = Date.now()): number => {
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      if (hits.size >= 10_000) for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      // Still full of live entries: start over rather than grow without bound.
      if (hits.size >= 10_000) hits.clear();
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    return entry.count > max ? Math.ceil((entry.resetAt - now) / 1000) : 0;
  };
}

/** A payment note is either empty or sealed for the circle's members (ML-KEM-768). */
export const isAcceptableNote = (note: string) => note === "" || note.startsWith("enc1:");
