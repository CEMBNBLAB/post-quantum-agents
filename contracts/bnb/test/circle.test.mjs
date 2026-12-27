import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const compiled = compile('PQAgentCircle');
const E = ethers.parseEther;
const friend = addr(0xb0b);

async function setup() {
  const net = await chain();
  const members = [keys(), keys(), keys()];
  const vault = await net.deploy(compiled, [members.map((m) => m.hash), 2], E('1'));
  const approve = (digest, signers) => signers.map((i) => [i, members[i].publicKey, sign(members[i], digest)]);
  const payment = async (signers, ttl = 600, value = E('0.1')) => {
    const deadline = net.now + ttl;
    const digest = await vault.call('paymentDigest', [friend, value, await vault.call('nonce'), deadline]);
    return [approve(digest, signers), friend, value, deadline];
  };
  return { net, members, vault, approve, payment };
}

test('two of three pay once', async () => {
  const { net, vault, payment } = await setup();
  const args = await payment([0, 2]);
  await vault.call('execute', args);
  assert.equal(await net.balance(friend), E('0.1'));
  await reverts(vault.call('execute', args), 'BadSignature'); // replay
});

test('too few, doubled, foreign and expired approvals are refused', async () => {
  const { net, members, vault, payment } = await setup();
  await reverts(vault.call('execute', await payment([0])), 'NotEnoughApprovals');
  await reverts(vault.call('execute', await payment([1, 1])), 'BadMember'); // double sign
  const forged = await payment([0, 1]);
  forged[0][1] = [1, members[1].publicKey, forged[0][0][2]];
  await reverts(vault.call('execute', forged), 'BadSignature');
  const late = await payment([0, 1], 10);
  net.warp(11);
  await reverts(vault.call('execute', late), 'Expired');
});

test('rotation needs the threshold and kills pending payments', async () => {
  const { net, members, vault, approve, payment } = await setup();
  const next = keys();
  const pending = await payment([0, 1]);
  const deadline = net.now + 600;
  const digest = await vault.call('rotationDigest', [2, next.hash, 0, deadline]);
  await reverts(vault.call('rotate', [approve(digest, [0]), 2, next.hash, deadline]), 'NotEnoughApprovals');
  await reverts(vault.call('rotate', [approve(digest, [0, 0]), 2, next.hash, deadline]), 'BadMember');
  await reverts(vault.call('rotate', [approve(digest, [0, 1]), 2, members[0].hash, deadline]), 'BadMembers');
  await vault.call('rotate', [approve(digest, [0, 1]), 2, next.hash, deadline]);
  assert.equal((await vault.call('members'))[2], next.hash);
  await reverts(vault.call('execute', pending), 'BadSignature');
});
