// Unit tests for PQAgentPrivateCircle v5: PQ auth, encrypted spending limits, and sealed counter-offers.
// Zama's executor & ACL are replaced by stateful mocks that run real uint64/bool FHE operations and ACL tracking.
// `npm run verify:private` runs the real coprocessor on BSC testnet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import solc from 'solc';
import { compile } from '../compile.mjs';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const compiled = compile('PQAgentPrivateCircle');

function compilePrivateMocks() {
  const fheTypePath = new URL('../node_modules/@fhevm/solidity/lib/FheType.sol', import.meta.url);
  const out = JSON.parse(solc.compile(JSON.stringify({
    language: 'Solidity',
    sources: {
      'PrivateMocks.sol': { content: readFileSync(new URL('./PrivateMocks.sol', import.meta.url), 'utf8') },
      '@fhevm/solidity/lib/FheType.sol': { content: readFileSync(fheTypePath, 'utf8') },
    },
    settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } },
  })));
  const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  return out.contracts['PrivateMocks.sol'];
}

const mocks = compilePrivateMocks();
const ACL = '0x9Adac873Ae2f737AF011f0778305Cff0B220ac36';
const EXECUTOR = '0x24f6bBCd97E2FE90E43cb9C32B89A9828d8Ece08';
const friend = addr(0xb0b);
// Encodes a uint64 test value in the handle's upper bits; type byte 5 = euint64.
const handle = (n, salt = 0n) => ethers.zeroPadValue(ethers.toBeHex((BigInt(n) << 80n) | (BigInt(salt) << 16n) | (5n << 8n)), 32);
// Encodes a bool test value in the handle's upper bits; type byte 0 = ebool.
const boolHandle = (flag, salt = 0n) => ethers.zeroPadValue(ethers.toBeHex((BigInt(flag ? 1 : 0) << 80n) | (BigInt(salt) << 16n)), 32);

async function setup(memberCount = 3, threshold = 2, initialBalance = 1000n) {
  const net = await chain();
  await net.setCode(EXECUTOR, '0x' + mocks.MockFheExecutor.evm.deployedBytecode.object);
  await net.setCode(ACL, '0x' + mocks.MockAcl.evm.deployedBytecode.object);
  const exec = net.at(EXECUTOR, mocks.MockFheExecutor.abi);
  const acl = net.at(ACL, mocks.MockAcl.abi);
  const token = await net.deploy(
    { abi: mocks.MockConfidentialToken.abi, bytecode: '0x' + mocks.MockConfidentialToken.evm.bytecode.object },
    [EXECUTOR],
  );
  const members = Array.from({ length: memberCount }, () => keys());
  const viewers = Array.from({ length: memberCount }, (_, i) => addr(0x11 + i));
  const vault = await net.deploy(compiled, [members.map((m) => m.hash), viewers, threshold, token.address]);
  await token.call('mintPlain', [vault.address, initialBalance]);

  let prepSalt = 1n;
  const prepare = async (amount, { key = members[0], member = 0, to = friend, salt = prepSalt++ } = {}) => {
    const h = handle(amount, salt);
    const signature = sign(key, await vault.call('prepareDigest', [to, h]));
    return [to, h, '0x01', member, key.publicKey, signature];
  };
  const prepareLimit = async (amount, { key = members[0], member = 0 } = {}) => {
    const h = handle(amount);
    const signature = sign(key, await vault.call('prepareLimitDigest', [h]));
    return [h, '0x01', member, key.publicKey, signature];
  };
  const offer = async (id, ceiling, member, key = members[member]) => {
    const h = handle(ceiling);
    const signature = sign(key, await vault.call('offerDigest', [id, member, h]));
    return [id, h, '0x01', member, key.publicKey, signature];
  };
  let duressSalt = 100n;
  const approve = (digest, signers) => signers.map((i) => [i, members[i].publicKey, sign(members[i], digest)]);
  const approveExec = async (id, deadline, signers, duressMap = {}) => {
    const out = [];
    for (const i of signers) {
      const dh = boolHandle(!!duressMap[i], duressSalt++);
      const dig = await vault.call('paymentApprovalDigest', [id, deadline, i, dh]);
      out.push([i, members[i].publicKey, sign(members[i], dig), dh, '0x01']);
    }
    return out;
  };
  const approveSettle = async (id, deadline, signers, duressMap = {}) => {
    const out = [];
    for (const i of signers) {
      const dh = boolHandle(!!duressMap[i], duressSalt++);
      const dig = await vault.call('settleApprovalDigest', [id, deadline, i, dh]);
      out.push([i, members[i].publicKey, sign(members[i], dig), dh, '0x01']);
    }
    return out;
  };
  let weightSalt = 500n;
  const prepareWeights = async (weights, quorum, { key = members[0], member = 0 } = {}) => {
    const wh = weights.map((w) => handle(w, weightSalt++));
    const qh = handle(quorum, weightSalt++);
    const signature = sign(key, await vault.call('prepareWeightsDigest', [wh, qh]));
    return [wh, wh.map(() => '0x01'), qh, '0x01', member, key.publicKey, signature];
  };
  const dec = (h) => exec.call('valueOf', [h]);
  const decBool = (h) => exec.call('boolOf', [h]);
  const canDecrypt = (h, who) => acl.call('allowed', [h, who]);

  return { net, exec, acl, token, members, viewers, vault, prepare, prepareLimit, prepareWeights, offer, approve, approveExec, approveSettle, dec, decBool, canDecrypt };
}

