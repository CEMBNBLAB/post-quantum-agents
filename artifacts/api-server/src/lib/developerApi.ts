// The versioned developer API (/api/v1): hashed API keys, per-key limits, an event feed and signed webhooks.
// No relative imports, so Node's own TypeScript support runs it in tests. Everything outside is injected.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP } from "node:net";
import express, { Router } from "express";
import type { IRouter, NextFunction, Request, Response } from "express";

export const PLAN_TIERS = {
  free: { id: "free", name: "Testnet Free", pricingStatus: "free", priceLabel: "Free on testnet", requestsPerMinute: 30, relaysPerDay: 25, webhooks: 2 },
  paid: { id: "paid", name: "Team / Pro", pricingStatus: "tba", priceLabel: "To be announced", requestsPerMinute: 300, relaysPerDay: 1000, webhooks: 20 },
} as const;
export type Plan = keyof typeof PLAN_TIERS;

export const EVENT_TYPES = ["relay_success", "policy_violation", "vault_frozen"] as const;
export type EventType = (typeof EVENT_TYPES)[number];

// ---- Server-side request forgery guard ----

const v4 = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) v4.addSubnet(net, bits, "ipv4");
// Separate lists: a combined one would match IPv4 addresses against the IPv4-mapped IPv6 rule.
const v6Public = new BlockList();
v6Public.addSubnet("2000::", 3, "ipv6");
const v6Special = new BlockList();
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) v6Special.addSubnet(net, bits, "ipv6");

/** True for anything that is not an ordinary public unicast address, including text that is not an address. */
export function isPrivateOrReservedIp(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return v4.check(address, "ipv4");
  // Only global unicast passes, which leaves out ::, ::1, ::ffff:0:0/96, 64:ff9b::/96, ULA, link-local and multicast.
  if (family === 6) return address.includes("%") || !v6Public.check(address, "ipv6") || v6Special.check(address, "ipv6");
  return true;
}

export type Lookup = (hostname: string) => Promise<{ address: string; family: number }[]>;
const systemLookup: Lookup = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

/** Rejects unless the URL is HTTPS, without credentials, and every address of its host is public. */
export async function validateWebhookUrl(text: unknown, lookup: Lookup = systemLookup) {
  if (typeof text !== "string" || text.length > 500) throw new Error("invalid_url");
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error("invalid_url");
  }
  if (url.protocol !== "https:") throw new Error("https_required");
  if (url.username || url.password) throw new Error("credentials_not_allowed");
  const host = url.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host || host === "localhost" || /\.(localhost|local|internal|home\.arpa)$/.test(host) || host === "metadata") throw new Error("private_address");
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookup(host).catch(() => []);
  if (addresses.length === 0) throw new Error("unresolvable_host");
  if (addresses.some((a) => isPrivateOrReservedIp(a.address))) throw new Error("private_address");
  return { url, addresses };
}

export interface TransportInit {
  method: "POST";
  headers: Record<string, string>;
  body: string;
  redirect: "error";
  /** The checked address: the connection must go there, whatever DNS says a moment later. */
  pinned: { address: string; family: number };
}
export type Transport = (url: URL, init: TransportInit) => Promise<{ status: number }>;

/** One HTTPS POST to the pinned address. It never follows a redirect. */
const pinnedHttps: Transport = (url, init) => new Promise((resolve, reject) => {
  const req = httpsRequest(url, {
    method: init.method,
    headers: { ...init.headers, "content-length": String(Buffer.byteLength(init.body)) },
    agent: false,
    signal: AbortSignal.timeout(5_000),
    lookup: (_host, options, done) => {
      if ((options as { all?: boolean }).all) (done as (e: null, a: unknown) => void)(null, [init.pinned]);
      else done(null, init.pinned.address, init.pinned.family);
    },
  }, (res) => {
    res.destroy();
    resolve({ status: res.statusCode ?? 0 });
  });
  req.on("error", reject);
  req.end(init.body);
});

