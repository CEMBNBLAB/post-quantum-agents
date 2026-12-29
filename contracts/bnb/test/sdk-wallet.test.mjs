// @qpagents/sdk against the real PQAgentAccount v7 on the local EVM. Imports the sources, not dist/,
// which another test run may be rebuilding.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import * as sdk from '../../../lib/sdk/src/index.ts';
import { compile } from '../compile.mjs';
import { addr, chain, reverts } from './evm.mjs';

const compiled = compile('PQAgentAccount');
const shop = addr(0xb0b);
const stranger = addr(0xbad);
const DAY = 86400;

async function setup() {
  const net = await chain();
  const owner = sdk.generateMlDsa65KeyPair();
  const agent = sdk.generateMlDsa65KeyPair();
  const made = sdk.prepareWalletCreation({ ownerPublicKey: owner.publicKey, limit: 100n, periodLimit: 200n });
  // The SDK's creation data, run as the deployment itself.
  const account = await net.deploy({ abi: compiled.abi, bytecode: compiled.bytecode }, [made.publicKeyHash, 100n, ethers.ZeroAddress, 200n, DAY, ethers.ZeroHash, DAY], 1000n);
  const address = account.address;
  const run = async (action) => {
    const parsed = account.iface.parseTransaction({ data: action.data });
    return account.call(parsed.fragment.format('sighash'), [...parsed.args]);
  };
  const ctx = async (keys) => ({ account: address, keys, now: net.now, nonce: await account.call('nonce') });
  const hash = sdk.publicKeyHash(agent.publicKey);
  const pay = async (target, value) => sdk.signAgentPayment({ account: address, keys: agent, now: net.now, target, value, agentNonce: (await account.call('agentSession', [hash]))[5] });
  return { net, owner, agent, account, address, run, ctx, hash, pay, made };
}

test('the SDK bytecode and creation data match the compiled contract', async () => {
  const { made } = await setup();
  assert.equal(sdk.PQ_AGENT_ACCOUNT_V7_BYTECODE, compiled.bytecode);
  assert.equal(sdk.PQ_AGENT_ACCOUNT_V7_RUNTIME_HASH, ethers.keccak256(compiled.runtime));
  const encoded = new ethers.Interface(compiled.abi).encodeDeploy([made.publicKeyHash, 100n, ethers.ZeroAddress, 0n, DAY, ethers.ZeroHash, DAY]);
  assert.ok(sdk.encodeDeployWalletData({ publicKeyHash: made.publicKeyHash, limit: 100n }).endsWith(encoded.slice(2)));
});

test('grant, pay, two strikes, freeze, unfreeze and revoke, all from SDK signatures', async () => {
  const s = await setup();
  const { net, account, run, ctx, hash } = s;
  await run(sdk.signSetMaxStrikes({ ...(await ctx(s.owner)), maxStrikes: 2 }));
  await run(sdk.signGrantAgentSession({ ...(await ctx(s.owner)), agentKeyHash: hash, allowedTargets: [shop], perTxLimit: 10n, dailyLimit: 25n, expiresAt: net.now + 7 * DAY }));
  await run(await s.pay(shop, 5n));
  assert.equal(await net.balance(shop), 5n);
  await run(await s.pay(shop, 20n));
  assert.equal(await account.call('strikeCount'), 1n);
  assert.equal(await account.call('vaultFrozen'), false);
  await run(await s.pay(stranger, 5n));
  assert.equal(await account.call('vaultFrozen'), true);
  assert.equal(await net.balance(stranger), 0n);
  await reverts(run(await s.pay(shop, 5n)), 'VaultFrozen');
  await run(sdk.signUnfreezeVault({ account: s.address, keys: s.owner, now: net.now, recoveryNonce: await account.call('recoveryNonce') }));
  assert.equal(await account.call('vaultFrozen'), false);
  await run(sdk.signOwnerPayment({ ...(await ctx(s.owner)), target: stranger, value: 1n }));
  assert.equal(await net.balance(stranger), 1n);
  await run(sdk.signRevokeAgentSession({ ...(await ctx(s.owner)), agentKeyHash: hash }));
  await reverts(run(await s.pay(shop, 1n)), 'UnknownAgent');
});

test('several targets, and a cold key that then has to lift the freeze', async () => {
  const s = await setup();
  const { net, account, run, ctx, hash } = s;
  const cold = sdk.generateSlhDsa128sKeyPair();
  await run(sdk.signOwnerPayment({ ...(await ctx(s.owner)), target: s.address, value: 0n, data: sdk.encodeSetSlhDsaKey(sdk.bytesToHex(cold.publicKey)) }));
  await run(sdk.signSetMaxStrikes({ ...(await ctx(s.owner)), maxStrikes: 1 }));
  await run(sdk.signGrantAgentSession({ ...(await ctx(s.owner)), agentKeyHash: hash, allowedTargets: [shop, stranger], perTxLimit: 10n, dailyLimit: 25n, expiresAt: net.now + DAY }));
  await run(await s.pay(stranger, 2n));
  await run(await s.pay(shop, 11n));
  assert.equal(await account.call('vaultFrozen'), true);
  await run(sdk.signRequestUnfreeze({ account: s.address, keys: s.owner, now: net.now, recoveryNonce: await account.call('recoveryNonce'), requestNonce: await account.call('unfreezeRequestNonce') }));
  assert.notEqual(await account.call('pendingUnfreeze'), 0n);
  await run(sdk.signUnfreezeVault({ account: s.address, keys: cold, scheme: 0x72, now: net.now, recoveryNonce: await account.call('recoveryNonce') }));
  assert.equal(await account.call('vaultFrozen'), false);
});