test('only a member can create payment slots, and each signature once', async () => {
  const { vault, prepare, members } = await setup(2, 2);
  await reverts(vault.call('prepare', await prepare(1, { key: keys() })), 'BadMember');
  await reverts(vault.call('prepare', await prepare(1, { member: 7 })), 'BadMember');
  const stolen = await prepare(1);
  stolen[0] = addr(0xbad);
  await reverts(vault.call('prepare', stolen), 'BadSignature');
  const empty = [friend, handle(1), '0x01', 0, members[0].publicKey, new Uint8Array(3309)];
  await reverts(vault.call('prepare', empty), 'BadSignature');
  const good = await prepare(1, { salt: 99n });
  await vault.call('prepare', good);
  await reverts(vault.call('prepare', good), 'AlreadyPrepared');
  assert.equal(await vault.call('paymentCount'), 1n);
});

test('payments need two distinct members, in time, and run once', async () => {
  const { net, vault, prepare, approve, approveExec, approveSettle, dec, token } = await setup(2, 2);
  await vault.call('prepare', await prepare(25));
  const deadline = net.now + 600;
  await reverts(vault.call('execute', [0, await approveExec(0, deadline, [0]), deadline]), 'NotEnoughApprovals');
  await reverts(vault.call('execute', [0, await approveExec(0, deadline, [0, 0]), deadline]), 'BadMember');
  const short = net.now - 1;
  await reverts(vault.call('execute', [0, await approveExec(0, short, [0, 1]), short]), 'Expired');
  await vault.call('execute', [0, await approveExec(0, deadline, [0, 1]), deadline]);
  const [, , moved] = await vault.call('payment', [0]);
  assert.equal(await dec(moved), 25n);
  assert.equal(await token.call('plainBalance', [friend]), 25n);
  await reverts(vault.call('execute', [0, await approveExec(0, deadline, [0, 1]), deadline]), 'AlreadySent');
});

test('a replaced key can no longer prepare and new viewer gets active spending limit', async () => {
  const { net, vault, prepare, prepareLimit, approve, members, canDecrypt } = await setup(3, 2);
  // Set an active limit first
  await vault.call('prepareLimit', await prepareLimit(50));
  const d0 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d0]), [0, 1, 2]), d0]);

  const next = keys();
  const newViewer = addr(0x33);
  const deadline = net.now + 600;
  const digest = await vault.call('rotationDigest', [0, next.hash, newViewer, deadline]);
  await vault.call('rotate', [approve(digest, [0, 1]), 0, next.hash, newViewer, deadline]);
  await reverts(vault.call('prepare', await prepare(1, { key: members[0] })), 'BadMember');
  await vault.call('prepare', await prepare(2, { key: next }));
  const [, limitHandle] = await vault.call('limitInfo');
  assert.equal(await canDecrypt(limitHandle, newViewer), true);
});

// --- Feature 1: Encrypted Spending Limit ---

test('setting or clearing the encrypted spending limit requires highThreshold (M+1) PQ approvals', async () => {
  const { net, vault, prepareLimit, approve, approveExec, approveSettle, viewers, dec, canDecrypt } = await setup(3, 2);
  assert.equal(await vault.call('highThreshold'), 3n);

  await reverts(vault.call('prepareLimit', await prepareLimit(50, { key: keys() })), 'BadMember');
  const prop = await prepareLimit(50);
  await vault.call('prepareLimit', prop);
  await reverts(vault.call('prepareLimit', prop), 'AlreadyPrepared');

  const propHandle = await vault.call('limitProposal', [0]);
  assert.equal(await dec(propHandle), 50n);
  // All members can decrypt the proposed limit; outsiders cannot.
  for (const v of viewers) assert.equal(await canDecrypt(propHandle, v), true);
  assert.equal(await canDecrypt(propHandle, addr(0xdead)), false);

  const d1 = net.now + 600;
  const dig1 = await vault.call('activateLimitDigest', [0, d1]);
  // 2 approvals is NOT enough (would let M members bypass M+1)
  await reverts(vault.call('activateLimit', [0, approve(dig1, [0, 1]), d1]), 'NotEnoughApprovals');
  await vault.call('activateLimit', [0, approve(dig1, [0, 1, 2]), d1]);

  const [active, activeHandle, req, propCount] = await vault.call('limitInfo');
  assert.equal(active, true);
  assert.equal(await dec(activeHandle), 50n);
  assert.equal(req, 3n);
  assert.equal(propCount, 1n);

  // Clearing also requires highThreshold (3) approvals
  const d2 = net.now + 600;
  const dig2 = await vault.call('clearLimitDigest', [d2]);
  await reverts(vault.call('clearLimit', [approve(dig2, [0, 1]), d2]), 'NotEnoughApprovals');
  await vault.call('clearLimit', [approve(dig2, [0, 1, 2]), d2]);
  const [activeAfter] = await vault.call('limitInfo');
  assert.equal(activeAfter, false);
});

