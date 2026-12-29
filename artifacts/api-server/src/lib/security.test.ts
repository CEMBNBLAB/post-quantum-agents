import { test } from "node:test";
import assert from "node:assert/strict";
import { SECURITY_HEADERS, createLimiter, isAcceptableNote, isAllowedOrigin, cached, isBotAgentRequest } from "./security.ts";

const prod = { NODE_ENV: "production", REPLIT_DOMAINS: "my-app.replit.app" };

test("only the site, the project's Replit domains and local development may call the API", () => {
  assert.ok(isAllowedOrigin("https://pqagents.fun", prod));
  assert.ok(isAllowedOrigin("https://my-app.replit.app", prod));
  assert.ok(isAllowedOrigin("http://localhost:5173", {}));
  for (const origin of ["http://pqagents.fun", "https://pqagents.fun.evil.example", "https://other.replit.app", "http://localhost:5173", "null", ""]) {
    assert.ok(!isAllowedOrigin(origin, prod), origin);
  }
});

test("the limiter blocks past the maximum and recovers", () => {
  const limit = createLimiter(2, 60_000);
  assert.equal(limit("a", 0), 0);
  assert.equal(limit("a", 1), 0);
  assert.equal(limit("a", 1000), 59);
  assert.equal(limit("b", 1000), 0);
  assert.equal(limit("a", 60_001), 0);
});

test("payment notes must be empty or sealed", () => {
  assert.ok(isAcceptableNote(""));
  assert.ok(isAcceptableNote("enc1:{}"));
  assert.ok(!isAcceptableNote("rent for March"));
  assert.ok(!isAcceptableNote(" enc1:{}"));
});

test("required headers are present", () => {
  assert.equal(SECURITY_HEADERS["X-Frame-Options"], "DENY");
  assert.equal(SECURITY_HEADERS["X-Content-Type-Options"], "nosniff");
  assert.equal(SECURITY_HEADERS["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.match(SECURITY_HEADERS["Content-Security-Policy"]!, /frame-ancestors 'none'/);
});

test("a cached read is repeated only after its time, and a failure gives null", async () => {
  let calls = 0;
  const read = cached(async () => { if (++calls === 2) throw new Error("rpc"); return calls; }, 1000);
  assert.deepEqual([await read(0), await read(999), calls], [1, 1, 1]);
  assert.deepEqual([await read(1000), await read(1500), calls], [null, null, 2]);
  assert.equal(await read(2000), 3);
});

test("a full table evicts the oldest entries and keeps blocked keys blocked", () => {
  const limit = createLimiter(1, 60_000, 20);
  limit("blocked", 0);
  assert.ok(limit("blocked", 0) > 0);
  limit("oldest-quiet", 0);
  for (let i = 0; i < 18; i++) limit(`k${i}`, 1);
  assert.equal(limit("new", 2), 0); // table full: two entries make room
  assert.ok(limit("blocked", 3) > 0, "an active limit was lifted");
  assert.ok(limit("k17", 3) > 0, "a recent entry was dropped"); // its second hit
  assert.equal(limit("oldest-quiet", 3), 0); // forgotten, so counted afresh
});

test("only a bare agent payment is accepted without an Origin", () => {
  const body = { account: `0x${"1".repeat(40)}`, action: "agent", publicKey: "a", signature: "b", deadline: 1, target: `0x${"2".repeat(40)}`, value: "1" };
  assert.ok(isBotAgentRequest(body));
  for (const bad of [{ ...body, action: "execute" }, { ...body, data: "0x" }, { ...body, account: "0x1" }, { ...body, value: undefined, extra: 1 }, null, []]) assert.ok(!isBotAgentRequest(bad));
});

test("bots may also send v7 token payments and calls, with exactly their fields", () => {
  const a = "0x1111111111111111111111111111111111111111";
  const base = { account: a, publicKey: "k", signature: "s", deadline: 1 };
  const token = { ...base, action: "agentToken", token: a, to: a, amount: "1" };
  const call = { ...base, action: "agentCall", target: a, value: "0", data: "0x12345678", approvalAmount: "0" };
  assert.ok(isBotAgentRequest(token));
  assert.ok(isBotAgentRequest(call));
  for (const bad of [{ ...token, target: a }, { ...token, to: "0x1" }, { ...call, approvalAmount: undefined, x: 1 }, { ...call, action: "execute" }, { ...base, action: "toString" }]) {
    assert.ok(!isBotAgentRequest(bad));
  }
});
