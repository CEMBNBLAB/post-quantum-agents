// Session agents: what a delegated ML-DSA-65 key can and cannot do, and the kill switch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const compiled = compile('PQAgentAccount');
const DAY = 86400;
const shop = addr(0xb0b);
const other = addr(0xbad);

async function setup({ limit = 100n, periodLimit = 200n, recipient = ethers.ZeroAddress } = {}) {
  const net = await chain();
  const owner = keys();
  const agent = keys();
  const account = await net.deploy(compiled, [owner.hash, limit, recipient, periodLimit, DAY, ethers.ZeroHash, 3600], 1000n);
  const execute = async (target, data, value = 0n, key = owner) => {
    const deadline = net.now + 600;
    const digest = await account.call('actionDigest', [target, value, data, await account.call('nonce'), deadline]);
    return account.call('execute', [key.publicKey, sign(key, digest), target, value, data, deadline]);
  };
  const self = (name, args) => execute(account.address, account.iface.encodeFunctionData(name, args));
  const add = (per = 10n, daily = 25n, target = shop, expires = net.now + 7 * DAY, key = agent) =>
    self('addSessionAgent', [key.hash, target, per, daily, expires]);
  const signed = async (target, value, key = agent) => {
    const deadline = net.now + 600;
    const session = await account.call('agentSession', [key.hash]);
    const digest = await account.call('agentDigest', [key.hash, target, value, session[5], deadline]);
    return [key.publicKey, sign(key, digest), target, value, deadline];
  };
  const pay = async (target, value, key) => account.call('executeAsAgent', await signed(target, value, key));
  return { net, owner, agent, account, execute, self, add, signed, pay };
}

test('an agent pays its target once per signature, without touching the owner nonce', async () => {
  const { net, account, add, signed } = await setup();
  await add();
  const ownerNonce = await account.call('nonce');
  const args = await signed(shop, 10n);
  await account.call('executeAsAgent', args);
  assert.equal(await net.balance(shop), 10n);
  assert.equal(await account.call('nonce'), ownerNonce);
  assert.equal(await account.call('periodSpent'), 10n);
  await reverts(account.call('executeAsAgent', args), 'BadSignature');
});

test('over the per-payment or daily limit is refused', async () => {
  const { net, add, pay } = await setup();
  await add();
  await reverts(pay(shop, 11n), 'OverLimit');
  await reverts(pay(shop, 0n), 'OverLimit');
  await pay(shop, 10n);
  await pay(shop, 10n);
  await reverts(pay(shop, 6n), 'OverPeriodLimit');
  net.warp(DAY + 1);
  await pay(shop, 10n);
});

test('the wallet limits bind an agent even if its own are higher', async () => {
  const { add, pay } = await setup({ limit: 5n, periodLimit: 8n });
  await add(50n, 500n);
  await reverts(pay(shop, 6n), 'OverLimit');
  await pay(shop, 5n);
  await reverts(pay(shop, 5n), 'OverPeriodLimit');
});

test('a wrong target is refused, also on a wallet with a fixed recipient', async () => {
  const { add, pay } = await setup();
  await add();
  await reverts(pay(other, 1n), 'NotAllowed');
  const fixed = await setup({ recipient: shop });
  await fixed.add(10n, 25n, other);
  await reverts(fixed.pay(other, 1n), 'NotAllowed');
});

test('an expired session is refused', async () => {
  const { net, add, pay } = await setup();
  await add(10n, 25n, shop, net.now + 100);
  net.warp(100);
  await reverts(pay(shop, 1n), 'AgentExpired');
});

test('the kill switch stops the agent at once, including payments already signed', async () => {
  const { net, agent, account, self, add, signed, pay } = await setup();
  await add();
  await pay(shop, 1n);
  const waiting = await signed(shop, 1n);
  await self('revokeSessionAgent', [agent.hash]);
  await reverts(account.call('executeAsAgent', waiting), 'UnknownAgent');
  await reverts(pay(shop, 1n), 'UnknownAgent');
  assert.equal(await net.balance(shop), 1n);
  await reverts(self('revokeSessionAgent', [agent.hash]), 'UnknownAgent');
  // Registering again does not revive an old signature, and keeps what was spent today.
  await add(10n, 25n, other);
  await reverts(account.call('executeAsAgent', await signed(shop, 1n)), 'NotAllowed');
  await add();
  assert.equal((await account.call('agentSession', [agent.hash]))[4], 1n);
});

test('only the owner manages agents, and an agent key cannot act as the owner or move by itself', async () => {
  const { net, agent, account, execute, self, add } = await setup();
  await reverts(account.call('addSessionAgent', [agent.hash, shop, 1n, 1n, net.now + 100]), 'OnlySelf');
  await reverts(account.call('revokeSessionAgent', [agent.hash]), 'OnlySelf');
  await add();
  await reverts(execute(shop, '0x', 1n, agent), 'WrongKey');
  await reverts(self('addSessionAgent', [keys().hash, shop, 5n, 4n, net.now + 100]), 'BadPolicy');
  await reverts(self('addSessionAgent', [keys().hash, shop, 5n, 5n, net.now + 400 * DAY]), 'BadPolicy');
  await reverts(self('addSessionAgent', [keys().hash, account.address, 5n, 5n, net.now + 100]), 'BadPolicy');
  await reverts(self('addSessionAgentList', [keys().hash, [], 5n, 5n, net.now + 100]), 'BadPolicy');
});

test('a list of targets, and changing the owner key ends every agent', async () => {
  const { net, agent, account, self, pay } = await setup();
  await self('addSessionAgentList', [agent.hash, [shop, other], 5n, 20n, net.now + DAY]);
  await pay(shop, 5n);
  await pay(other, 5n);
  assert.equal(await account.call('agentTargetAllowed', [agent.hash, other]), true);
  await self('rotateKey', [keys().hash]);
  await reverts(pay(shop, 1n), 'UnknownAgent');
});

test('agents cannot fill all of the wallet’s payment slots', async () => {
  const { add, pay, execute } = await setup({ limit: 10n, periodLimit: 900n });
  await add(1n, 100n);
  for (let i = 0; i < 32; i++) await pay(shop, 1n);
  await reverts(pay(shop, 1n), 'TooManyPayments');
  await execute(shop, '0x', 1n);
});