test('encrypted spending limit: at-or-under pays with M approvals; retry cannot double-spend', async () => {
  const { net, vault, token, prepare, prepareLimit, approve, approveExec, approveSettle, viewers, dec, decBool, canDecrypt } = await setup(3, 2);
  await vault.call('prepareLimit', await prepareLimit(50));
  const d0 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d0]), [0, 1, 2]), d0]);

  // Payment of 50 (at the limit) executes with 2 approvals
  await vault.call('prepare', await prepare(50));
  const d1 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d1, [0, 1]), d1]);

  const [, , moved1] = await vault.call('payment', [0]);
  const [needsMore1, stage1] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved1), 50n);
  assert.equal(await decBool(needsMore1), false);
  assert.equal(stage1, 1n);
  assert.equal(await token.call('plainBalance', [friend]), 50n);
  assert.equal(await canDecrypt(needsMore1, viewers[0]), true);
  assert.equal(await canDecrypt(needsMore1, addr(0xdead)), false);

  // Malicious retry with 3 approvals must NOT double-spend (ciphertext FHE.select transfers 0)
  const d2 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d2, [0, 1, 2]), d2]);
  const [, , moved2] = await vault.call('payment', [0]);
  const [, stage2] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved2), 50n);
  assert.equal(await token.call('plainBalance', [friend]), 50n);
  assert.equal(stage2, 2n);
  await reverts(vault.call('execute', [0, await approveExec(0, d2, [0, 1, 2]), d2]), 'AlreadySent');
});

test('encrypted spending limit: over-limit pays 0 with M, reveals needsMore privately, succeeds on M+1 retry', async () => {
  const { net, vault, token, prepare, prepareLimit, approve, approveExec, approveSettle, viewers, dec, decBool, canDecrypt } = await setup(3, 2);
  await vault.call('prepareLimit', await prepareLimit(50));
  const d0 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d0]), [0, 1, 2]), d0]);

  // Payment of 80 (> 50)
  await vault.call('prepare', await prepare(80));
  const d1 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d1, [0, 1]), d1]);

  const [, , moved1] = await vault.call('payment', [0]);
  const [needsMore1, stage1] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved1), 0n);
  assert.equal(await decBool(needsMore1), true);
  assert.equal(stage1, 1n);
  assert.equal(await token.call('plainBalance', [friend]), 0n);
  for (const v of viewers) assert.equal(await canDecrypt(needsMore1, v), true);
  assert.equal(await canDecrypt(needsMore1, addr(0xdead)), false);

  // Retrying with only 2 approvals reverts
  const d2 = net.now + 600;
  await reverts(vault.call('execute', [0, await approveExec(0, d2, [0, 1]), d2]), 'NotEnoughApprovals');

  // Retrying with 3 approvals succeeds and moves 80
  await vault.call('execute', [0, await approveExec(0, d2, [0, 1, 2]), d2]);
  const [, , moved2] = await vault.call('payment', [0]);
  const [needsMore2, stage2] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved2), 80n);
  assert.equal(await decBool(needsMore2), false);
  assert.equal(stage2, 2n);
  assert.equal(await token.call('plainBalance', [friend]), 80n);
});

test('encrypted spending limit: over-limit succeeds in one shot if highThreshold approvals are already provided', async () => {
  const { net, vault, token, prepare, prepareLimit, approve, approveExec, approveSettle, dec } = await setup(3, 2);
  await vault.call('prepareLimit', await prepareLimit(50));
  const d0 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d0]), [0, 1, 2]), d0]);

  await vault.call('prepare', await prepare(90));
  const d1 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d1, [0, 1, 2]), d1]);
  const [, , moved] = await vault.call('payment', [0]);
  const [, stage] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved), 90n);
  assert.equal(stage, 2n);
  assert.equal(await token.call('plainBalance', [friend]), 90n);
});

// --- Feature 2: Sealed Counter-Offers ---

