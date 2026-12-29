// The first v6 build (before the cold-key lock) is deployed by the live site, so it must stay recognised and usable.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import { slh_dsa_sha2_128s as slh } from '@noble/post-quantum/slh-dsa.js';
import { compile } from '../compile.mjs';
import { createRelayer } from '../../../artifacts/api-server/src/lib/relay.ts';
import { ACCOUNT_CODE } from '../../../artifacts/api-server/src/lib/account-code.ts';
import { checkRegistration } from '../../../artifacts/api-server/src/lib/registry.ts';
import { NO_AGENT, signRegistration } from '../../../lib/hub-protocol/src/registry.ts';
import { RUNTIME } from '../../../artifacts/post-quantum-agents/src/lib/onchain/contract.ts';
import { RUNTIME_V6 } from '../../../artifacts/post-quantum-agents/src/lib/onchain/contract-v6.ts';
import { RUNTIME_V5 } from '../../../artifacts/post-quantum-agents/src/lib/onchain/contract-v5.ts';
import { RUNTIME_V6_INITIAL } from '../../../artifacts/post-quantum-agents/src/lib/onchain/contract-v6-initial.ts';
import { readBreaker, readSafe } from '../../../artifacts/post-quantum-agents/src/lib/onchain/safe.ts';
import { INITIAL_V6_CODE_HASH, readBreakerStatus } from '../../../lib/sdk/src/breaker.ts';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

// The web app's imports have no extension; Node needs one.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.')) throw error;
      return next(`${specifier}.ts`, context);
    }
  },
});
const { identify } = await import('../../../artifacts/post-quantum-agents/src/lib/onchain/published.ts');

const compiled = compile('PQAgentAccount');
const HASH = ethers.keccak256(RUNTIME_V6_INITIAL);
const shop = addr(0xb0b);
const cold = slh.keygen(new Uint8Array(48).fill(5));
const coldHex = ethers.hexlify(cold.publicKey);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

/** A wallet running the earlier runtime. Its storage is a prefix of the hardened one's, so the constructor's state fits. */
async function setup() {
  const net = await chain();
  const [owner, agent] = [keys(), keys()];
  const account = await net.deploy(compiled, [owner.hash, 10n, ethers.ZeroAddress, 100n, 86400, ethers.ZeroHash, 3600], 1000n);
  await net.setCode(account.address, RUNTIME_V6_INITIAL);
  const self = async (name, args) => {
    const deadline = net.now + 600;
    const data = account.iface.encodeFunctionData(name, args);
    const digest = await account.call('actionDigest', [account.address, 0n, data, await account.call('nonce'), deadline]);
    await account.call('execute', [owner.publicKey, sign(owner, digest), account.address, 0n, data, deadline]);
  };
  await self('addSessionAgent', [agent.hash, shop, 10n, 100n, net.now + 7 * 86400]);
  const pay = async (value) => {
    const deadline = net.now + 600;
    const digest = await account.peek('agentDigest', [agent.hash, shop, value, (await account.peek('agentSession', [agent.hash]))[5], deadline]);
    return { account: account.address, action: 'agent', target: shop, value: value.toString(), publicKey: b64(agent.publicKey), signature: b64(sign(agent, digest)), deadline };
  };
  return { net, owner, agent, account, self, pay };
}

/** What ethers' Contract and the SDK need from a node, answered by the local chain. */
function node({ net, account }) {
  const call = async (data) => {
    const parsed = account.iface.parseTransaction({ data }) ?? assert.fail('unknown call');
    const out = await account.peek(parsed.name, [...parsed.args]);
    return account.iface.encodeFunctionResult(parsed.name, parsed.fragment.outputs.length === 1 ? [out] : [...out]);
  };
  return {
    provider: { getCode: async () => RUNTIME_V6_INITIAL, getBalance: async () => net.balance(account.address), getBlock: async () => ({ timestamp: net.now }), call: (tx) => call(tx.data) },
    rpc: { request: async ({ method, params }) => (method === 'eth_getCode' ? RUNTIME_V6_INITIAL : call(params[0].data)) },
  };
}

