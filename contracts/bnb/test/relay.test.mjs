// The API's gasless relayer against the real contract on the local EVM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import solc from 'solc';
import { compile } from '../compile.mjs';
import { createRelayer } from '../../../artifacts/api-server/src/lib/relay.ts';
import { actionDigest, signSafeAction, signTokenTransfer, tokenDigest } from '../../../artifacts/post-quantum-agents/src/lib/onchain/safe.ts';
import { slh_dsa_sha2_128s as slh } from '@noble/post-quantum/slh-dsa.js';
import { addr, chain, keys, sign } from './evm.mjs';

const compiled = compile('PQAgentAccount');
const token = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'Mocks.sol': { content: readFileSync(new URL('./Mocks.sol', import.meta.url), 'utf8') } },
  settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
}))).contracts['Mocks.sol'].MockBep20;
const friend = addr(0xb0b);
const HASH = ethers.keccak256(compiled.runtime);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

async function setup(options = {}) {
  const net = await chain();
  const seed = '22'.repeat(32);
  const { safeKeys } = await import('../../../artifacts/post-quantum-agents/src/lib/onchain/safe.ts');
  const account = await net.deploy(compiled, [ethers.keccak256(safeKeys(seed).publicKey), 10n, ethers.ZeroAddress, 20n, 86400, ethers.ZeroHash, 3600], 100n);
  const bep20 = await net.deploy({ abi: token.abi, bytecode: '0x' + token.evm.bytecode.object });
  const sent = [];
  // Simulation on this EVM would change state, so "simulate" only checks what would be refused up front.
  const rpc = {
    codeHash: async (a) => (a.toLowerCase() === account.address.toLowerCase() ? HASH : ethers.keccak256('0x')),
    read: (_a, name, args = []) => account.call(name, args),
    simulate: async (_a, name, args) => {
      if (name === 'execute' && args[3] > 10n) return 'OverLimit';
      return null;
    },
    violation: async () => null,
    estimateGas: async () => options.gas ?? 300_000n,
    gasPrice: async () => 1_000_000_000n,
    send: async (_a, name, args) => { await account.call(name, args); sent.push(name); return '0x' + 'ab'.repeat(32); },
  };
  const now = () => net.now * 1000;
  const relay = createRelayer({ chain: rpc, accounts: { v6: HASH }, now, ...options.limits });
  const record = { v: 1, seed, limit: '10', periodLimit: '20', delay: 3600, guardianKeyHash: '', funding: '0', address: account.address };
  const state = async () => ({ nonce: Number(await account.call('nonce')), now: net.now });
  const native = async (value = 1n) => {
    const s = signSafeAction(record, await state(), friend, value);
    return { account: account.address, action: 'execute', target: friend, value: value.toString(), data: '0x', publicKey: b64(s.publicKey), signature: b64(s.signature), deadline: s.deadline };
  };
  return { net, account, bep20, relay, record, state, native, sent };
}

const refused = (promise, code) => assert.rejects(promise, (e) => { assert.equal(e.code, code, e.message); return true; });

test('browser and contract agree on what is signed', async () => {
  const { account, bep20 } = await setup();
  const a = ethers.hexlify(actionDigest(account.address, 3, friend, 5n, '0x', 99));
  assert.equal(a, await account.call('actionDigest', [friend, 5n, '0x', 3, 99]));
  const b = ethers.hexlify(tokenDigest(account.address, 3, bep20.address, friend, 5n, 99));
  assert.equal(b, await account.call('tokenDigest', [bep20.address, friend, 5n, 3, 99]));
});