test('sealed counter-offers: individual ceilings stay private to submitter, one offer per member, one round per payment', async () => {
  const { net, vault, token, prepare, offer, approve, approveExec, approveSettle, viewers, dec, canDecrypt } = await setup(3, 2);
  await vault.call('prepare', await prepare(100));

  // Member 0 offers 100, Member 1 offers 60, Member 2 offers 40 -> 2nd highest is 60
  await vault.call('submitOffer', await offer(0, 100, 0));
  await reverts(vault.call('submitOffer', await offer(0, 90, 0)), 'AlreadyOffered');
  await vault.call('submitOffer', await offer(0, 60, 1));
  await vault.call('submitOffer', await offer(0, 40, 2));

  // Privacy check: only the submitter can decrypt their own ceiling
  const h0 = await vault.call('memberOffer', [0, 0]);
  const h1 = await vault.call('memberOffer', [0, 1]);
  assert.equal(await canDecrypt(h0, viewers[0]), true);
  assert.equal(await canDecrypt(h0, viewers[1]), false);
  assert.equal(await canDecrypt(h0, viewers[2]), false);
  assert.equal(await canDecrypt(h1, viewers[1]), true);
  assert.equal(await canDecrypt(h1, viewers[0]), false);

  const d1 = net.now + 600;
  await vault.call('settleOffers', [0, await approveSettle(0, d1, [0, 1]), d1]);

  const [, , moved] = await vault.call('payment', [0]);
  const [, stage, mask, count] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved), 60n);
  assert.equal(stage, 2n);
  assert.equal(mask, 7n);
  assert.equal(count, 3n);
  assert.equal(await token.call('plainBalance', [friend]), 60n);

  // Strictly one round: cannot re-settle or execute afterward
  await reverts(vault.call('settleOffers', [0, await approveSettle(0, d1, [0, 1]), d1]), 'AlreadySent');
  await reverts(vault.call('execute', [0, await approveExec(0, d1, [0, 1]), d1]), 'AlreadySent');
});

test('sealed counter-offers: capped at requested amount and non-participants count as 0', async () => {
  const { net, vault, token, prepare, offer, approve, approveExec, approveSettle, dec } = await setup(4, 2);
  // Payment 0: request 50, offers [80, 70] (members 2 & 3 do not participate) -> min(70, 50) = 50
  await vault.call('prepare', await prepare(50));
  await vault.call('submitOffer', await offer(0, 80, 0));
  const d0 = net.now + 600;
  // Cannot settle with only 1 offer (< threshold 2)
  await reverts(vault.call('settleOffers', [0, await approveSettle(0, d0, [0, 1]), d0]), 'NotEnoughApprovals');

  await vault.call('submitOffer', await offer(0, 70, 1));
  await vault.call('settleOffers', [0, await approveSettle(0, d0, [0, 1]), d0]);
  const [, , moved0] = await vault.call('payment', [0]);
  assert.equal(await dec(moved0), 50n);
  assert.equal(await token.call('plainBalance', [friend]), 50n);
});

test('sealed counter-offers: 5-member sorting network computes exact M-th highest across 3-of-5 and 4-of-5', async () => {
  const { net, vault, prepare, offer, approve, approveExec, approveSettle, dec } = await setup(5, 3);
  // Offers in scrambled order: [40, 120, 75, 20, 95], request 150 -> sorted [120, 95, 75, 40, 20] -> 3rd highest = 75
  await vault.call('prepare', await prepare(150));
  await vault.call('submitOffer', await offer(0, 40, 0));
  await vault.call('submitOffer', await offer(0, 120, 1));
  await vault.call('submitOffer', await offer(0, 75, 2));
  await vault.call('submitOffer', await offer(0, 20, 3));
  await vault.call('submitOffer', await offer(0, 95, 4));

  const d0 = net.now + 600;
  await vault.call('settleOffers', [0, await approveSettle(0, d0, [0, 1, 2]), d0]);
  const [, , moved] = await vault.call('payment', [0]);
  assert.equal(await dec(moved), 75n);

  // Also test 4 participants out of 5 with M=3: [30, 90, 60, 80] -> sorted [90, 80, 60, 30] -> 3rd highest = 60
  await vault.call('prepare', await prepare(100));
  await vault.call('submitOffer', await offer(1, 30, 0));
  await vault.call('submitOffer', await offer(1, 90, 1));
  await vault.call('submitOffer', await offer(1, 60, 2));
  await vault.call('submitOffer', await offer(1, 80, 4));
  const d1 = net.now + 600;
  await vault.call('settleOffers', [1, await approveSettle(1, d1, [0, 1, 2]), d1]);
  const [, , moved1] = await vault.call('payment', [1]);
  assert.equal(await dec(moved1), 60n);
});

