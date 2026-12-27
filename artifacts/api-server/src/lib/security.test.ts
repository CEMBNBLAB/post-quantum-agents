import { test } from "node:test";
import assert from "node:assert/strict";
import { SECURITY_HEADERS, createLimiter, isAcceptableNote, isAllowedOrigin } from "./security.ts";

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