export const signWebhookBody = (secret: string, body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

/** Checks the destination again (DNS can change), then delivers once. True only for a 2xx answer. */
export async function deliverWebhook(
  hook: { url: string; secret: string },
  event: { type: string },
  { lookup, transport = pinnedHttps }: { lookup?: Lookup; transport?: Transport } = {},
): Promise<boolean> {
  try {
    const { url, addresses } = await validateWebhookUrl(hook.url, lookup);
    const body = JSON.stringify(event);
    const { status } = await transport(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-pqa-event": event.type, "x-pqa-signature-256": signWebhookBody(hook.secret, body) },
      body,
      redirect: "error",
      pinned: addresses[0]!,
    });
    return status >= 200 && status < 300;
  } catch {
    return false;
  }
}

// ---- Store ----

export interface ApiEvent { id: string; type: EventType; at: string; account: string; action?: string; txHash?: string; reason?: string }
export interface KeyRecord {
  id: string;
  /** SHA-256 of the API key. The key itself is never stored. */
  hash: string;
  plan: Plan;
  label: string;
  createdAt: string;
  day: string;
  relaysToday: number;
  totals: { requests: number; relays: number; violations: number };
}
export interface WebhookRecord { id: string; keyId: string; url: string; events: EventType[]; secret: string; createdAt: string }

export const MAX_EVENTS_PER_KEY = 200;
export const MAX_KEYS = 5_000;
/** Relays a day across all keys, and across all free keys: the relayer is one shared, small testnet account. */
export const DEFAULT_GLOBAL_RELAYS_PER_DAY = 100;
export const DEFAULT_FREE_RELAYS_PER_DAY = 50;

export type MaybePromise<T> = T | Promise<T>;
export interface ApiUsage {
  plan: Plan;
  limits: { requestsPerMinute: number; relaysPerDay: number; webhooks: number };
  relaysToday: number;
  resetsAt: string;
  totals: KeyRecord["totals"];
}
export interface DeveloperApiStore {
  createKey(plan: Plan, label?: string): MaybePromise<{ apiKey: string; record: KeyRecord } | null>;
  findKey(apiKey: string): MaybePromise<KeyRecord | null>;
  /** A sliding one-minute window. Returns the seconds to wait, or 0 and counts the request. */
  hit(key: KeyRecord): MaybePromise<number>;
  /** Takes one of today's relays from the key and the shared caps, before sending. Sets `key.day`. */
  reserveRelay(key: KeyRecord): MaybePromise<boolean>;
  /** Gives back what `reserveRelay` took on `day`. */
  refundRelay(key: KeyRecord, day?: string): MaybePromise<void>;
  countRelay(key: KeyRecord): MaybePromise<void>;
  usage(key: KeyRecord): MaybePromise<ApiUsage>;
  addEvent(key: KeyRecord, event: Omit<ApiEvent, "id" | "at">): MaybePromise<ApiEvent>;
  events(key: KeyRecord, limit?: number): MaybePromise<ApiEvent[]>;
  webhooks(key: KeyRecord): MaybePromise<WebhookRecord[]>;
  addWebhook(key: KeyRecord, url: string, types: EventType[]): MaybePromise<WebhookRecord | null>;
  deleteWebhook(key: KeyRecord, id: string): MaybePromise<boolean>;
}
export interface StoreOptions { now?: () => number; globalRelaysPerDay?: number; freeRelaysPerDay?: number }

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const hashApiKey = sha256;
export const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const sanitizeLabel = (label: string) => label.replace(/\p{Cc}/gu, "").trim().slice(0, 60).trim();
export const positiveInt = (text: string | undefined, fallback: number) => (/^[1-9]\d{0,8}$/.test(text?.trim() ?? "") ? Number(text) : fallback);

