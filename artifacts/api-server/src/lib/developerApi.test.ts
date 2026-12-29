import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import {
  PLAN_TIERS, createDeveloperApiStore, createDeveloperV1Router, deliverWebhook, isPrivateOrReservedIp, positiveInt, sanitizeLabel, validateWebhookUrl,
  type DeveloperRouterOptions, type TransportInit,
} from "./developerApi.ts";

const dir = mkdtempSync(join(tmpdir(), "devapi-"));
const servers: { close(): void }[] = [];
after(() => { for (const s of servers) s.close(); rmSync(dir, { recursive: true, force: true }); });

const account = "0x1111111111111111111111111111111111111111";
const publicDns = async () => [{ address: "93.184.215.14", family: 4 }];
const tick = () => new Promise((r) => setTimeout(r, 30));

async function serve(options: Partial<DeveloperRouterOptions> = {}, clock = { at: Date.parse("2026-12-29T10:00:00Z") }) {
  const now = () => clock.at;
  const store = options.store ?? createDeveloperApiStore({ now });
  const delivered: { url: string; init: TransportInit }[] = [];
  const app = express();
  app.use("/api", createDeveloperV1Router({
    store, chainId: 97, explorer: "https://testnet.bscscan.com", env: {}, now,
    relay: async () => ({ txHash: "0xabc" }),
    parseRelayBody: (b) => (typeof (b as { account?: unknown })?.account === "string" ? (b as Record<string, unknown>) : null),
    readWallet: async (a, agentKeyHash) => ({ account: a, genuine: true, agentKeyHash }),
    isFrozen: async () => false,
    lookup: publicDns,
    transport: async (url, init) => { delivered.push({ url: url.toString(), init }); return { status: 200 }; },
    freezePoll: { everyMs: 1, times: 3 },
    ...options,
  }));
  const server = app.listen(0);
  servers.push(server);
  await new Promise((r) => server.once("listening", r));
  const root = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (method: string, path: string, { key, body }: { key?: string; body?: unknown } = {}) => {
    const res = await fetch(root + path, {
      method, headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: (await res.json()) as any, headers: res.headers };
  };
  const newKey = async () => (await call("POST", "/keys")).body.apiKey as string;
  return { call, newKey, store, clock, delivered };
}

test("private, reserved and mapped addresses are refused", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
    "::", "::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "64:ff9b::a00:1", "2002:a00:1::", "2001:db8::1", "nonsense"]) {
    assert.equal(isPrivateOrReservedIp(ip), true, ip);
  }
  for (const ip of ["8.8.8.8", "93.184.215.14", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111"]) assert.equal(isPrivateOrReservedIp(ip), false, ip);
});

test("webhook URLs must be public HTTPS, also after DNS", async () => {
  for (const url of ["http://example.com/h", "https://user:pw@example.com/h", "https://localhost/h", "https://a.localhost/h", "https://127.0.0.1/h",
    "https://2130706433/h", "https://[::1]/h", "https://[::ffff:10.0.0.1]/h", "https://metadata.google.internal/", "file:///etc/passwd", "not a url"]) {
    await assert.rejects(validateWebhookUrl(url, publicDns), undefined, url);
  }
  await assert.rejects(validateWebhookUrl("https://evil.example/h", async () => [{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 }]), /private_address/);
  await assert.rejects(validateWebhookUrl("https://gone.example/h", async () => { throw new Error("ENOTFOUND"); }), /unresolvable/);
  assert.equal((await validateWebhookUrl("https://example.com/h", publicDns)).url.hostname, "example.com");
});

test("delivery checks DNS again, pins the address, signs the body and refuses redirects", async () => {
  const hook = { url: "https://example.com/h", secret: "s3cret" };
  let sent: TransportInit | undefined;
  const transport = async (_url: URL, init: TransportInit) => { sent = init; return { status: 204 }; };
  assert.equal(await deliverWebhook(hook, { type: "relay_success" }, { lookup: publicDns, transport }), true);
  assert.equal(sent!.redirect, "error");
  assert.equal(sent!.pinned.address, "93.184.215.14");
  assert.equal(sent!.headers["x-pqa-signature-256"], `sha256=${createHmac("sha256", "s3cret").update(sent!.body).digest("hex")}`);
  sent = undefined;
  assert.equal(await deliverWebhook(hook, { type: "x" }, { lookup: async () => [{ address: "127.0.0.1", family: 4 }], transport }), false);
  assert.equal(sent, undefined);
  assert.equal(await deliverWebhook(hook, { type: "x" }, { lookup: publicDns, transport: async () => ({ status: 302 }) }), false);
});

test("keys are shown once, stored only as hashes, and survive a restart", async () => {
  const file = join(dir, "store.json");
  const first = await serve({ store: createDeveloperApiStore({ file }) });
  const key = await first.newKey();
  assert.match(key, /^pqa_test_[A-Za-z0-9_-]{32}$/);
  assert.ok(!readFileSync(file, "utf8").includes(key));
  assert.equal((await first.call("GET", "/usage", { key })).body.plan, "free");
  const again = await serve({ store: createDeveloperApiStore({ file }) });
  assert.equal((await again.call("GET", "/usage", { key })).status, 200);
  assert.equal((await again.call("GET", "/usage", { key: `pqa_test_${"a".repeat(32)}` })).status, 401);
  assert.equal((await again.call("GET", "/usage")).status, 401);
});

test("three self-service keys per address per day", async () => {
  const s = await serve();
  for (let i = 0; i < 3; i++) assert.equal((await s.call("POST", "/keys")).status, 201);
  assert.equal((await s.call("POST", "/keys")).status, 429);
  s.clock.at += 86_400_000;
  assert.equal((await s.call("POST", "/keys")).status, 201);
});

test("the minute window slides and the daily relay quota resets at UTC midnight", async () => {
  const s = await serve();
  const key = await s.newKey();
  for (let i = 0; i < PLAN_TIERS.free.relaysPerDay; i++) {
    assert.equal((await s.call("POST", "/relay", { key, body: { account, action: "agent" } })).status, 200);
    s.clock.at += 2_500;
  }
  const over = await s.call("POST", "/relay", { key, body: { account, action: "agent" } });
  assert.deepEqual([over.status, over.body.error], [429, "daily_limit"]);
  s.clock.at += 60_000;
  for (let i = 0; i < PLAN_TIERS.free.requestsPerMinute; i++) assert.equal((await s.call("GET", "/usage", { key })).status, 200);
  const limited = await s.call("GET", "/usage", { key });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  s.clock.at = Date.parse("2026-12-30T00:00:01Z");
  const usage = (await s.call("GET", "/usage", { key })).body;
  assert.equal(usage.relaysToday, 0);
  assert.equal(usage.totals.relays, 25);
});

test("admin keys need the secret", async () => {
  const off = await serve();
  assert.equal((await off.call("POST", "/admin/keys")).status, 503);
  const on = await serve({ env: { DEVELOPER_API_ADMIN_SECRET: "admin-secret-value" } });
  assert.equal((await on.call("POST", "/admin/keys", { key: "wrong" })).status, 401);
  const made = await on.call("POST", "/admin/keys", { key: "admin-secret-value", body: { plan: "paid" } });
  assert.equal(made.body.limits.relaysPerDay, 1000);
});

test("secret fields never reach the relayer, and failed relays give the quota back", async () => {
  let called = 0;
  const s = await serve({ relay: async () => { called++; throw Object.assign(new Error(), { status: 422, code: "bad_signature" }); } });
  const key = await s.newKey();
  for (const extra of [{ secretKey: "x" }, { seed: "x" }, { a: { privateKey: "x" } }]) {
    const res = await s.call("POST", "/relay", { key, body: { account, action: "agent", ...extra } });
    assert.equal(res.body.error, "secret_material_rejected");
  }
  assert.equal(called, 0);
  assert.equal((await s.call("POST", "/relay", { key, body: { account, action: "agent" } })).body.error, "bad_signature");
  assert.equal((await s.call("GET", "/usage", { key })).body.relaysToday, 0);
  const none = await serve({ relay: null });
  assert.equal((await none.call("POST", "/relay", { key: await none.newKey(), body: { account } })).status, 503);
});

test("violations and freezes become events and signed webhooks, private to their key", async () => {
  let frozen = false;
  const s = await serve({
    relay: async (body) => {
      if (frozen) throw Object.assign(new Error(), { status: 422, code: "rejected", reason: "VaultFrozen" });
      frozen = true;
      return { txHash: "0x1", violation: "OVER_LIMIT" };
    },
    isFrozen: async () => frozen,
  });
  const key = await s.newKey();
  const hook = await s.call("POST", "/webhooks", { key, body: { url: "https://example.com/hook" } });
  assert.match(hook.body.secret, /^whsec_/);
  assert.equal((await s.call("POST", "/relay", { key, body: { account, action: "agent" } })).body.violation, "OVER_LIMIT");
  await tick();
  assert.equal((await s.call("POST", "/relay", { key, body: { account, action: "agent" } })).status, 422);
  await tick();
  const { events } = (await s.call("GET", "/events", { key })).body;
  assert.deepEqual(events.map((e: { type: string }) => e.type).reverse(), ["policy_violation", "vault_frozen", "policy_violation"]);
  assert.equal(s.delivered.length, 3);
  assert.ok(!JSON.stringify((await s.call("GET", "/webhooks", { key })).body).includes("whsec_"));
  const other = await s.newKey();
  assert.deepEqual((await s.call("GET", "/events", { key: other })).body.events, []);
  assert.equal((await s.call("DELETE", `/webhooks/${hook.body.id}`, { key: other })).status, 404);
  assert.equal((await s.call("DELETE", `/webhooks/${hook.body.id}`, { key })).status, 200);
});

test("webhooks are limited by plan and checked on registration", async () => {
  const s = await serve();
  const key = await s.newKey();
  assert.equal((await s.call("POST", "/webhooks", { key, body: { url: "https://127.0.0.1/x" } })).body.error, "invalid_webhook_url");
  for (let i = 0; i < 2; i++) assert.equal((await s.call("POST", "/webhooks", { key, body: { url: `https://example.com/${i}` } })).status, 201);
  assert.equal((await s.call("POST", "/webhooks", { key, body: { url: "https://example.com/3" } })).status, 409);
});

test("wallet status and public routes; chain 56 stays off unless enabled", async () => {
  const s = await serve();
  const key = await s.newKey();
  assert.equal((await s.call("GET", `/wallets/${account}/status?agentKeyHash=0x${"1".repeat(64)}`, { key })).body.genuine, true);
  assert.equal((await s.call("GET", "/wallets/0x12/status", { key })).status, 400);
  assert.deepEqual((await s.call("GET", "/status")).body, { enabled: true, chainId: 97, relayerConfigured: true, audited: false });
  assert.equal((await s.call("GET", "/tiers")).body.tiers[1].priceLabel, "To be announced");
  const main = await serve({ chainId: 56 });
  assert.equal((await main.call("GET", "/status")).body.enabled, false);
  assert.equal((await main.call("POST", "/keys")).status, 503);
  const opted = await serve({ chainId: 56, env: { DEVELOPER_API_ENABLED: "true" } });
  assert.equal((await opted.call("POST", "/keys")).status, 201);
});

const body = { account, action: "agent" };
const capped = (file?: string, clock = { at: Date.parse("2026-12-29T10:00:00Z") }) =>
  createDeveloperApiStore({ file, now: () => clock.at, freeRelaysPerDay: 3, globalRelaysPerDay: 5 });
const paidKey = async (s: Awaited<ReturnType<typeof serve>>) => (await s.call("POST", "/admin/keys", { key: "admin", body: { plan: "paid" } })).body.apiKey as string;
const admin = { DEVELOPER_API_ADMIN_SECRET: "admin" };

test("free keys share one daily cap", async () => {
  const s = await serve({ store: capped() });
  const [a, b, c] = [await s.newKey(), await s.newKey(), await s.newKey()];
  for (const key of [a, a, b]) assert.equal((await s.call("POST", "/relay", { key, body })).status, 200);
  const over = await s.call("POST", "/relay", { key: c, body });
  assert.deepEqual([over.status, over.body.error], [429, "daily_limit"]);
  assert.equal(over.headers.get("retry-after"), String(14 * 3600));
  assert.equal((await s.call("GET", "/usage", { key: c })).body.relaysToday, 0);
});

test("a paid key can use the rest of the global cap, and no more", async () => {
  const s = await serve({ store: capped(), env: admin });
  const free = await s.newKey();
  for (let i = 0; i < 3; i++) assert.equal((await s.call("POST", "/relay", { key: free, body })).status, 200);
  assert.equal((await s.call("POST", "/relay", { key: free, body })).status, 429);
  const paid = await paidKey(s);
  for (let i = 0; i < 2; i++) assert.equal((await s.call("POST", "/relay", { key: paid, body })).status, 200);
  assert.equal((await s.call("POST", "/relay", { key: paid, body })).body.error, "daily_limit");
});

test("a failed relay gives back the key's quota and both shared caps", async () => {
  let failing = true;
  const s = await serve({ store: capped(), env: admin, relay: async () => {
    if (failing) throw Object.assign(new Error(), { status: 502, code: "chain_unavailable" });
    return { txHash: "0x1" };
  } });
  const free = await s.newKey();
  const paid = await paidKey(s);
  for (const key of [free, free, free, free, paid, paid, paid, paid, paid, paid]) assert.equal((await s.call("POST", "/relay", { key, body })).status, 502);
  assert.equal((await s.call("GET", "/usage", { key: free })).body.relaysToday, 0);
  failing = false;
  for (const key of [free, free, free, paid, paid]) assert.equal((await s.call("POST", "/relay", { key, body })).status, 200);
  assert.equal((await s.call("POST", "/relay", { key: paid, body })).status, 429);
});

test("the shared caps survive a restart and reset the next day", async () => {
  const file = join(dir, "caps.json");
  const clock = { at: Date.parse("2026-12-29T10:00:00Z") };
  const first = await serve({ store: capped(file, clock), env: admin }, clock);
  const free = await first.newKey();
  const paid = await paidKey(first);
  for (const key of [free, free, free, paid, paid]) assert.equal((await first.call("POST", "/relay", { key, body })).status, 200);
  const again = await serve({ store: capped(file, clock), env: admin }, clock);
  for (const key of [free, paid, await again.newKey()]) assert.equal((await again.call("POST", "/relay", { key, body })).status, 429);
  clock.at += 86_400_000;
  assert.equal((await again.call("POST", "/relay", { key: paid, body })).status, 200);
});

test("a storage error after sending keeps the transaction and the quota", async () => {
  const store = createDeveloperApiStore();
  const s = await serve({ store: { ...store, addEvent: async () => { throw new Error("db down"); } } });
  const key = await s.newKey();
  const res = await s.call("POST", "/relay", { key, body });
  assert.deepEqual([res.status, res.body.txHash], [200, "0xabc"]);
  assert.equal((await s.call("GET", "/usage", { key })).body.relaysToday, 1);
  const broken = await serve({ store: { ...store, findKey: async () => { throw new Error("db down"); } } });
  assert.deepEqual((await broken.call("GET", "/usage", { key })).body, { error: "storage_unavailable" });
});

test("labels are cleaned and caps must be positive integers", () => {
  assert.equal(sanitizeLabel("  a\u0000b\nc\u009f  "), "abc");
  assert.equal(sanitizeLabel("x".repeat(80)).length, 60);
  assert.equal(positiveInt("7", 100), 7);
  for (const bad of [undefined, "", "0", "-1", "1.5", "1e3", "abc"]) assert.equal(positiveInt(bad, 100), 100);
});