test('a valid signed action and token transfer are relayed', async () => {
  const { net, account, bep20, relay, record, state, native, sent } = await setup();
  await relay(await native(5n));
  assert.equal(await net.balance(friend), 5n);

  const data = account.iface.encodeFunctionData('setTokenLimits', [bep20.address, 50n, 50n]);
  const policy = signSafeAction(record, await state(), account.address, 0n, data);
  await relay({ account: account.address, action: 'execute', target: account.address, value: '0', data, publicKey: b64(policy.publicKey), signature: b64(policy.signature), deadline: policy.deadline });
  await bep20.call('mint', [account.address, 50n]);
  const s = signTokenTransfer(record, await state(), bep20.address, friend, 50n);
  await relay({ account: account.address, action: 'token', token: bep20.address, to: friend, amount: '50', publicKey: b64(s.publicKey), signature: b64(s.signature), deadline: s.deadline });
  assert.equal(await bep20.call('balanceOf', [friend]), 50n);
  assert.deepEqual(sent, ['execute', 'execute', 'executeTokenTransfer']);
});

test('nothing is sent for a bad request', async () => {
  const { account, relay, native, sent, net } = await setup();
  const good = await native();
  await refused(relay({ ...good, account: friend }), 'not_a_pq_account');
  await refused(relay({ ...good, value: '2' }), 'bad_signature');
  await refused(relay({ ...good, publicKey: b64(keys().publicKey) }), 'wrong_key');
  await refused(relay({ ...good, signature: 'AAAA' }), 'invalid_input');
  await refused(relay({ ...good, deadline: net.now - 1 }), 'invalid_input');
  await refused(relay({ ...good, deadline: net.now + 7200 }), 'invalid_input');
  await refused(relay({ ...good, data: '0xa9059cbb' }), 'invalid_input'); // calldata to another address
  await refused(relay({ ...good, action: 'deploy' }), 'invalid_input');
  await refused(relay(await native(11n)), 'rejected');
  assert.equal(sent.length, 0);
  assert.equal(await account.call('nonce'), 0n);
});

test('gas, repeats and daily use are capped', async () => {
  const costly = await setup({ gas: 2_000_000n });
  await refused(costly.relay(await costly.native()), 'too_expensive');

  const { relay, native, sent } = await setup({ limits: { perAccountPerDay: 2 } });
  const first = await native();
  await relay(first);
  await refused(relay(first), 'bad_signature'); // the nonce moved on
  await relay(await native());
  await refused(relay(await native()), 'daily_limit');
  assert.equal(sent.length, 2);
});

// ---- v6: checked agent payments and unfreezing ----

const cold = slh.keygen(new Uint8Array(48).fill(9));
const coldHex = ethers.hexlify(cold.publicKey);
const shop = addr(0xb0b);
const V5 = readFileSync(new URL('../../../artifacts/post-quantum-agents/src/lib/onchain/contract-v5.ts', import.meta.url), 'utf8').match(/RUNTIME_V5 = '(0x[0-9a-f]+)'/)[1];

