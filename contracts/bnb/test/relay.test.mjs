// The API's gasless relayer against the real contract on the local EVM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import solc from 'solc';
import { compile } from '../compile.mjs';
import { createRelayer } from '../../../artifacts/api-server/src/lib/relay.ts';
import { actionDigest, signSafeAction, signTokenTransfer, tokenDigest } from '../../../artifacts/post-quantum-agents/src/lib/onchain/safe.ts';
import { addr, chain, keys } from './evm.mjs';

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
    estimateGas: async () => options.gas ?? 300_000n,
    gasPrice: async () => 1_000_000_000n,
    send: async (_a, name, args) => { await account.call(name, args); sent.push(name); return '0x' + 'ab'.repeat(32); },
  };
  const now = () => net.now * 1000;
  const relay = createRelayer({ chain: rpc, codeHashes: [HASH], now, ...options.limits });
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
