import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const compiled = compile('PQAgentAccount');
const E = ethers.parseEther;
const HOUR = 3600;
const DAY = 24 * HOUR;
const friend = addr(0xb0b);
const other = addr(0xca7);

async function setup({ recipient = ethers.ZeroAddress, limit = E('1'), period = E('2'), guardian } = {}) {
  const net = await chain();
  const owner = keys();
  const account = await net.deploy(compiled, [owner.hash, limit, recipient, period, DAY, guardian?.hash ?? ethers.ZeroHash, 2 * DAY], E('10'));
  const signed = async (target, value, { key = owner, data = '0x', ttl = 600, nonce } = {}) => {
    const deadline = net.now + ttl;
    const digest = await account.call('actionDigest', [target, value, data, nonce ?? await account.call('nonce'), deadline]);
    return [key.publicKey, sign(key, digest), target, value, data, deadline];
  };
  const pay = async (target, value, options) => account.call('execute', await signed(target, value, options));
  const self = (name, args, options) => pay(account.address, 0n, { ...options, data: account.iface.encodeFunctionData(name, args) });
  return { net, owner, account, signed, pay, self };
}

test('a signed transfer moves funds once', async () => {
  const { net, account, signed } = await setup();
  const args = await signed(friend, E('1'));
  await account.call('execute', args);
  assert.equal(await net.balance(friend), E('1'));
  await reverts(account.call('execute', args), 'BadSignature'); // replay: the nonce moved
});

test('expired, foreign-key and altered actions are refused', async () => {
  const { net, account, signed, pay } = await setup();
  const late = await signed(friend, 1n, { ttl: 10 });
  net.warp(11);
  await reverts(account.call('execute', late), 'Expired');
  await reverts(pay(friend, 1n, { key: keys() }), 'WrongKey');
  const altered = await signed(friend, 1n);
  altered[3] = 2n;
  await reverts(account.call('execute', altered), 'BadSignature');
});

test('per-action limit and fixed recipient', async () => {
  const { pay } = await setup({ recipient: friend });
  await reverts(pay(friend, E('1') + 1n), 'OverLimit');
  await reverts(pay(other, 1n), 'NotAllowed');
  await pay(friend, E('1'));
});

test('an open account never sends calldata to an unlisted address', async () => {
  const { pay } = await setup();
  await reverts(pay(other, 0n, { data: '0x12345678' }), 'CalldataNotAllowed');
});

test('the 24 hour cap is a true sliding window', async () => {
  const { net, account, pay } = await setup();
  await pay(friend, E('1'));
  net.warp(12 * HOUR);
  await pay(friend, E('1'));
  await reverts(pay(friend, 1n), 'OverPeriodLimit');
  assert.equal(await account.call('periodSpent'), E('2'));
  net.warp(12 * HOUR - 1);
  await reverts(pay(friend, 1n), 'OverPeriodLimit');
  net.warp(1); // the first payment is now 24 h old
  assert.equal(await account.call('periodSpent'), E('1'));
  await pay(friend, E('1'));
  await reverts(pay(friend, 1n), 'OverPeriodLimit');
});

test('payments per window are bounded', async () => {
  const { pay } = await setup();
  for (let i = 0; i < 64; i++) await pay(friend, 1n);
  await reverts(pay(friend, 1n), 'TooManyPayments');
});

test('tightening limits is immediate, loosening waits', async () => {
  const { net, account, self } = await setup();
  await self('setLimits', [E('0.5'), E('1')]);
  assert.equal(await account.call('limit'), E('0.5'));
  await self('setLimits', [E('5'), 0n]);
  assert.equal(await account.call('limit'), E('0.5'));
  await reverts(account.call('applyLimits'), 'TooEarly');
  net.warp(2 * DAY);
  await account.call('applyLimits');
  assert.equal(await account.call('limit'), E('5'));
  await reverts(account.call('setLimits', [1n, 1n]), 'OnlySelf');
});

test('guardian rotation is timelocked and the owner can cancel it', async () => {
  const guardian = keys();
  const next = keys();
  const { net, owner, account, pay } = await setup({ guardian });
  const request = async (key = guardian) => {
    const deadline = net.now + 600;
    return [key.publicKey, sign(key, await account.call('rotationDigest', [next.hash, deadline])), next.hash, deadline];
  };
  await reverts(account.call('requestRotate', await request(keys())), 'WrongKey');
  await reverts(account.call('executeRotate'), 'NothingPending');

  const first = await request();
  await account.call('requestRotate', first);
  await reverts(account.call('requestRotate', first), 'BadSignature'); // replay
  await reverts(account.call('executeRotate'), 'TooEarly');
  const deadline = net.now + 600;
  const cancel = await account.call('cancelDigest', [deadline]);
  await reverts(account.call('cancelRotate', [guardian.publicKey, sign(guardian, cancel), deadline]), 'WrongKey');
  await account.call('cancelRotate', [owner.publicKey, sign(owner, cancel), deadline]);
  net.warp(3 * DAY);
  await reverts(account.call('executeRotate'), 'NothingPending');

  await account.call('requestRotate', await request());
  net.warp(2 * DAY);
  await account.call('executeRotate');
  assert.equal(await account.call('publicKeyHash'), next.hash);
  await reverts(pay(friend, 1n), 'WrongKey');
  await pay(friend, 1n, { key: next });
});

test('the guardian cannot spend, and can be removed', async () => {
  const guardian = keys();
  const { account, pay, self } = await setup({ guardian });
  await reverts(pay(friend, 1n, { key: guardian }), 'WrongKey');
  await self('removeGuardian', []);
  assert.equal(await account.call('guardianKeyHash'), ethers.ZeroHash);
  await reverts(account.call('requestRotate', [guardian.publicKey, new Uint8Array(3309), keys().hash, 2_000_000_000]), 'NoGuardian');
});

test('bad policies cannot be deployed', async () => {
  const net = await chain();
  const k = keys();
  for (const args of [
    [k.hash, 1n, friend, 1n, 60, ethers.ZeroHash, 0], // period too short
    [k.hash, 1n, friend, 0n, 0, keys().hash, 0], // guardian without delay
    [k.hash, 1n, friend, 0n, 0, k.hash, DAY], // guardian is the owner
  ]) await assert.rejects(net.deploy(compiled, args));
});
