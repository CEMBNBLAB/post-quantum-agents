import { test } from "node:test";
import assert from "node:assert/strict";
import {
  OrbitIndex,
  createOrbitRpc,
  ORBIT_RPC_URL,
  ORBIT_FALLBACK_RPC_URL,
  classify,
  hasMlDsaCalldata,
  TOPIC_SEALED_VAULT_CREATED,
  type RpcCall,
  type RpcLog,
  type RpcReceipt,
  type RpcTx,
} from "./orbit.ts";

import { ORBIT_SNAPSHOT } from "./orbit-snapshot.ts";

const FROZEN = "0x0cf009c3d18a58bc0260ed596d73c02aa78bce96";
const SWAP = "0x1f45fd21f92880db0de7f5664ddb97eb9c8f407f";
const FLAP = "0x4273be6a3a7d81355fd68588e8d2c6d17393fdb3";
const CURVE = "0x1d5412682256f332c3ed843693b1bb1edab113f7";
const MUA6 = "0xe3a23153aa3bcfbc8b0f0cd887e5a9819a1fa00c";
const VAULT_FACTORY = "0x08e91ebb793e169f5f41a30a152d4cfd27d12fe7";
const SEALED_VAULT = "0x111111111111111111111111111111111111aaaa";

const word = (n: number) => n.toString(16).padStart(64, "0");
const h = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const topicAddr = (a: string) => "0x" + a.slice(2).padStart(64, "0");

function log(address: string, tx: string, block: number, topics: string[] = ["0x" + "ab".repeat(32)], i = 0): RpcLog {
  return { address, topics, data: "0x", blockNumber: "0x" + block.toString(16), transactionHash: tx, logIndex: "0x" + i.toString(16) };
}

const names = new Map<string, string>([
  [FROZEN, "PQFastLaneVault"],
  [SWAP, "PQ Fast Lane swap demo vault"],
  [FLAP, "PQ Fast Lane Flap vault"],
  [CURVE, "PQ bonding curve launchpad"],
  [MUA6, "Mua shared vault v6"],
]);

function tx(hash: string, to: string | null, input: string, block = 100): RpcTx {
  return { hash, from: "0x" + "44".repeat(20), to, input, blockNumber: "0x" + block.toString(16) };
}

test("classifies post-quantum calls by contract and selector, and labels duress", () => {
  const ok: RpcReceipt = { status: "0x1", logs: [log(FROZEN, h(1), 100, ["0x686fabdb" + "0".repeat(56)])] };
  assert.equal(classify(tx(h(1), FROZEN, "0x4f712166" + "00".repeat(64)), ok, names)?.label, "Fast Lane vault");
  assert.equal(classify(tx(h(2), SWAP, "0x4f712166" + "00".repeat(64)), { status: "0x1", logs: [] }, names)?.kind, "fastlane-swap");
  assert.equal(classify(tx(h(3), FLAP, "0x4f712166" + "00".repeat(64)), { status: "0x1", logs: [] }, names)?.label, "Flap buy");
  const duress: RpcReceipt = { status: "0x1", logs: [log(FROZEN, h(4), 100, ["0xb08d8436" + "0".repeat(56)])] };
  const d = classify(tx(h(4), FROZEN, "0x4f712166"), duress, names);
  assert.equal(d?.duress, true);
  assert.equal(d?.label, "Fast Lane duress");
});

test("ignores failed transactions, ordinary calls and unsigned token creations", () => {
  assert.equal(classify(tx(h(5), FROZEN, "0x4f712166"), { status: "0x0", logs: [] }, names), null);
  // proveFunding on a Mua vault carries no post-quantum signature.
  assert.equal(classify(tx(h(6), MUA6, "0xea2de2b9" + word(1)), { status: "0x1", logs: [] }, names), null);
  // buy on the bonding curve is an ordinary wallet transaction.
  assert.equal(classify(tx(h(7), CURVE, "0xcce7ec13" + "00".repeat(64)), { status: "0x1", logs: [] }, names), null);
  // createToken without an ML-DSA-65 key and signature.
  assert.equal(classify(tx(h(8), CURVE, "0xfa04ba8a" + word(420)), { status: "0x1", logs: [] }, names), null);
  const signed = "0xfa04ba8a" + word(1) + word(1952) + "00".repeat(1952) + word(3309) + "00".repeat(3309);
  assert.equal(hasMlDsaCalldata(signed), true);
  assert.equal(classify(tx(h(9), CURVE, signed), { status: "0x1", logs: [] }, names)?.kind, "token-launch");
  // A call to an unknown contract is never counted.
  assert.equal(classify(tx(h(10), "0x" + "99".repeat(20), "0x4f712166"), { status: "0x1", logs: [] }, names), null);
});