test('sealed counter-offers + encrypted spending limit interaction', async () => {
  const { net, vault, prepare, prepareLimit, offer, approve, approveExec, approveSettle, dec, decBool } = await setup(3, 2);
  // Active limit = 50, M = 2, highThreshold = 3
  await vault.call('prepareLimit', await prepareLimit(50));
  const dl = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, dl]), [0, 1, 2]), dl]);

  // Case A: k = 3 (>= highThreshold), offers [100, 80, 60], req 100
  // agreedM = 80 (> 50) -> falls back to agreedHigh = 60 (accepted by all 3 members; never leaks limit 50)
  await vault.call('prepare', await prepare(100));
  await vault.call('submitOffer', await offer(0, 100, 0));
  await vault.call('submitOffer', await offer(0, 80, 1));
  await vault.call('submitOffer', await offer(0, 60, 2));
  const d0 = net.now + 600;
  await vault.call('settleOffers', [0, await approveSettle(0, d0, [0, 1]), d0]);
  const [, , moved0] = await vault.call('payment', [0]);
  assert.equal(await dec(moved0), 60n);

  // Case B: k = 3, offers [45, 35, 10], req 100 -> agreedM = 35 (<= 50) -> pays 35
  await vault.call('prepare', await prepare(100));
  await vault.call('submitOffer', await offer(1, 45, 0));
  await vault.call('submitOffer', await offer(1, 35, 1));
  await vault.call('submitOffer', await offer(1, 10, 2));
  const d1 = net.now + 600;
  await vault.call('settleOffers', [1, await approveSettle(1, d1, [0, 1]), d1]);
  const [, , moved1] = await vault.call('payment', [1]);
  assert.equal(await dec(moved1), 35n);

  // Case C: k = 2 (< highThreshold), offers [90, 70], req 100 -> agreedM = 70 (> 50) -> pays 0 & flags needsMore, closes payment
  await vault.call('prepare', await prepare(100));
  await vault.call('submitOffer', await offer(2, 90, 0));
  await vault.call('submitOffer', await offer(2, 70, 1));
  const d2 = net.now + 600;
  await vault.call('settleOffers', [2, await approveSettle(2, d2, [0, 1]), d2]);
  const [, , moved2] = await vault.call('payment', [2]);
  const [needsMore2, stage2] = await vault.call('paymentMeta', [2]);
  assert.equal(await dec(moved2), 0n);
  assert.equal(await decBool(needsMore2), true);
  assert.equal(stage2, 2n);
});

test('2-of-2 vault (M == N): rejects spending limit actions with NoHigherThreshold; execute & sealed offers still work', async () => {
  const { net, vault, token, prepare, prepareLimit, offer, approve, approveExec, approveSettle, dec } = await setup(2, 2);
  assert.equal(await vault.call('highThreshold'), 2n);
  await reverts(vault.call('prepareLimit', await prepareLimit(50)), 'NoHigherThreshold');
  const d0 = net.now + 600;
  await reverts(vault.call('activateLimit', [0, approve(ethers.ZeroHash, [0, 1]), d0]), 'NoHigherThreshold');
  await reverts(vault.call('clearLimit', [approve(await vault.call('clearLimitDigest', [d0]), [0, 1]), d0]), 'NoHigherThreshold');

  // Normal execute works
  await vault.call('prepare', await prepare(100));
  const d1 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d1, [0, 1]), d1]);
  const [, , moved] = await vault.call('payment', [0]);
  const [, stage] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved), 100n);
  assert.equal(stage, 2n);
  assert.equal(await token.call('plainBalance', [friend]), 100n);

  // Sealed counter-offers work on 2-of-2 (fast min path: min(80, 45, 90) = 45)
  await vault.call('prepare', await prepare(90));
  await vault.call('submitOffer', await offer(1, 80, 0));
  await vault.call('submitOffer', await offer(1, 45, 1));
  const d2 = net.now + 600;
  await vault.call('settleOffers', [1, await approveSettle(1, d2, [0, 1]), d2]);
  const [, , movedOffer] = await vault.call('payment', [1]);
  assert.equal(await dec(movedOffer), 45n);
});

test('hub-protocol v5 digests match PQAgentPrivateCircle.sol byte-for-byte', async () => {
  const proto = await import('../../../lib/hub-protocol/src/circle.ts');
  const { net, vault, prepare, prepareLimit, offer } = await setup(3, 2);
  const h = handle(50, 7n);
  const d = net.now + 600;
  const hex = (u8) => '0x' + Buffer.from(u8).toString('hex');

  assert.equal(hex(proto.prepareLimitDigest(vault.address, h)), await vault.call('prepareLimitDigest', [h]));

  await vault.call('prepareLimit', await prepareLimit(50));
  const propHandle = await vault.call('limitProposal', [0]);
  assert.equal(
    hex(proto.activateLimitDigest({ vault: vault.address, nonce: 0, proposalId: 0, handle: propHandle, deadline: d })),
    await vault.call('activateLimitDigest', [0, d]),
  );
  assert.equal(
    hex(proto.clearLimitDigest({ vault: vault.address, nonce: 0, deadline: d })),
    await vault.call('clearLimitDigest', [d]),
  );

  await vault.call('prepare', await prepare(100));
  assert.equal(
    hex(proto.offerDigest({ vault: vault.address, ref: 0, member: 1, handle: h })),
    await vault.call('offerDigest', [0, 1, h]),
  );

  await vault.call('submitOffer', await offer(0, 80, 0));
  await vault.call('submitOffer', await offer(0, 60, 2));
  const dh = boolHandle(true, 99n);
  const [, amountHandle] = await vault.call('payment', [0]);
  assert.equal(
    hex(proto.paymentApprovalDigest({ vault: vault.address, nonce: 0, ref: 0, to: friend, handle: amountHandle, deadline: d, member: 1, duressHandle: dh })),
    await vault.call('paymentApprovalDigest', [0, d, 1, dh]),
  );
  assert.equal(
    hex(proto.settleApprovalDigest({ vault: vault.address, nonce: 0, ref: 0, offeredMask: 0b101, deadline: d, member: 1, duressHandle: dh })),
    await vault.call('settleApprovalDigest', [0, d, 1, dh]),
  );

  const wh = [handle(3, 1n), handle(1, 2n), handle(1, 3n)];
  const qh = handle(4, 4n);
  assert.equal(
    hex(proto.prepareWeightsDigest(vault.address, wh, qh)),
    await vault.call('prepareWeightsDigest', [wh, qh]),
  );
  assert.equal(
    hex(proto.clearWeightsDigest({ vault: vault.address, nonce: 0, deadline: d })),
    await vault.call('clearWeightsDigest', [d]),
  );
});