test('the earlier v6 is a different, recognised runtime, labelled as such', async () => {
  assert.notEqual(RUNTIME_V6_INITIAL, RUNTIME_V6);
  assert.deepEqual([ACCOUNT_CODE.v7, ACCOUNT_CODE.v6, ACCOUNT_CODE.v6Initial], [ethers.keccak256(RUNTIME), ethers.keccak256(RUNTIME_V6), HASH]);
  assert.equal(INITIAL_V6_CODE_HASH, HASH);
  const initial = await identify(RUNTIME_V6_INITIAL);
  assert.deepEqual([initial.kind, initial.version, initial.name], ['account', 6, 'PQAgentAccount v6 (initial, before cold-key lock)']);
  assert.match((await identify(RUNTIME)).name, /v7 \(PQ Safe Wallet/);
  assert.match((await identify(RUNTIME_V6)).name, /v6 \(PQ Safe Wallet/);
  assert.equal((await identify(RUNTIME_V5)).version, 5);
});

test('the web app and SDK read an earlier v6 without calling functions it lacks', async () => {
  const wallet = await setup();
  const { account, self } = wallet;
  for (const missing of ['unfreezeRequestNonce', 'pendingUnfreeze']) await assert.rejects(account.peek(missing));
  await self('setSlhDsaKey', [coldHex]);
  const { provider, rpc } = node(wallet);
  const state = await readSafe(provider, account.address);
  assert.deepEqual([state.genuine, state.version, state.initialV6], [true, 6, true]);
  const breaker = await readBreaker(provider, account.address, state.version, state.initialV6);
  assert.deepEqual([breaker.slhKey, breaker.maxStrikes, breaker.unfreezeReadyAt, breaker.requestNonce], [coldHex, 3, 0, 0]);
  const status = await readBreakerStatus(rpc, account.address);
  assert.deepEqual([status.version, status.initial, status.slhDsaPublicKey, status.unfreezeReadyAt], [6, true, coldHex, 0n]);
});

test('the relayer records strikes on an earlier v6 and unfreezes it by its own rules', async () => {
  const wallet = await setup();
  const { net, owner, account, self, pay } = wallet;
  await self('setSlhDsaKey', [coldHex]);
  const sent = [];
  const relay = createRelayer({
    accounts: ACCOUNT_CODE,
    now: () => net.now * 1000,
    chain: {
      codeHash: async () => HASH,
      read: (_a, name, args = []) => account.peek(name, args),
      simulate: async (_a, name, args) => account.peek(name, args).then(() => null, (e) => e.revert ?? 'reverted'),
      violation: async (_a, args) => {
        const [executed, why] = await account.peek('executeAsAgentChecked', args);
        return executed ? null : ethers.decodeBytes32String(why);
      },
      estimateGas: async () => 300_000n,
      gasPrice: async () => 1_000_000_000n,
      send: async (_a, name, args) => { await account.call(name, args); sent.push(name); return '0x' + 'ab'.repeat(32); },
    },
  });
  assert.equal((await relay(await pay(5n))).violation, undefined);
  const signed = async (action, scheme) => {
    const deadline = net.now + 600;
    if (scheme === 0x72) {
      const digest = ethers.getBytes(await account.peek('unfreezeDigest', [0x72, deadline]));
      return { account: account.address, action, scheme, publicKey: b64(cold.publicKey), signature: b64(slh.sign(digest, cold.secretKey)), deadline };
    }
    const digest = action === 'unfreeze' ? await account.peek('unfreezeDigest', [0x71, deadline]) : ethers.id('no such function');
    return { account: account.address, action, scheme, publicKey: b64(owner.publicKey), signature: b64(sign(owner, digest)), deadline };
  };
  for (const scheme of [0x71, 0x72]) {
    for (let i = 0; i < 3; i++) assert.equal((await relay(await pay(11n))).violation, 'OVER_LIMIT');
    assert.equal(await account.call('vaultFrozen'), true);
    await assert.rejects(relay(await pay(1n)), (e) => e.reason === 'VaultFrozen');
    await assert.rejects(relay(await signed('requestUnfreeze')), (e) => e.code === 'not_a_pq_account');
    // Unlike the hardened v6, the owner key lifts a freeze at once even with a cold key set.
    await relay(await signed('unfreeze', scheme));
    assert.equal(await account.call('vaultFrozen'), false);
  }
  assert.deepEqual(sent, ['executeAsAgentChecked', ...Array(3).fill('executeAsAgentChecked'), 'unfreezeVault', ...Array(3).fill('executeAsAgentChecked'), 'unfreezeVault']);
});

test('the registry accepts an earlier v6 wallet and its agent', async () => {
  const { net, owner, agent, account } = await setup();
  const rpc = { codeHash: async () => HASH, read: (_a, name, args = []) => account.peek(name, args) };
  for (const [agentKeyHash, kind] of [[NO_AGENT, 'wallet'], [agent.hash, 'treasury']]) {
    const r = { account: account.address.toLowerCase(), agentKeyHash, kind, name: 'Old wallet', issuedAt: net.now };
    assert.equal(await checkRegistration(rpc, ACCOUNT_CODE, r, owner.publicKey, signRegistration(owner.secretKey, r), net.now), null);
  }
});

test('the runtime file matches the panel’s assumption: no cold-key lock functions', async () => {
  const { account, self } = await setup();
  await self('setSlhDsaKey', [coldHex]);
  await self('setSlhDsaKey', [ethers.ZeroHash]); // the owner could still remove it
  assert.equal(await account.call('slhDsaPublicKey'), ethers.ZeroHash);
  await reverts(account.call('setSlhDsaKey', [coldHex]), 'OnlySelf');
  const selector = (name) => account.iface.getFunction(name).selector.slice(2);
  for (const name of ['rotateSlhDsaKey', 'setMaxStrikesWithSlh', 'requestUnfreeze', 'cancelUnfreeze', 'executeUnfreeze']) {
    assert.ok(!RUNTIME_V6_INITIAL.includes(selector(name)), name);
    assert.ok(RUNTIME.includes(selector(name)), name);
  }
  for (const name of ['executeAsAgentChecked', 'unfreezeVault', 'recoverOwnerKeyWithSlh']) assert.ok(RUNTIME_V6_INITIAL.includes(selector(name)), name);
});
