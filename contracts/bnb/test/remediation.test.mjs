// Mainnet gating, the recipient timelock, zero-value checks and the relayer limits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import { createRelayer } from '../../../artifacts/api-server/src/lib/relay.ts';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const account = compile('PQAgentAccount');
const circle = compile('PQAgentCircle');
const HOUR = 3600;

test('wallets and vaults deploy on 97 and on 56 with a live precompile, nowhere else', async () => {
  const members = [keys().hash, keys().hash];
  const args = [keys().hash, 1n, ethers.ZeroAddress, 0n, 0, ethers.ZeroHash, 0];
  for (const chainId of [97, 56]) {
    const net = await chain({ chainId });
    await net.deploy(account, args);
    await net.deploy(circle, [members, 2]);
  }
  for (const options of [{ chainId: 1 }, { chainId: 56, precompile: false }, { chainId: 97, precompile: false }]) {
    const net = await chain(options);
    await assert.rejects(net.deploy(account, args));
    await assert.rejects(net.deploy(circle, [members, 2]));
  }
});

test('a vault refuses zero member hashes, at creation and at rotation', async () => {
  const net = await chain();
  await assert.rejects(net.deploy(circle, [[keys().hash, ethers.ZeroHash], 2]));
  const members = [keys(), keys()];
  const vault = await net.deploy(circle, [members.map((m) => m.hash), 2]);
  const deadline = net.now + 100;
  const digest = await vault.call('rotationDigest', [0, ethers.ZeroHash, 0, deadline]);
  const approvals = members.map((m, i) => [i, m.publicKey, sign(m, digest)]);
  await reverts(vault.call('rotate', [approvals, 0, ethers.ZeroHash, deadline]), 'BadMembers');
});

async function wallet() {
  const net = await chain();
  const owner = keys();
  const first = addr(0xf1);
  const c = await net.deploy(account, [owner.hash, 10n, first, 0n, 0, ethers.ZeroHash, HOUR], 100n);
  const self = async (name, args) => {
    const data = c.iface.encodeFunctionData(name, args);
    const deadline = net.now + 100;
    const digest = await c.call('actionDigest', [c.address, 0n, data, await c.call('nonce'), deadline]);
    return c.call('execute', [owner.publicKey, sign(owner, digest), c.address, 0n, data, deadline]);
  };
  return { net, owner, c, first, self };
}

test('adding a recipient waits for the delay; removing and cancelling are immediate', async () => {
  const { net, c, first, self } = await wallet();
  const next = addr(0xf2);
  await self('setRecipient', [next, true]);
  assert.equal(await c.call('allowed', [next]), false);
  assert.equal(await c.call('pendingRecipient', [next]), BigInt(net.now + HOUR));
  await reverts(c.call('applyRecipient', [next]), 'TooEarly');
  net.warp(HOUR);
  await c.call('applyRecipient', [next]);
  assert.equal(await c.call('allowed', [next]), true);
  await reverts(c.call('applyRecipient', [next]), 'NothingPending');
  await self('setRecipient', [first, false]);
  assert.equal(await c.call('allowed', [first]), false);
  await self('setRecipient', [first, true]);
  await self('setRecipient', [first, false]); // cancels the queued addition
  net.warp(HOUR);
  await reverts(c.call('applyRecipient', [first]), 'NothingPending');
  await reverts(c.call('setRecipient', [next, true]), 'OnlySelf');
});

test('changing the owner key drops a queued recipient', async () => {
  const { net, c, self } = await wallet();
  await self('setRecipient', [addr(0xf3), true]);
  await self('rotateKey', [keys().hash]);
  assert.equal(await c.call('pendingRecipient', [addr(0xf3)]), 0n);
  net.warp(HOUR);
  await reverts(c.call('applyRecipient', [addr(0xf3)]), 'NothingPending');
});

test('relayer counts survive a restart, and the checked gas price is the one sent', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'quota-'));
  const k = keys();
  const prices = [];
  let deadline = 2000;
  const rpc = {
    codeHash: async () => 'hash',
    read: async (_a, name, args = []) => (name === 'publicKeyHash' ? k.hash : name === 'nonce' ? 0n : ethers.keccak256(ethers.toBeHex(args[0], 32))),
    simulate: async () => null,
    estimateGas: async () => 100_000n,
    gasPrice: async () => 3_000_000_000n,
    send: async (...args) => { prices.push(args[4]); return '0x1'; },
  };
  const request = () => ({ account: addr(0xacc), action: 'cancelRotate', deadline: ++deadline, publicKey: Buffer.from(k.publicKey).toString('base64'), signature: Buffer.from(sign(k, ethers.keccak256(ethers.toBeHex(deadline, 32)))).toString('base64') });
  const start = (quotaFile) => createRelayer({ chain: rpc, accounts: { v1: 'hash' }, now: () => 1_000_000, perDay: 2, quotaFile });
  try {
    const file = join(dir, 'q.json');
    const first = start(file);
    await first(request());
    await first(request());
    await assert.rejects(start(file)(request()), (e) => e.code === 'daily_limit');
    await start(undefined)(request()); // without a file the counts are memory only
    assert.deepEqual(prices, [3_000_000_000n, 3_000_000_000n, 3_000_000_000n]);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
