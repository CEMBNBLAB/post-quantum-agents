// Authorisation logic only: Zama's contracts are replaced by mocks. `npm run verify:private` runs it for real.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import solc from 'solc';
import { compile } from '../compile.mjs';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const compiled = compile('PQAgentPrivateCircle');
const mocks = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'Mocks.sol': { content: readFileSync(new URL('./Mocks.sol', import.meta.url), 'utf8') } },
  settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } },
}))).contracts['Mocks.sol'];
const ACL = '0x9Adac873Ae2f737AF011f0778305Cff0B220ac36';
const EXECUTOR = '0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08';
const friend = addr(0xb0b);
// A handle as the relayer would make it: the type byte is euint64.
const handle = (n) => ethers.zeroPadValue(ethers.toBeHex((BigInt(n) << 80n) | (5n << 8n)), 32);

async function setup() {
  const net = await chain();
  for (const a of [ACL, EXECUTOR]) await net.setCode(a, '0x' + mocks.MockCoprocessor.evm.deployedBytecode.object);
  const token = await net.deploy({ abi: mocks.MockToken.abi, bytecode: '0x' + mocks.MockToken.evm.bytecode.object });
  const members = [keys(), keys()];
  const vault = await net.deploy(compiled, [members.map((m) => m.hash), [addr(0x11), addr(0x22)], 2, token.address]);
  const prepare = async (n, { key = members[0], member = 0, to = friend } = {}) => {
    const signature = sign(key, await vault.call('prepareDigest', [to, handle(n)]));
    return [to, handle(n), '0x01', member, key.publicKey, signature];
  };
  const approve = (digest, signers) => signers.map((i) => [i, members[i].publicKey, sign(members[i], digest)]);
  return { net, members, vault, prepare, approve };
}

test('only a member can create payment slots, and each signature once', async () => {
  const { vault, prepare, members } = await setup();
  await reverts(vault.call('prepare', await prepare(1, { key: keys() })), 'BadMember');
  await reverts(vault.call('prepare', await prepare(1, { member: 7 })), 'BadMember');
  const stolen = await prepare(1);
  stolen[0] = addr(0xbad); // another recipient under the same signature
  await reverts(vault.call('prepare', stolen), 'BadSignature');
  const empty = [friend, handle(1), '0x01', 0, members[0].publicKey, new Uint8Array(3309)];
  await reverts(vault.call('prepare', empty), 'BadSignature');
  const good = await prepare(1);
  await vault.call('prepare', good);
  await reverts(vault.call('prepare', good), 'AlreadyPrepared');
  assert.equal(await vault.call('paymentCount'), 1n);
});

test('payments need two distinct members, in time, and run once', async () => {
  const { net, vault, prepare, approve } = await setup();
  await vault.call('prepare', await prepare(1));
  const deadline = net.now + 600;
  const digest = await vault.call('paymentDigest', [0, deadline]);
  await reverts(vault.call('execute', [0, approve(digest, [0]), deadline]), 'NotEnoughApprovals');
  await reverts(vault.call('execute', [0, approve(digest, [0, 0]), deadline]), 'BadMember');
  const short = net.now - 1;
  await reverts(vault.call('execute', [0, approve(await vault.call('paymentDigest', [0, short]), [0, 1]), short]), 'Expired');
  await vault.call('execute', [0, approve(digest, [0, 1]), deadline]);
  await reverts(vault.call('execute', [0, approve(digest, [0, 1]), deadline]), 'AlreadySent');
});

test('a replaced key can no longer prepare', async () => {
  const { net, vault, prepare, approve, members } = await setup();
  const next = keys();
  const deadline = net.now + 600;
  const digest = await vault.call('rotationDigest', [0, next.hash, addr(0x33), deadline]);
  await vault.call('rotate', [approve(digest, [0, 1]), 0, next.hash, addr(0x33), deadline]);
  await reverts(vault.call('prepare', await prepare(1, { key: members[0] })), 'BadMember');
  await vault.call('prepare', await prepare(2, { key: next }));
});