export function newApiKey(plan: Plan, label: string, at: number): { apiKey: string; record: KeyRecord } {
  const apiKey = `pqa_test_${randomBytes(24).toString("base64url")}`;
  return {
    apiKey,
    record: {
      id: `key_${randomBytes(8).toString("hex")}`, hash: hashApiKey(apiKey), plan, label: sanitizeLabel(label),
      createdAt: new Date(at).toISOString(), day: utcDay(at), relaysToday: 0, totals: { requests: 0, relays: 0, violations: 0 },
    },
  };
}
let eventCounter = 0;
/** The id starts with the time and a counter, so events of the same millisecond still sort in order. */
export const newEvent = (event: Omit<ApiEvent, "id" | "at">, at: number): ApiEvent => ({
  id: `evt_${at.toString(16).padStart(12, "0")}${(eventCounter++ % 0x1000000).toString(16).padStart(6, "0")}${randomBytes(4).toString("hex")}`,
  at: new Date(at).toISOString(),
  ...event,
});
export const newWebhook = (key: KeyRecord, url: string, types: EventType[], at: number): WebhookRecord => ({
  id: `wh_${randomBytes(8).toString("hex")}`, keyId: key.id, url, events: types,
  secret: `whsec_${randomBytes(24).toString("base64url")}`, createdAt: new Date(at).toISOString(),
});
export function usageOf(key: KeyRecord, at: number): ApiUsage {
  const { requestsPerMinute, relaysPerDay, webhooks } = PLAN_TIERS[key.plan];
  return {
    plan: key.plan, limits: { requestsPerMinute, relaysPerDay, webhooks },
    relaysToday: key.day === utcDay(at) ? key.relaysToday : 0,
    resetsAt: new Date(Date.parse(`${utcDay(at)}T00:00:00.000Z`) + 86_400_000).toISOString(),
    totals: { ...key.totals },
  };
}
export function createRateWindow(now: () => number) {
  const windows = new Map<string, number[]>(); // request times of the last minute, by key id
  return (key: KeyRecord): number => {
    const at = now();
    const recent = (windows.get(key.id) ?? []).filter((t) => t > at - 60_000);
    windows.set(key.id, recent);
    if (recent.length >= PLAN_TIERS[key.plan].requestsPerMinute) return Math.max(1, Math.ceil((recent[0]! + 60_000 - at) / 1000));
    recent.push(at);
    return 0;
  };
}

