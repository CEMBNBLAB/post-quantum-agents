// BEP-20 transfers, per-token limits and the ways someone might try to get round them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import solc from 'solc';
import { compile } from '../compile.mjs';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const compiled = compile('PQAgentAccount');
const mocks = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'Mocks.sol': { content: readFileSync(new URL('./Mocks.sol', import.meta.url), 'utf8') } },
  settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
}))).contracts['Mocks.sol'];
const mock = (name) => ({ abi: mocks[name].abi, bytecode: '0x' + mocks[name].evm.bytecode.object });

const HOUR = 3600;
const DAY = 24 * HOUR;
const friend = addr(0xb0b);

async function setup({ recipient = ethers.ZeroAddress, guardian, funded = 0n } = {}) {
  const net = await chain();
  const owner = keys();
  const account = await net.deploy(compiled, [owner.hash, 10n, recipient, 20n, DAY, guardian?.hash ?? ethers.ZeroHash, 2 * DAY], 100n);
  const token = await net.deploy(mock('MockBep20'));
  if (funded) await token.call('mint', [account.address, funded]);
  const execute = async (target, data, { value = 0n, key = owner } = {}) => {
    const deadline = net.now + 600;
    const digest = await account.call('actionDigest', [target, value, data, await account.call('nonce'), deadline]);
    return account.call('execute', [key.publicKey, sign(key, digest), target, value, data, deadline]);
  };
  const limits = (limit, period, t = token) => execute(account.address, account.iface.encodeFunctionData('setTokenLimits', [t.address, limit, period]));
  const signed = async (to, amount, { key = owner, t = token, ttl = 600 } = {}) => {
    const deadline = net.now + ttl;
    const digest = await account.call('tokenDigest', [t.address, to, amount, await account.call('nonce'), deadline]);
    return [key.publicKey, sign(key, digest), t.address, to, amount, deadline];
  };
  const send = async (to, amount, options) => account.call('executeTokenTransfer', await signed(to, amount, options));
  const held = (who, t = token) => t.call('balanceOf', [who]);
  return { net, owner, account, token, execute, limits, signed, send, held };
}

test('a token with no limit cannot be sent', async () => {
  const { send } = await setup({ funded: 100n });
  await reverts(send(friend, 1n), 'OverLimit');
  await reverts(send(friend, 0n), 'NotAllowed');
});

test('a signed token transfer runs once, within its own limits', async () => {
  const { net, account, token, limits, signed, send, held } = await setup();
  await limits(50n, 80n); // nothing held yet: applies at once
  await token.call('mint', [account.address, 1000n]);
  const args = await signed(friend, 50n);
  await account.call('executeTokenTransfer', args);
  assert.equal(await held(friend), 50n);
  await reverts(account.call('executeTokenTransfer', args), 'BadSignature'); // replay
  await reverts(send(friend, 51n), 'OverLimit');
  await reverts(send(friend, 31n), 'OverPeriodLimit');
  await send(friend, 30n);
  assert.equal(await account.call('tokenPeriodSpent', [token.address]), 80n);
  await reverts(send(friend, 1n), 'OverPeriodLimit');
  assert.equal(await account.call('periodSpent'), 0n); // the BNB window is separate
  net.warp(DAY);
  assert.equal(await account.call('tokenPeriodSpent', [token.address]), 0n);
  await send(friend, 50n);
  assert.equal(await held(account.address), 870n);
});

test('expired, foreign-key and altered token transfers are refused', async () => {
  const { net, account, limits, signed, send } = await setup();
  await limits(50n, 0n);
  const late = await signed(friend, 1n, { ttl: 10 });
  net.warp(11);
  await reverts(account.call('executeTokenTransfer', late), 'Expired');
  await reverts(send(friend, 1n, { key: keys() }), 'WrongKey');
  for (const [index, value] of [[3, addr(0xbad)], [4, 2n]]) {
    const altered = await signed(friend, 1n);
    altered[index] = value;
    await reverts(account.call('executeTokenTransfer', altered), 'BadSignature');
  }
});

test('transfer and approve cannot be smuggled through execute, even to an allowed token', async () => {
  const { account, token, execute, held } = await setup({ funded: 100n });
  const transfer = token.iface.encodeFunctionData('transfer', [friend, 100n]);
  const approve = token.iface.encodeFunctionData('approve', [friend, ethers.MaxUint256]);
  await execute(account.address, account.iface.encodeFunctionData('setRecipient', [token.address, true]));
  for (const data of [transfer, approve, '0x00']) await reverts(execute(token.address, data), 'CalldataNotAllowed');
  assert.equal(await held(account.address), 100n);
  assert.equal(await token.call('allowance', [account.address, friend]), 0n);
  await reverts(account.call('setTokenLimits', [token.address, 1n, 1n]), 'OnlySelf');
});

test('the first limit of a token already held waits, as does every raise', async () => {
  const { net, account, token, limits, send } = await setup({ funded: 100n });
  await limits(100n, 100n);
  assert.equal(await account.call('tokenLimit', [token.address]), 0n);
  await reverts(send(friend, 1n), 'OverLimit');
  await reverts(account.call('applyTokenLimits', [token.address]), 'TooEarly');
  net.warp(2 * DAY);
  await account.call('applyTokenLimits', [token.address]);
  await send(friend, 1n);

  await limits(5n, 10n); // tighter: at once
  assert.equal(await account.call('tokenLimit', [token.address]), 5n);
  for (const [limit, period] of [[6n, 10n], [5n, 11n], [5n, 0n]]) {
    await limits(limit, period);
    assert.equal(await account.call('tokenLimit', [token.address]), 5n);
    assert.equal(await account.call('tokenPeriodLimit', [token.address]), 10n);
  }
  await limits(0n, 99n); // block at once, dropping what was queued
  await reverts(account.call('applyTokenLimits', [token.address]), 'NothingPending');
  await reverts(send(friend, 1n), 'OverLimit');
  await limits(100n, 100n); // cannot be reopened at once while the wallet holds the token
  assert.equal(await account.call('tokenLimit', [token.address]), 0n);
});

test('a guardian rotation drops token limits queued by the old key', async () => {
  const guardian = keys();
  const next = keys();
  const { net, account, token, limits } = await setup({ guardian, funded: 100n });
  await limits(100n, 100n);
  const deadline = net.now + 600;
  await account.call('requestRotate', [guardian.publicKey, sign(guardian, await account.call('rotationDigest', [next.hash, deadline])), next.hash, deadline]);
  net.warp(2 * DAY);
  await account.call('executeRotate');
  await reverts(account.call('applyTokenLimits', [token.address]), 'NothingPending');
  assert.equal((await account.call('pendingTokenLimits', [token.address]))[2], 0n);
});

test('a fixed-recipient account sends tokens only there', async () => {
  const { limits, send } = await setup({ recipient: friend });
  await limits(5n, 0n);
  await reverts(send(addr(0xca7), 1n), 'NotAllowed');
});

test('tokens that return nothing work; tokens that report failure revert', async () => {
  const { net, account, limits, send, held } = await setup();
  const silent = await net.deploy(mock('MockSilentToken'));
  await limits(5n, 0n, silent);
  await silent.call('mint', [account.address, 5n]);
  await send(friend, 5n, { t: silent });
  assert.equal(await held(friend, silent), 5n);
  const broken = await net.deploy(mock('MockFalseToken'));
  await limits(5n, 0n, broken);
  await reverts(send(friend, 1n, { t: broken }), 'CallFailed');
  await reverts(limits(5n, 0n, { address: addr(0x999) }), 'NotAToken');
});