/** Like `setup`, but the relayer's reads, simulations and sends all run against the contract. */
async function v6(limits = {}, { version = 6, coldKey = false } = {}) {
  const net = await chain();
  const [owner, agent, second] = [keys(), keys(), keys()];
  const account = await net.deploy(compiled, [owner.hash, 10n, ethers.ZeroAddress, 100n, 86400, ethers.ZeroHash, 3600], 1000n);
  const self = async (name, args) => {
    const deadline = net.now + 600;
    const data = account.iface.encodeFunctionData(name, args);
    const digest = await account.call('actionDigest', [account.address, 0n, data, await account.call('nonce'), deadline]);
    await account.call('execute', [owner.publicKey, sign(owner, digest), account.address, 0n, data, deadline]);
  };
  for (const k of [agent, second]) await self('addSessionAgent', [k.hash, shop, 10n, 100n, net.now + 7 * 86400]);
  if (coldKey) await self('setSlhDsaKey', [coldHex]);
  if (version === 5) await net.setCode(account.address, V5);
  const sent = [];
  const rpc = {
    codeHash: async () => ethers.keccak256(version === 5 ? V5 : compiled.runtime),
    read: (_a, name, args = []) => account.peek(name, args),
    simulate: async (_a, name, args) => account.peek(name, args).then(() => null, (e) => e.revert ?? 'reverted'),
    violation: async (_a, args) => {
      const [executed, why] = await account.peek('executeAsAgentChecked', args);
      return executed ? null : ethers.decodeBytes32String(why);
    },
    estimateGas: async () => 300_000n,
    gasPrice: async () => 1_000_000_000n,
    send: async (_a, name, args) => { if (!limits.stuck) await account.call(name, args); sent.push(name); return '0x' + 'ab'.repeat(32); },
  };
  const relay = createRelayer({ chain: rpc, accounts: { v6: HASH, v5: ethers.keccak256(V5) }, now: () => net.now * 1000, ...limits });
  const pay = async (value, key = agent, { target = shop, signer = key } = {}) => {
    const deadline = net.now + 600;
    const nonce = (await account.peek('agentSession', [key.hash]))[5];
    const digest = await account.peek('agentDigest', [key.hash, target, value, nonce, deadline]);
    return { account: account.address, action: 'agent', target, value: value.toString(), publicKey: b64(key.publicKey), signature: b64(sign(signer, digest)), deadline };
  };
  const ownerUnfreeze = async (action = 'unfreeze', key = owner) => {
    const deadline = net.now + 600;
    const digest = action === 'unfreeze' ? await account.peek('unfreezeDigest', [0x71, deadline]) : await account.peek('requestUnfreezeDigest', [deadline]);
    return { account: account.address, action, ...(action === 'unfreeze' ? { scheme: 0x71 } : {}), publicKey: b64(key.publicKey), signature: b64(sign(key, digest)), deadline };
  };
  const coldUnfreeze = async (key = cold) => {
    const deadline = net.now + 600;
    const digest = ethers.getBytes(await account.peek('unfreezeDigest', [0x72, deadline]));
    return { account: account.address, action: 'unfreeze', scheme: 0x72, publicKey: b64(key.publicKey), signature: b64(slh.sign(digest, key.secretKey)), deadline };
  };
  return { net, account, relay, sent, self, pay, ownerUnfreeze, coldUnfreeze, owner, agent, second };
}

test('a v6 agent breach is relayed as a recorded strike, never as a payment', async () => {
  const { net, account, relay, sent, pay } = await v6();
  assert.equal((await relay(await pay(5n))).violation, undefined);
  assert.equal((await relay(await pay(11n))).violation, 'OVER_LIMIT');
  assert.equal((await relay(await pay(1n, undefined, { target: addr(0xbad) }))).violation, 'TARGET_NOT_ALLOWED');
  assert.deepEqual(sent, Array(3).fill('executeAsAgentChecked'));
  assert.deepEqual([await account.call('strikeCount'), await net.balance(shop)], [2n, 5n]);
  await relay(await pay(11n));
  await refused(relay(await pay(1n)), 'rejected'); // frozen now: nothing is paid for
  assert.equal(sent.length, 4);
});

test('a v5 wallet keeps the reverting path, so a breach costs nothing', async () => {
  const { relay, sent, pay } = await v6({}, { version: 5 });
  await refused(relay(await pay(11n)), 'rejected');
  await relay(await pay(5n));
  assert.deepEqual(sent, ['executeAsAgent']);
});

test('no gas for unknown, revoked, expired or wrongly signed agent payments', async () => {
  const { net, relay, sent, pay, self, agent, second } = await v6();
  await refused(relay(await pay(11n, undefined, { signer: keys() })), 'bad_signature');
  const stranger = await pay(1n);
  await refused(relay({ ...stranger, publicKey: b64(keys().publicKey) }), 'rejected');
  await refused(relay({ ...stranger, signature: b64(new Uint8Array(3309)) }), 'bad_signature');
  await refused(relay({ ...stranger, signature: b64(new Uint8Array(3308)) }), 'invalid_input');
  await self('revokeSessionAgent', [agent.hash]);
  await refused(relay(await pay(11n)), 'rejected');
  const later = await pay(1n, second);
  net.warp(8 * 86400);
  await refused(relay({ ...later, deadline: net.now + 100 }), 'rejected');
  assert.equal(sent.length, 0);
});