test("counts a sealed vault action only when it carries ML-DSA-65 approvals", () => {
  const withVault = new Map(names);
  withVault.set(SEALED_VAULT, "PQ Sealed vault");
  const receipt: RpcReceipt = { status: "0x1", logs: [log(SEALED_VAULT, h(11), 100)] };
  assert.equal(classify(tx(h(11), SEALED_VAULT, "0xf06a5501"), receipt, withVault)?.kind, "sealed-launch");
  assert.equal(classify(tx(h(12), SEALED_VAULT, "0x12345678"), receipt, withVault), null);
});

interface FakeChain {
  head: number;
  logs: (RpcLog & { })[];
  txs: Map<string, { tx: RpcTx; receipt: RpcReceipt }>;
  calls: { method: string; params: unknown[] }[];
  fail: boolean;
}

function fakeRpc(chain: FakeChain): RpcCall {
  return async (method, params) => {
    chain.calls.push({ method, params });
    if (chain.fail) throw new Error("rpc down");
    if (method === "eth_blockNumber") return "0x" + chain.head.toString(16);
    if (method === "eth_getLogs") {
      const q = params[0] as { fromBlock: string; toBlock: string; address: string[] };
      const from = Number.parseInt(q.fromBlock, 16);
      const to = Number.parseInt(q.toBlock, 16);
      const set = new Set(q.address.map((a) => a.toLowerCase()));
      assert.ok(set.size <= 10, "publicnode allows at most 10 addresses");
      assert.ok(to - from < 10_000, "publicnode allows at most 10,000 blocks");
      return chain.logs.filter((l) => set.has(l.address.toLowerCase()) && Number.parseInt(l.blockNumber, 16) >= from && Number.parseInt(l.blockNumber, 16) <= to);
    }
    if (method === "eth_getTransactionByHash") return chain.txs.get(params[0] as string)?.tx ?? null;
    if (method === "eth_getTransactionReceipt") return chain.txs.get(params[0] as string)?.receipt ?? null;
    if (method === "eth_getBlockByNumber") return { timestamp: "0x" + (1_700_000_000 + Number.parseInt(params[0] as string, 16)).toString(16) };
    throw new Error("unexpected " + method);
  };
}

function addTx(chain: FakeChain, hash: string, to: string, input: string, block: number, emitter = to, topics?: string[]) {
  chain.logs.push(log(emitter, hash, block, topics));
  chain.txs.set(hash, { tx: tx(hash, to, input, block), receipt: { status: "0x1", logs: [log(emitter, hash, block, topics)] } });
}