// --- Mua v6: Bytecode size, Silent Duress Approval, Hidden Voting Weights, Private Proof of Funding ---

test('v6 runtime bytecode stays under EIP-170 24,576-byte limit', () => {
  const bytes = (compiled.runtime.length - 2) / 2;
  assert.ok(bytes < 24576, `runtime bytecode ${bytes} exceeds 24576`);
});

test('v6 silent duress approval: coerces vault to send 0 while looking identical on chain; members-only alert; relayer cannot swap duress bit', async () => {
  const { net, vault, token, prepare, approveExec, members, viewers, dec, decBool, canDecrypt } = await setup(3, 2, 500n);
  await vault.call('prepare', await prepare(200));

  const d0 = net.now + 600;
  // Relayer tampering check: member 1 signs with duress=true, relayer tries to swap handle to duress=false -> BadSignature
  const tampered = await approveExec(0, d0, [0, 1], { 1: true });
  tampered[1][3] = boolHandle(false, 9999n);
  await reverts(vault.call('execute', [0, tampered, d0]), 'BadSignature');

  // Legitimate execution where member 1 silently sets duress=true
  await vault.call('execute', [0, await approveExec(0, d0, [0, 1], { 1: true }), d0]);
  const [, , moved] = await vault.call('payment', [0]);
  const [duressH] = await vault.call('paymentPrivacyMeta', [0]);
  assert.equal(await dec(moved), 0n);
  assert.equal(await token.call('plainBalance', [friend]), 0n);
  assert.equal(await token.call('plainBalance', [vault.address]), 500n);
  assert.equal(await decBool(duressH), true);

  // Only vault members can decrypt duressTriggered; recipient and outsiders cannot
  for (const v of viewers) assert.equal(await canDecrypt(duressH, v), true);
  assert.equal(await canDecrypt(duressH, friend), false);
  assert.equal(await canDecrypt(duressH, addr(0xdead)), false);

  // Normal execution (all duress=false) sends full amount and sets duressTriggered=false
  await vault.call('prepare', await prepare(120));
  const d1 = net.now + 600;
  await vault.call('execute', [1, await approveExec(1, d1, [0, 1]), d1]);
  const [, , moved1] = await vault.call('payment', [1]);
  const [duressH1] = await vault.call('paymentPrivacyMeta', [1]);
  assert.equal(await dec(moved1), 120n);
  assert.equal(await decBool(duressH1), false);
  assert.equal(await token.call('plainBalance', [friend]), 120n);
});

test('v6 silent duress blocks stage-1 retry under spending limit and also protects settleOffers', async () => {
  const { net, vault, token, prepare, prepareLimit, offer, approve, approveExec, approveSettle, dec, decBool } = await setup(3, 2, 500n);
  await vault.call('prepareLimit', await prepareLimit(50));
  const d0 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d0]), [0, 1, 2]), d0]);

  // Over-limit payment with duress on stage 0 -> moves 0, needsMore=false, duressTriggered=true; stage 1 retry ALSO moves 0
  await vault.call('prepare', await prepare(80));
  const d1 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d1, [0, 1], { 1: true }), d1]);
  const [needsMore0] = await vault.call('paymentMeta', [0]);
  const [duress0] = await vault.call('paymentPrivacyMeta', [0]);
  assert.equal(await decBool(needsMore0), false);
  assert.equal(await decBool(duress0), true);

  const d2 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d2, [0, 1, 2]), d2]);
  const [, , movedRetry] = await vault.call('payment', [0]);
  const [duressAfterRetry] = await vault.call('paymentPrivacyMeta', [0]);
  assert.equal(await dec(movedRetry), 0n);
  assert.equal(await decBool(duressAfterRetry), true);
  assert.equal(await token.call('plainBalance', [friend]), 0n);

  // Duress during settleOffers -> moves 0, duressTriggered=true
  await vault.call('prepare', await prepare(40));
  await vault.call('submitOffer', await offer(1, 40, 0));
  await vault.call('submitOffer', await offer(1, 35, 1));
  const d3 = net.now + 600;
  await vault.call('settleOffers', [1, await approveSettle(1, d3, [0, 1], { 0: true }), d3]);
  const [, , movedSettle] = await vault.call('payment', [1]);
  const [duressSettle] = await vault.call('paymentPrivacyMeta', [1]);
  assert.equal(await dec(movedSettle), 0n);
  assert.equal(await decBool(duressSettle), true);
  assert.equal(await token.call('plainBalance', [friend]), 0n);
});

