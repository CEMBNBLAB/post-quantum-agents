import { test } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { Wallet, keccak256, toUtf8Bytes } from "ethers";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { createLimiter } from "./security.ts";
import { NONCE_TTL_MS, SESSION_TTL_MS, adminWallets, createWalletRegistry, csvCell, DEFAULT_ADMIN, toDisperse, validAmount, type Adopter, type AdopterStore } from "./walletRegistry.ts";

const pq = ml_dsa65.keygen();
const PQ_ACCOUNT = `0x${"ab".repeat(20)}`;
const admin = Wallet.createRandom();

function memory(): AdopterStore & { broken: boolean } {
  const rows = new Map<string, Adopter>();
  let next = 1;
  return {
    broken: false,
    async upsert({ address, pqPubkeyHash, walletType, now }) {
      if (this.broken) throw new Error("relation does not exist");
      const old = rows.get(address);
      const row: Adopter = old
        ? { ...old, walletType, lastSeenAt: now, lastSignatureAt: now, connectCount: old.connectCount + 1 }
        : { address, pqPubkeyHash, walletType, adopterNumber: next++, firstSeenAt: now, lastSeenAt: now, connectCount: 1, verified: true, lastSignatureAt: now };
      rows.set(address, row);
      return row;
    },
    async get(address) {
      if (this.broken) throw new Error("relation does not exist");
      return rows.get(address) ?? null;
    },
    async list() {
      return [...rows.values()];
    },
  };
}