test("index keeps history, scans only new blocks, and discovers sealed vaults", async () => {
  const chain: FakeChain = { head: 151_800_000, logs: [], txs: new Map(), calls: [], fail: false };
  addTx(chain, h(21), FROZEN, "0x4f712166", 151_728_717);
  addTx(chain, h(22), MUA6, "0xea2de2b9", 151_357_248);
  addTx(chain, h(23), SWAP, "0x4f712166", 151_732_850);
  // A sealed vault created by the factory, then a post-quantum withdrawal on that vault.
  chain.logs.push(log(VAULT_FACTORY, h(24), 151_500_000, [TOPIC_SEALED_VAULT_CREATED, topicAddr(SEALED_VAULT)]));
  chain.txs.set(h(24), { tx: tx(h(24), "0x000042108465206185a077edc3f3fd2b49060000", "0x2d9bc0de", 151_500_000), receipt: { status: "0x1", logs: [] } });
  addTx(chain, h(25), SEALED_VAULT, "0xf06a5501", 151_500_100, SEALED_VAULT);

  const index = new OrbitIndex(fakeRpc(chain));
  await index.refresh(true);
  let p = index.payload();
  assert.equal(p.total, 3);
  assert.deepEqual(p.byKind, { "fastlane-vault": 1, "fastlane-swap": 1, "sealed-launch": 1 });
  assert.equal(p.transactions[0]!.url, "https://testnet.bscscan.com/tx/" + h(25));
  assert.ok(p.sources.some((s) => s.address === SEALED_VAULT));

  const before = chain.calls.filter((c) => c.method === "eth_getLogs").length;
  // Within the refresh window nothing is read again.
  await index.refresh();
  assert.equal(chain.calls.filter((c) => c.method === "eth_getLogs").length, before);

  // A new post-quantum swap arrives; the incremental scan only covers recent blocks and keeps old transactions.
  chain.head += 50;
  addTx(chain, h(26), SWAP, "0x4f712166", chain.head - 10);
  const mark = chain.calls.length;
  await index.refresh(true);
  const ranges = chain.calls.slice(mark).filter((c) => c.method === "eth_getLogs").map((c) => c.params[0] as { fromBlock: string });
  assert.ok(ranges.length > 0);
  for (const r of ranges) assert.ok(Number.parseInt(r.fromBlock, 16) > 151_790_000, "incremental scan starts near the last scanned block");
  p = index.payload();
  assert.equal(p.total, 4);
  assert.equal(p.transactions.at(-1)!.hash, h(26));

  // If the RPC fails later, cached history is still served and marked stale.
  chain.fail = true;
  await index.refresh(true);
  p = index.payload();
  assert.equal(p.total, 4);
  assert.equal(p.stale, true);
});




test("saved history survives pruned RPC history and new transactions are retried after a failure", async () => {
  const snapshot = structuredClone(ORBIT_SNAPSHOT);
  assert.equal(new Set(snapshot.transactions.map((t) => t.hash)).size, snapshot.transactions.length);
  assert.ok(snapshot.transactions.length >= 51);
  const chain: FakeChain = { head: snapshot.scannedToBlock + 13, logs: [], txs: new Map(), calls: [], fail: false };
  const base = fakeRpc(chain);
  let missing = false;
  const rpc: RpcCall = async (method, params) => {
    if (missing && method === "eth_getTransactionReceipt") return null;
    return base(method, params);
  };
  const index = new OrbitIndex(rpc, snapshot);
  await index.refresh(true);
  assert.equal(index.payload().total, snapshot.transactions.length);
  for (const c of chain.calls.filter((c) => c.method === "eth_getLogs")) {
    assert.equal(Number.parseInt((c.params[0] as { fromBlock: string }).fromBlock, 16), snapshot.scannedToBlock + 1);
  }

  chain.head += 20;
  addTx(chain, h(30), FLAP, "0x4f712166", chain.head - 10);
  missing = true;
  await index.refresh(true);
  assert.equal(index.payload().stale, true);
  assert.equal(index.payload().total, snapshot.transactions.length);

  missing = false;
  await index.refresh(true);
  assert.equal(index.payload().stale, false);
  assert.equal(index.payload().total, snapshot.transactions.length + 1);
  assert.ok(index.payload().transactions.some((t) => t.hash === h(30)));

  chain.fail = true;
  await index.refresh(true);
  const calls = chain.calls.length;
  await index.refresh();
  assert.equal(chain.calls.length, calls, "failed refreshes are also throttled");
  assert.equal(index.payload().total, snapshot.transactions.length + 1);
});

test("RPC falls back when publicnode has pruned history and splits fallback log ranges", async () => {
  const calls: { url: string; method: string }[] = [];
  const ranges: [number, number][] = [];
  const rpc = createOrbitRpc(async (url, method, params) => {
    calls.push({ url, method });
    if (url === ORBIT_RPC_URL) throw new Error("RPC eth_getLogs: pruned history unavailable");
    assert.equal(url, ORBIT_FALLBACK_RPC_URL);
    const f = params[0] as { fromBlock: string; toBlock: string };
    ranges.push([Number.parseInt(f.fromBlock, 16), Number.parseInt(f.toBlock, 16)]);
    return [ranges.length];
  }, 0);
  const result = await rpc("eth_getLogs", [{ fromBlock: "0x64", toBlock: "0x" + (100 + 8999).toString(16), address: [FROZEN] }]);
  assert.deepEqual(result, [1, 2]);
  assert.deepEqual(ranges, [[100, 5099], [5100, 9099]]);
  assert.equal(calls.filter((c) => c.url === ORBIT_RPC_URL).length, 1);
});