test('breaches count against the agent quota and their own daily ceiling', async () => {
  const one = await v6({ perAgentPerDay: 2 });
  await one.self('setMaxStrikes', [0n]);
  await one.relay(await one.pay(11n));
  await one.relay(await one.pay(11n));
  await refused(one.relay(await one.pay(11n)), 'daily_limit');
  const two = await v6({ violationsPerDay: 1 });
  await two.relay(await two.pay(11n));
  await refused(two.relay(await two.pay(11n, two.second)), 'daily_limit');
  await two.relay(await two.pay(1n, two.second)); // honest payments still go
  assert.equal(two.sent.length, 2);
});

test('only one payment per agent nonce is in flight, whatever its amount', async () => {
  const { relay, sent, pay, second } = await v6({ stuck: true });
  const [a, b, c] = [await pay(1n), await pay(2n), await pay(1n, second)];
  const results = await Promise.allSettled([relay(a), relay(b)]);
  assert.deepEqual(results.map((r) => r.status === 'fulfilled' ? 'sent' : r.reason.code).sort(), ['already_submitted', 'sent']);
  await refused(relay(b), 'already_submitted');
  await relay(c);
  assert.equal(sent.length, 2);
});

test('the relayer unfreezes with 0x71 only while no cold key is set, and with 0x72', async () => {
  for (const coldKey of [false, true]) {
    const { account, relay, sent, pay, ownerUnfreeze, coldUnfreeze, self } = await v6({}, { coldKey });
    await refused(relay(await ownerUnfreeze()), 'rejected'); // nothing to unfreeze
    if (!coldKey) await refused(relay(await coldUnfreeze()), 'wrong_key');
    for (let i = 0; i < 3; i++) await relay(await pay(11n));
    await refused(relay(await ownerUnfreeze('unfreeze', keys())), 'wrong_key');
    const good = coldKey ? await coldUnfreeze() : await ownerUnfreeze();
    await refused(relay({ ...good, scheme: 0x73 }), 'invalid_input');
    await refused(relay({ ...good, scheme: coldKey ? 0x71 : 0x72 }), 'invalid_input'); // lengths follow the scheme
    await refused(relay({ ...good, deadline: good.deadline + 1 }), 'bad_signature');
    if (coldKey) {
      await refused(relay(await coldUnfreeze(slh.keygen())), 'wrong_key');
      await refused(relay(await ownerUnfreeze()), 'rejected'); // ColdKeyRequired
      await relay(await ownerUnfreeze('requestUnfreeze'));
      await refused(relay(await ownerUnfreeze('requestUnfreeze')), 'rejected'); // already pending
      assert.ok(await account.call('pendingUnfreeze'));
    } else await refused(relay(await ownerUnfreeze('requestUnfreeze')), 'rejected');
    const before = sent.length;
    await relay(coldKey ? await coldUnfreeze() : await ownerUnfreeze());
    assert.equal(sent.length, before + 1);
    assert.equal(await account.call('vaultFrozen'), false);
  }
});

test('a frozen v6 wallet is not sent owner payments', async () => {
  const { relay, pay, sent, account, owner, net } = await v6();
  for (let i = 0; i < 3; i++) await relay(await pay(11n));
  const deadline = net.now + 600;
  const digest = await account.peek('actionDigest', [shop, 1n, '0x', await account.peek('nonce'), deadline]);
  await assert.rejects(relay({ account: account.address, action: 'execute', target: shop, value: '1', data: '0x', publicKey: b64(owner.publicKey), signature: b64(sign(owner, digest)), deadline }), (e) => e.reason === 'VaultFrozen');
  assert.equal(sent.length, 3);
});