async function serve() {
  const store = memory();
  let now = Date.parse("2026-12-27T00:00:00Z");
  let visitor = 0;
  const env: Record<string, string | undefined> = { ADMIN_WALLETS: admin.address };
  const app = express();
  app.set("trust proxy", true);
  app.use(express.json());
  app.use(createWalletRegistry({
    store, env, now: () => now, createLimiter,
    codeHashes: ["0xpublished"],
    chain: {
      codeHash: async (a) => (a === PQ_ACCOUNT ? "0xpublished" : "0xother"),
      publicKeyHash: async () => keccak256(pq.publicKey),
    },
    sameOrigin: (req, res, next) => (req.get("origin") === "https://pqagents.fun" ? next() : void res.status(403).json({ error: "bad_origin" })),
  }));
  const server = app.listen(0);
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}/wallet-registry`;
  /** Each call comes from a new address unless `ip` is given, so rate limits do not interfere. */
  const call = async (path: string, { body, headers = {}, ip = `10.0.${++visitor >> 8}.${visitor & 255}` }: { body?: unknown; headers?: Record<string, string>; ip?: string } = {}) => {
    const res = await fetch(base + path, { method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers: { "content-type": "application/json", origin: "https://pqagents.fun", "x-forwarded-for": ip, ...headers } });
    const text = await res.text();
    return { status: res.status, text, headers: res.headers, json: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null };
  };
  const nonce = async (address: string, purpose = "checkin") => (await call(`/nonce?address=${address}&purpose=${purpose}`)).json as { nonce: string; message: string };
  const pqProof = (message: string, secret = pq.secretKey) => ({
    signature: Buffer.from(ml_dsa65.sign(toUtf8Bytes(message), secret)).toString("base64"),
    publicKey: Buffer.from(pq.publicKey).toString("base64"),
  });
  const checkinPq = async (extra: Record<string, unknown> = {}) => {
    const n = await nonce(PQ_ACCOUNT);
    return call("/checkin", { body: { address: PQ_ACCOUNT, walletType: "pq-web", nonce: n.nonce, ...pqProof(n.message), ...extra } });
  };
  const adminToken = async (who = admin) => {
    const n = await nonce(who.address, "admin");
    return call("/admin/session", { body: { address: who.address, nonce: n.nonce, signature: await who.signMessage(n.message) } });
  };
  return { store, env, call, nonce, pqProof, checkinPq, adminToken, tick: (ms: number) => { now += ms; }, close: () => server.close() };
}

test("a challenge binds domain, purpose, address, chain and expiry", async () => {
  const s = await serve();
  const { message, nonce } = await s.nonce(admin.address.toLowerCase(), "admin");
  for (const part of ["Domain: pqagents.fun", "Purpose: admin", `Address: ${admin.address}`, "Chain ID: 97", `Nonce: ${nonce}`, "Expires: 2026-12-27T00:05:00.000Z"]) assert.ok(message.includes(part), part);
  for (const bad of ["?address=0x12&purpose=checkin", `?address=${admin.address}&purpose=other`, "?purpose=checkin"]) assert.equal((await s.call(`/nonce${bad}`)).status, 400);
  s.close();
});

test("an ML-DSA proof registers a PQ Safe account and repeat check-ins keep its number", async () => {
  const s = await serve();
  const first = await s.checkinPq();
  assert.deepEqual([first.status, first.json.adopterNumber, first.json.verified], [200, 1, true]);
  s.tick(1000);
  assert.equal((await s.checkinPq({ walletType: "pq-extension" })).json.adopterNumber, 1);
  const [row] = await s.store.list();
  assert.equal(row!.connectCount, 2);
  assert.equal(row!.pqPubkeyHash, keccak256(pq.publicKey));
  assert.deepEqual((await s.call(`/me?address=${PQ_ACCOUNT}`)).json, { registered: true, adopterNumber: 1, verified: true });
  assert.deepEqual((await s.call(`/me?address=${admin.address}`)).json, { registered: false });
  s.close();
});

test("a check-in without an ML-DSA key is refused and stores nothing, even with a valid EIP-191 signature", async () => {
  const s = await serve();
  const eoa = Wallet.createRandom();
  for (const walletType of ["pq-web", "pq-extension"]) {
    for (const publicKey of [undefined, null, ""]) {
      const n = await s.nonce(eoa.address);
      const res = await s.call("/checkin", { body: { address: eoa.address, walletType, nonce: n.nonce, signature: await eoa.signMessage(n.message), publicKey } });
      assert.deepEqual([res.status, res.json.error], [422, "pq_proof_required"]);
    }
  }
  assert.equal((await s.store.list()).length, 0);
  assert.deepEqual((await s.call(`/me?address=${eoa.address}`)).json, { registered: false });
  s.close();
});

test("wrong signatures, keys, accounts and wallet types are refused and nothing is stored", async () => {
  const s = await serve();
  const eoa = Wallet.createRandom();
  // Somebody else's EOA signature does not open an admin session either.
  const forged = await s.nonce(admin.address, "admin");
  assert.equal((await s.call("/admin/session", { body: { address: admin.address, nonce: forged.nonce, signature: await eoa.signMessage(forged.message) } })).status, 401);
  let n = await s.nonce(PQ_ACCOUNT);
  assert.equal((await s.call("/checkin", { body: { address: PQ_ACCOUNT, walletType: "pq-web", nonce: n.nonce, ...s.pqProof(n.message, ml_dsa65.keygen().secretKey) } })).json.error, "bad_signature");
  const notAccount = `0x${"cd".repeat(20)}`;
  n = await s.nonce(notAccount);
  assert.equal((await s.call("/checkin", { body: { address: notAccount, walletType: "pq-web", nonce: n.nonce, ...s.pqProof(n.message) } })).json.error, "not_a_pq_account");
  for (const walletType of ["evm", "metamask", undefined]) assert.equal((await s.checkinPq({ walletType })).json.error, "wallet_type_not_eligible");
  assert.equal((await s.checkinPq({ nonce: "00" })).json.error, "bad_nonce");
  assert.equal((await s.call("/checkin", { body: { address: PQ_ACCOUNT }, headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await s.store.list()).length, 0);
  s.close();
});

test("a nonce works once, expires, and is bound to its address and purpose", async () => {
  const s = await serve();
  const n = await s.nonce(PQ_ACCOUNT);
  const body = { address: PQ_ACCOUNT, walletType: "pq-web", nonce: n.nonce, ...s.pqProof(n.message) };
  assert.equal((await s.call("/checkin", { body })).status, 200);
  assert.equal((await s.call("/checkin", { body })).json.error, "bad_nonce");
  const late = await s.nonce(PQ_ACCOUNT);
  s.tick(NONCE_TTL_MS + 1);
  assert.equal((await s.call("/checkin", { body: { ...body, nonce: late.nonce, ...s.pqProof(late.message) } })).json.error, "bad_nonce");
  const forAdmin = await s.nonce(PQ_ACCOUNT, "admin");
  assert.equal((await s.call("/checkin", { body: { ...body, nonce: forAdmin.nonce, ...s.pqProof(forAdmin.message) } })).json.error, "bad_nonce");
  const forOther = await s.nonce(admin.address);
  assert.equal((await s.call("/checkin", { body: { ...body, nonce: forOther.nonce, ...s.pqProof(forOther.message) } })).json.error, "bad_nonce");
  s.close();
});

test("check-ins are rate limited per visitor", async () => {
  const s = await serve();
  const statuses = [];
  for (let i = 0; i < 7; i++) statuses.push((await s.call("/checkin", { body: { walletType: "evm" }, ip: "9.9.9.9" })).status);
  assert.deepEqual(statuses, [400, 400, 400, 400, 400, 429, 429]);
  s.close();
});

test("list and export need an admin signature; a non-admin gets nothing", async () => {
  const s = await serve();
  await s.checkinPq();
  for (const path of ["/list", "/export?format=csv", "/export?format=json", "/export?format=disperse&amount=1"]) {
    for (const headers of [{}, { authorization: "Bearer made-up-token-made-up-token" }] as Record<string, string>[]) {
      const res = await s.call(path, { headers });
      assert.equal(res.status, 401);
      assert.ok(!res.text.includes(PQ_ACCOUNT));
    }
  }
  const stranger = await s.adminToken(Wallet.createRandom());
  assert.equal(stranger.status, 403);
  assert.equal(stranger.json.token, undefined);

  const { json } = await s.adminToken();
  const headers = { authorization: `Bearer ${json.token}` };
  const list = await s.call("/list", { headers });
  assert.deepEqual(list.json.stats, { totalVerified: 1, extension: 0, web: 1, activeLast7Days: 1 });
  assert.equal(list.json.rows[0].address, PQ_ACCOUNT);
  const csv = await s.call("/export?format=csv", { headers });
  assert.match(csv.headers.get("content-disposition")!, /attachment; filename="pq-adopters\.csv"/);
  assert.equal(csv.headers.get("cache-control"), "no-store");
  assert.ok(csv.text.startsWith("adopterNumber,address,"));
  assert.ok((await s.call("/export?format=disperse&amount=0.5", { headers })).text.toLowerCase().includes(`${PQ_ACCOUNT},0.5`));
  for (const amount of ["", "0", "-1", "=1", "1e9"]) assert.equal((await s.call(`/export?format=disperse&amount=${amount}`, { headers })).status, 400);
  assert.equal((await s.call("/export?format=xml", { headers })).status, 400);

  s.env["ADMIN_WALLETS"] = Wallet.createRandom().address;
  assert.equal((await s.call("/list", { headers })).status, 403);
  s.env["ADMIN_WALLETS"] = admin.address;
  s.tick(SESSION_TTL_MS + 1);
  assert.equal((await s.call("/list", { headers })).status, 401);
  s.close();
});

test("a payout file lists the proven accounts", async () => {
  const s = await serve();
  await s.checkinPq();
  const headers = { authorization: `Bearer ${(await s.adminToken()).json.token}` };
  const file = (await s.call("/export?format=disperse&amount=1", { headers })).text;
  assert.equal(file.toLowerCase(), `address,amount\r\n${PQ_ACCOUNT},1\r\n`);
  s.close();
});

test("a missing table answers 503 instead of crashing", async () => {
  const s = await serve();
  s.store.broken = true;
  assert.deepEqual([(await s.call(`/me?address=${PQ_ACCOUNT}`)).status, (await s.checkinPq()).status], [503, 503]);
  assert.equal((await s.nonce(PQ_ACCOUNT)).nonce.length, 32);
  s.close();
});

test("CSV cells cannot become formulas", () => {
  for (const bad of ["=1+1", "+1", "-1", "@SUM(A1)", "\tx", "\rx"]) assert.ok(csvCell(bad).replace(/^"/, "").startsWith("'"), JSON.stringify(bad));
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  assert.equal(csvCell(null), "");
  assert.equal(toDisperse([], "1"), "address,amount\r\n");
  assert.equal(validAmount("10.5"), true);
});

test("the default admin applies only when ADMIN_WALLETS is unset", () => {
  assert.deepEqual(adminWallets({}), [DEFAULT_ADMIN.toLowerCase()]);
  assert.deepEqual(adminWallets({ ADMIN_WALLETS: "nonsense" }), []);
  assert.deepEqual(adminWallets({ ADMIN_WALLETS: ` ${admin.address} , ${DEFAULT_ADMIN}` }), [admin.address.toLowerCase(), DEFAULT_ADMIN.toLowerCase()]);
});