test('v6 hidden voting weights: encrypted weights & quorum gate execute and settleOffers, interact safely with spending limit and rotation', async () => {
  const { net, vault, token, prepare, prepareLimit, prepareWeights, offer, approve, approveExec, approveSettle, members, viewers, dec, decBool, canDecrypt } = await setup(3, 2, 1000n);
  assert.equal(await vault.call('weightedMode'), false);

  // Bad weight array length reverts
  await reverts(vault.call('prepareWeights', [[handle(3), handle(1)], ['0x01', '0x01'], handle(4), '0x01', 0, members[0].publicKey, new Uint8Array(3309)]), 'BadWeights');

  // Propose weights [3, 1, 1] with hidden quorum 4
  await vault.call('prepareWeights', await prepareWeights([3, 1, 1], 4));
  const [qProp, wProp] = await vault.call('weightProposal', [0]);
  assert.equal(await dec(qProp), 4n);
  assert.equal(await dec(wProp[0]), 3n);
  assert.equal(await canDecrypt(qProp, viewers[0]), true);
  assert.equal(await canDecrypt(qProp, addr(0xdead)), false);

  const d0 = net.now + 600;
  const actDig = await vault.call('activateWeightsDigest', [0, d0]);
  // Requires highThreshold (3) approvals
  await reverts(vault.call('activateWeights', [0, approve(actDig, [0, 1]), d0]), 'NotEnoughApprovals');
  await vault.call('activateWeights', [0, approve(actDig, [0, 1, 2]), d0]);
  assert.equal(await vault.call('weightedMode'), true);

  // Payment #0: Members 1+2 sign (combined weight 1+1=2 < 4) -> silently sends 0, needsMore=true, stage=1
  await vault.call('prepare', await prepare(100));
  const d1 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d1, [1, 2]), d1]);
  const [, , movedLow] = await vault.call('payment', [0]);
  const [needsMoreLow, stageLow] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(movedLow), 0n);
  assert.equal(await decBool(needsMoreLow), true);
  assert.equal(stageLow, 1n);

  // Retry Payment #0 with Members 0+1+2 (combined weight 3+1+1=5 >= 4) -> sends 100
  const d2 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d2, [0, 1, 2]), d2]);
  const [, , movedRetry] = await vault.call('payment', [0]);
  assert.equal(await dec(movedRetry), 100n);

  // Payment #1: Members 0+1 sign (combined weight 3+1=4 >= 4) -> sends 60 immediately
  await vault.call('prepare', await prepare(60));
  const d3 = net.now + 600;
  await vault.call('execute', [1, await approveExec(1, d3, [0, 1]), d3]);
  const [, , movedHigh] = await vault.call('payment', [1]);
  assert.equal(await dec(movedHigh), 60n);

  // Combine with spending limit = 50: Payment #2 = 70 signed by 0+1 (weight 4>=4, but 70>50) -> sends 0, needsMore=true
  await vault.call('prepareLimit', await prepareLimit(50));
  const d4 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d4]), [0, 1, 2]), d4]);
  await vault.call('prepare', await prepare(70));
  const d5 = net.now + 600;
  await vault.call('execute', [2, await approveExec(2, d5, [0, 1]), d5]);
  const [, , movedOverLim] = await vault.call('payment', [2]);
  const [needsMoreOverLim] = await vault.call('paymentMeta', [2]);
  assert.equal(await dec(movedOverLim), 0n);
  assert.equal(await decBool(needsMoreOverLim), true);

  // Sealed counter-offers in weighted mode: Members 1+2 settle (weight 2 < 4) -> silently sends 0
  await vault.call('prepare', await prepare(40));
  await vault.call('submitOffer', await offer(3, 40, 1));
  await vault.call('submitOffer', await offer(3, 30, 2));
  const d6 = net.now + 600;
  await vault.call('settleOffers', [3, await approveSettle(3, d6, [1, 2]), d6]);
  const [, , movedOfferFail] = await vault.call('payment', [3]);
  assert.equal(await dec(movedOfferFail), 0n);

  // Key rotation shares active weights and quorum with new viewer
  const next = keys();
  const newViewer = addr(0x77);
  const d7 = net.now + 600;
  await vault.call('rotate', [approve(await vault.call('rotationDigest', [2, next.hash, newViewer, d7]), [0, 1]), 2, next.hash, newViewer, d7]);
  const [, activeQ, activeW] = await vault.call('weightsInfo');
  assert.equal(await canDecrypt(activeQ, newViewer), true);
  assert.equal(await canDecrypt(activeW[0], newViewer), true);

  // Clear weights returns to default M-of-N (using member 2's rotated key!)
  const d8 = net.now + 600;
  const clearDig = await vault.call('clearWeightsDigest', [d8]);
  const clearApprovals = [
    [0, members[0].publicKey, sign(members[0], clearDig)],
    [1, members[1].publicKey, sign(members[1], clearDig)],
    [2, next.publicKey, sign(next, clearDig)],
  ];
  await vault.call('clearWeights', [clearApprovals, d8]);
  assert.equal(await vault.call('weightedMode'), false);
  assert.equal(await token.call('plainBalance', [friend]), 160n);
});