export function createDeveloperApiStore({
  file, now = () => Date.now(), globalRelaysPerDay = DEFAULT_GLOBAL_RELAYS_PER_DAY, freeRelaysPerDay = DEFAULT_FREE_RELAYS_PER_DAY,
}: StoreOptions & { file?: string } = {}) {
  const keys = new Map<string, KeyRecord>(); // by hash
  const events = new Map<string, ApiEvent[]>(); // by key id
  let webhooks: WebhookRecord[] = [];
  let daily = { day: utcDay(now()), total: 0, free: 0 }; // relays of all keys
  const window = createRateWindow(now);

  if (file) {
    let text: string | undefined;
    try {
      text = readFileSync(file, "utf8");
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
    }
    if (text !== undefined) {
      try {
        const saved = JSON.parse(text) as { keys: KeyRecord[]; events: [string, ApiEvent[]][]; webhooks: WebhookRecord[]; daily?: typeof daily };
        for (const k of saved.keys) keys.set(k.hash, k);
        for (const [id, list] of saved.events) events.set(id, list);
        webhooks = saved.webhooks;
        if (saved.daily) daily = saved.daily;
      } catch {
        // Kept aside for a person to look at, never silently overwritten.
        renameSync(file, `${file}.corrupt-${now()}`);
      }
    }
  }

  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!file) return;
    try {
      writeFileSync(`${file}.tmp`, JSON.stringify({ keys: [...keys.values()], events: [...events], webhooks, daily }), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch {
      // A full or read-only disk must not stop the API; memory still holds the data.
    }
  };
  const saveSoon = () => {
    timer ??= setTimeout(save, 1_000);
    timer.unref();
  };
  const today = (key: KeyRecord) => {
    const day = utcDay(now());
    if (key.day !== day) {
      key.day = day;
      key.relaysToday = 0;
    }
    return key;
  };

  return {
    createKey(plan: Plan, label = "") {
      if (keys.size >= MAX_KEYS) return null;
      const made = newApiKey(plan, label, now());
      keys.set(made.record.hash, made.record);
      save();
      return made;
    },
    findKey: (apiKey: string) => keys.get(hashApiKey(apiKey)) ?? null,
    hit(key: KeyRecord): number {
      const wait = window(key);
      if (wait) return wait;
      key.totals.requests++;
      saveSoon();
      return 0;
    },
    // Synchronous, so parallel requests cannot overrun a quota.
    reserveRelay(key: KeyRecord): boolean {
      const day = utcDay(now());
      if (daily.day !== day) daily = { day, total: 0, free: 0 };
      const free = key.plan === "free";
      if (today(key).relaysToday >= PLAN_TIERS[key.plan].relaysPerDay || daily.total >= globalRelaysPerDay || (free && daily.free >= freeRelaysPerDay)) return false;
      key.relaysToday++;
      daily.total++;
      if (free) daily.free++;
      save();
      return true;
    },
    refundRelay(key: KeyRecord, day = key.day) {
      if (key.day === day) key.relaysToday = Math.max(0, key.relaysToday - 1);
      if (daily.day === day) {
        daily.total = Math.max(0, daily.total - 1);
        if (key.plan === "free") daily.free = Math.max(0, daily.free - 1);
      }
      save();
    },
    countRelay(key: KeyRecord) {
      key.totals.relays++;
      save();
    },
    usage: (key: KeyRecord) => usageOf(today(key), now()),
    addEvent(key: KeyRecord, event: Omit<ApiEvent, "id" | "at">): ApiEvent {
      const full = newEvent(event, now());
      const list = events.get(key.id) ?? [];
      list.unshift(full);
      list.length = Math.min(list.length, MAX_EVENTS_PER_KEY);
      events.set(key.id, list);
      if (event.type === "policy_violation") key.totals.violations++;
      save();
      return full;
    },
    events: (key: KeyRecord, limit = 50) => (events.get(key.id) ?? []).slice(0, limit),
    webhooks: (key: KeyRecord) => webhooks.filter((w) => w.keyId === key.id),
    addWebhook(key: KeyRecord, url: string, types: EventType[]): WebhookRecord | null {
      if (webhooks.filter((w) => w.keyId === key.id).length >= PLAN_TIERS[key.plan].webhooks) return null;
      const hook = newWebhook(key, url, types, now());
      webhooks.push(hook);
      save();
      return hook;
    },
    deleteWebhook(key: KeyRecord, id: string): boolean {
      const before = webhooks.length;
      webhooks = webhooks.filter((w) => !(w.id === id && w.keyId === key.id));
      if (webhooks.length === before) return false;
      save();
      return true;
    },
    flush: save,
  } satisfies DeveloperApiStore & { flush(): void };
}

// ---- Router ----

export interface RelayOutcome { txHash: string; violation?: string }

export interface DeveloperRouterOptions {
  store: DeveloperApiStore;
  chainId: number;
  explorer: string;
  env?: Record<string, string | undefined>;
  /** The existing sponsored relayer, or null when no relayer key is configured. */
  relay: ((request: any) => Promise<RelayOutcome>) | null;
  /** The same validation `/api/relay` uses. Null when the body is not acceptable. */
  parseRelayBody: (body: unknown) => Record<string, unknown> | null;
  readWallet: (account: string, agentKeyHash?: string) => Promise<object>;
  isFrozen: (account: string) => Promise<boolean>;
  lookup?: Lookup;
  transport?: Transport;
  /** How often, and how many times, to look for a freeze after a recorded strike. */
  freezePoll?: { everyMs: number; times: number };
  now?: () => number;
}