test('v6 private proof of funding: recipient and members decrypt yes/no without learning vault balance', async () => {
  const { net, vault, token, prepare, approveExec, viewers, decBool, canDecrypt } = await setup(3, 2, 100n);
  const alice = addr(0xa11ce);
  const bob = addr(0xb0b2);

  // Payment #0 to alice: 80 <= 100 -> covered = true
  await vault.call('prepare', await prepare(80, { to: alice }));
  await vault.call('proveFunding', [0]);
  const [, funded0] = await vault.call('paymentPrivacyMeta', [0]);
  assert.equal(await decBool(funded0), true);
  // Strict ACL: alice + members can decrypt funded0; bob and outsider CANNOT; alice CANNOT decrypt vault balance!
  assert.equal(await canDecrypt(funded0, alice), true);
  for (const v of viewers) assert.equal(await canDecrypt(funded0, v), true);
  assert.equal(await canDecrypt(funded0, bob), false);
  assert.equal(await canDecrypt(funded0, addr(0xdead)), false);
  const balHandle = await token.call('confidentialBalanceOf', [vault.address]);
  assert.equal(await canDecrypt(balHandle, alice), false);

  // Payment #1 to bob: 150 > 100 -> covered = false
  await vault.call('prepare', await prepare(150, { to: bob }));
  await vault.call('proveFunding', [1]);
  const [, funded1] = await vault.call('paymentPrivacyMeta', [1]);
  assert.equal(await decBool(funded1), false);
  assert.equal(await canDecrypt(funded1, bob), true);
  assert.equal(await canDecrypt(funded1, alice), false);

  // After payment #0 is finalized, proveFunding reverts with AlreadySent
  const d0 = net.now + 600;
  await vault.call('execute', [0, await approveExec(0, d0, [0, 1]), d0]);
  await reverts(vault.call('proveFunding', [0]), 'AlreadySent');
});

test('v6 worst-case 5-member combined path: weighted mode + spending limit + 5 sealed offers + 5 duress approvals', async () => {
  const { net, vault, token, prepare, prepareLimit, prepareWeights, offer, approve, approveExec, approveSettle, dec, decBool } = await setup(5, 2, 1000n);
  // Limit = 60, Weights = [4, 2, 2, 1, 1], Quorum = 5
  await vault.call('prepareLimit', await prepareLimit(60));
  const d0 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d0]), [0, 1, 2]), d0]);

  await vault.call('prepareWeights', await prepareWeights([4, 2, 2, 1, 1], 5));
  const d1 = net.now + 600;
  await vault.call('activateWeights', [0, approve(await vault.call('activateWeightsDigest', [0, d1]), [0, 1, 2]), d1]);

  // Payment #0: 5 sealed offers [100, 80, 55, 40, 20] on req 90; 2nd highest = 80 > 60 -> falls back to 3rd highest = 55!
  // All 5 signers approve (combined weight = 10 >= 5, no duress) -> moves 55!
  await vault.call('prepare', await prepare(90));
  await vault.call('submitOffer', await offer(0, 100, 0));
  await vault.call('submitOffer', await offer(0, 80, 1));
  await vault.call('submitOffer', await offer(0, 55, 2));
  await vault.call('submitOffer', await offer(0, 40, 3));
  await vault.call('submitOffer', await offer(0, 20, 4));
  const d2 = net.now + 600;
  await vault.call('settleOffers', [0, await approveSettle(0, d2, [0, 1, 2, 3, 4]), d2]);
  const [, , moved0] = await vault.call('payment', [0]);
  const [duress0] = await vault.call('paymentPrivacyMeta', [0]);
  assert.equal(await dec(moved0), 55n);
  assert.equal(await decBool(duress0), false);
  assert.equal(await token.call('plainBalance', [friend]), 55n);
});