/** Contract and relayer reasons that mean the wallet's policy refused the action. */
const POLICY_REASONS = new Set(["VaultFrozen", "UnknownAgent", "AgentExpired", "NotAllowed", "OverLimit", "OverPeriodLimit", "TooManyPayments"]);

/** Looks for anything that could be secret key material, at any depth. */
export function hasSecretField(value: unknown, depth = 0): boolean {
  if (!value || typeof value !== "object") return false;
  if (depth > 6) return true;
  return Object.entries(value).some(([k, v]) => /secret|seed|private|mnemonic/i.test(k) || hasSecretField(v, depth + 1));
}

/** A small fixed window per address, so anonymous traffic is bounded too. */
function ipWindow(max: number, windowMs: number, now: () => number) {
  const hits = new Map<string, { count: number; until: number }>();
  return (ip: string): number => {
    const at = now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.until <= at) hits.delete(k);
    let entry = hits.get(ip);
    if (!entry || entry.until <= at) hits.set(ip, (entry = { count: 0, until: at + windowMs }));
    return ++entry.count > max ? Math.ceil((entry.until - at) / 1000) : 0;
  };
}

export function createDeveloperV1Router(o: DeveloperRouterOptions): IRouter {
  const env = o.env ?? process.env;
  const now = o.now ?? (() => Date.now());
  const { store } = o;
  const enabled = () => o.chainId !== 56 || env["DEVELOPER_API_ENABLED"] === "true";
  const anyRequest = ipWindow(600, 60_000, now);
  const adminTries = ipWindow(10, 60_000, now);
  const keysToday = new Map<string, number>();
  let keyDay = "";
  const frozenSeen = new Set<string>();
  const poll = o.freezePoll ?? { everyMs: 5_000, times: 12 };

  const fail = (res: Response, status: number, error: string, reason?: string) => {
    res.status(status).json({ error, ...(reason ? { reason } : {}) });
  };
  const slow = (res: Response, wait: number, error = "rate_limited") => {
    res.set("Retry-After", String(wait));
    fail(res, 429, error);
  };

  const emit = async (key: KeyRecord, event: Omit<ApiEvent, "id" | "at">) => {
    const full = await store.addEvent(key, event);
    for (const hook of await store.webhooks(key)) {
      if (hook.events.includes(full.type)) void deliverWebhook(hook, full, { lookup: o.lookup, transport: o.transport });
    }
  };

  /** Records vault_frozen once per freeze, only after the chain says so. */
  const noteIfFrozen = async (key: KeyRecord, account: string): Promise<boolean> => {
    const id = `${key.id}:${account.toLowerCase()}`;
    const frozen = await o.isFrozen(account).catch(() => false);
    if (frozen && !frozenSeen.has(id)) {
      frozenSeen.add(id);
      await emit(key, { type: "vault_frozen", account }).catch((error) => {
        frozenSeen.delete(id); // not recorded, so try again next time
        throw error;
      });
    }
    return frozen;
  };
  const watchForFreeze = (key: KeyRecord, account: string, left = poll.times) => {
    if (left <= 0) return;
    setTimeout(() => {
      noteIfFrozen(key, account)
        .then((frozen) => { if (!frozen) watchForFreeze(key, account, left - 1); })
        .catch(() => watchForFreeze(key, account, left - 1));
    }, poll.everyMs).unref();
  };

  const authed = (handler: (req: Request, res: Response, key: KeyRecord) => void | Promise<void>) => async (req: Request, res: Response) => {
    const token = /^Bearer (pqa_test_[A-Za-z0-9_-]{32})$/.exec(req.get("authorization") ?? "")?.[1];
    const key = token ? await store.findKey(token) : null;
    if (!key) return fail(res, 401, "invalid_api_key");
    const wait = await store.hit(key);
    if (wait) return slow(res, wait);
    await handler(req, res, key);
  };

  const router = Router();
  router.use("/v1", (req: Request, res: Response, next: NextFunction) => {
    res.set("Cache-Control", "no-store");
    const wait = anyRequest(req.ip ?? "unknown");
    if (wait) return slow(res, wait);
    if (!enabled() && req.path !== "/status") return fail(res, 503, "developer_api_disabled");
    next();
  });
  router.use("/v1", express.json({ limit: "32kb" }));

  router.get("/v1/status", (_req, res) => {
    res.json({ enabled: enabled(), chainId: o.chainId, relayerConfigured: o.relay !== null, audited: false });
  });
  router.get("/v1/tiers", (_req, res) => {
    res.json({ tiers: Object.values(PLAN_TIERS) });
  });

  router.post("/v1/keys", async (req, res) => {
    const day = utcDay(now());
    if (day !== keyDay) {
      keyDay = day;
      keysToday.clear();
    }
    const ip = req.ip ?? "unknown";
    if ((keysToday.get(ip) ?? 0) >= 3) return slow(res, 3600, "key_limit");
    const label = typeof req.body?.label === "string" ? req.body.label : "";
    // Counted before the store answers, so parallel requests cannot all pass the check above.
    keysToday.set(ip, (keysToday.get(ip) ?? 0) + 1);
    const giveBack = () => keysToday.set(ip, (keysToday.get(ip) ?? 1) - 1);
    let made;
    try {
      made = await store.createKey("free", label);
    } catch (error) {
      giveBack();
      throw error;
    }
    if (!made) {
      giveBack();
      return fail(res, 503, "key_capacity_reached");
    }
    res.status(201).json({ apiKey: made.apiKey, keyId: made.record.id, plan: made.record.plan, limits: (await store.usage(made.record)).limits });
  });

  router.post("/v1/admin/keys", async (req, res) => {
    const secret = env["DEVELOPER_API_ADMIN_SECRET"];
    if (!secret) return fail(res, 503, "admin_not_configured");
    const wait = adminTries(req.ip ?? "unknown");
    if (wait) return slow(res, wait);
    const given = /^Bearer (.+)$/.exec(req.get("authorization") ?? "")?.[1] ?? "";
    // Hashed first, so both sides always have the same length.
    if (!timingSafeEqual(Buffer.from(sha256(given)), Buffer.from(sha256(secret)))) return fail(res, 401, "unauthorized");
    const plan = req.body?.plan ?? "paid";
    if (plan !== "free" && plan !== "paid") return fail(res, 400, "invalid_input", "plan");
    const made = await store.createKey(plan, typeof req.body?.label === "string" ? req.body.label : "");
    if (!made) return fail(res, 503, "key_capacity_reached");
    res.status(201).json({ apiKey: made.apiKey, keyId: made.record.id, plan, limits: (await store.usage(made.record)).limits });
  });

  router.get("/v1/usage", authed(async (_req, res, key) => { res.json(await store.usage(key)); }));

  router.post("/v1/relay", authed(async (req, res, key) => {
    if (hasSecretField(req.body)) return fail(res, 400, "secret_material_rejected", "Never send secret keys or seeds. Sign locally and send only the signature.");
    if (!o.relay) return fail(res, 503, "relayer_unavailable");
    const body = o.parseRelayBody(req.body);
    if (!body) return fail(res, 400, "invalid_input");
    if (!(await store.reserveRelay(key))) return slow(res, Math.ceil((Date.parse((await store.usage(key)).resetsAt) - now()) / 1000), "daily_limit");
    const reservedDay = key.day;
    const account = String(body["account"]);
    const action = String(body["action"]);
    // Once the relayer has answered, a storage error must neither refund the quota nor hide the transaction.
    const record = async (work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (error) {
        console.error("developer API: could not record a relay", (error as Error).name);
      }
    };
    let outcome: RelayOutcome;
    try {
      outcome = await o.relay(body);
    } catch (error) {
      await record(async () => store.refundRelay(key, reservedDay));
      const e = error as { status?: unknown; code?: unknown; reason?: string };
      if (typeof e.status !== "number" || typeof e.code !== "string") return fail(res, 502, "chain_unavailable");
      const { reason } = e;
      if (e.code === "rejected" && reason && POLICY_REASONS.has(reason)) {
        await record(async () => {
          await emit(key, { type: "policy_violation", account, action, reason });
          if (reason === "VaultFrozen") await noteIfFrozen(key, account);
        });
      }
      return fail(res, e.status, e.code, reason);
    }
    const { txHash, violation } = outcome;
    await record(async () => store.countRelay(key));
    if (violation) {
      await record(() => emit(key, { type: "policy_violation", account, action, txHash, reason: violation }));
      watchForFreeze(key, account);
    } else {
      if (action === "unfreeze") frozenSeen.delete(`${key.id}:${account.toLowerCase()}`);
      await record(() => emit(key, { type: "relay_success", account, action, txHash }));
    }
    res.json({ txHash, explorerUrl: `${o.explorer}/tx/${txHash}`, ...(violation ? { violation } : {}) });
  }));

  router.get("/v1/wallets/:account/status", authed(async (req, res) => {
    const account = String(req.params["account"]);
    const agentKeyHash = req.query["agentKeyHash"];
    if (!/^0x[0-9a-fA-F]{40}$/.test(account)) return fail(res, 400, "invalid_input", "account");
    if (agentKeyHash !== undefined && (typeof agentKeyHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(agentKeyHash))) return fail(res, 400, "invalid_input", "agentKeyHash");
    try {
      res.json(await o.readWallet(account, agentKeyHash as string | undefined));
    } catch {
      fail(res, 502, "chain_unavailable");
    }
  }));

  router.get("/v1/events", authed(async (req, res, key) => {
    const limit = Number(req.query["limit"] ?? 50);
    res.json({ events: await store.events(key, Number.isInteger(limit) && limit > 0 ? Math.min(limit, MAX_EVENTS_PER_KEY) : 50) });
  }));

  const publicHook = ({ id, url, events, createdAt }: WebhookRecord) => ({ id, url, events, createdAt });
  router.get("/v1/webhooks", authed(async (_req, res, key) => { res.json({ webhooks: (await store.webhooks(key)).map(publicHook) }); }));
  router.post("/v1/webhooks", authed(async (req, res, key) => {
    const types: unknown = req.body?.events ?? [...EVENT_TYPES];
    if (!Array.isArray(types) || types.length === 0 || !types.every((t) => (EVENT_TYPES as readonly unknown[]).includes(t))) return fail(res, 400, "invalid_input", "events");
    let url: string;
    try {
      url = (await validateWebhookUrl(req.body?.url, o.lookup)).url.toString();
    } catch (error) {
      return fail(res, 400, "invalid_webhook_url", (error as Error).message);
    }
    const hook = await store.addWebhook(key, url, [...new Set(types as EventType[])]);
    if (!hook) return fail(res, 409, "webhook_limit");
    res.status(201).json({ ...publicHook(hook), secret: hook.secret });
  }));
  router.delete("/v1/webhooks/:id", authed(async (req, res, key) => {
    if (!(await store.deleteWebhook(key, String(req.params["id"])))) return fail(res, 404, "not_found");
    res.json({ deleted: true });
  }));

  router.use("/v1", (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    const status = (error as { status?: number }).status;
    // A status comes from reading the body; anything else is the store.
    if (status) return fail(res, status, "invalid_input");
    console.error("developer API: storage failed", (error as Error).name);
    fail(res, 503, "storage_unavailable");
  });

  return router;
}
