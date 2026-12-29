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
  const approve = (digest, signers) => signers.map((i) => [i, members[i].publicKey, sign(members[i], digest)]);
  const dec = (h) => exec.call('valueOf', [h]);
  const decBool = (h) => exec.call('boolOf', [h]);
  const canDecrypt = (h, who) => acl.call('allowed', [h, who]);

  return { net, exec, acl, token, members, viewers, vault, prepare, prepareLimit, offer, approve, dec, decBool, canDecrypt };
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
  const { net, vault, prepare, approve, dec, token } = await setup(2, 2);
  await vault.call('prepare', await prepare(25));
  const deadline = net.now + 600;
  const digest = await vault.call('paymentDigest', [0, deadline]);
  await reverts(vault.call('execute', [0, approve(digest, [0]), deadline]), 'NotEnoughApprovals');
  await reverts(vault.call('execute', [0, approve(digest, [0, 0]), deadline]), 'BadMember');
  const short = net.now - 1;
  await reverts(vault.call('execute', [0, approve(await vault.call('paymentDigest', [0, short]), [0, 1]), short]), 'Expired');
  await vault.call('execute', [0, approve(digest, [0, 1]), deadline]);
  const [, , moved] = await vault.call('payment', [0]);
  assert.equal(await dec(moved), 25n);
  assert.equal(await token.call('plainBalance', [friend]), 25n);
  await reverts(vault.call('execute', [0, approve(digest, [0, 1]), deadline]), 'AlreadySent');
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
  const { net, vault, prepareLimit, approve, viewers, dec, canDecrypt } = await setup(3, 2);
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
  const { net, vault, token, prepare, prepareLimit, approve, viewers, dec, decBool, canDecrypt } = await setup(3, 2);
  await vault.call('prepareLimit', await prepareLimit(50));
  const d0 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d0]), [0, 1, 2]), d0]);

  // Payment of 50 (at the limit) executes with 2 approvals
  await vault.call('prepare', await prepare(50));
  const d1 = net.now + 600;
  await vault.call('execute', [0, approve(await vault.call('paymentDigest', [0, d1]), [0, 1]), d1]);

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
  await vault.call('execute', [0, approve(await vault.call('paymentDigest', [0, d2]), [0, 1, 2]), d2]);
  const [, , moved2] = await vault.call('payment', [0]);
  const [, stage2] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved2), 50n);
  assert.equal(await token.call('plainBalance', [friend]), 50n);
  assert.equal(stage2, 2n);
  await reverts(vault.call('execute', [0, approve(await vault.call('paymentDigest', [0, d2]), [0, 1, 2]), d2]), 'AlreadySent');
});

test('encrypted spending limit: over-limit pays 0 with M, reveals needsMore privately, succeeds on M+1 retry', async () => {
  const { net, vault, token, prepare, prepareLimit, approve, viewers, dec, decBool, canDecrypt } = await setup(3, 2);
  await vault.call('prepareLimit', await prepareLimit(50));
  const d0 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d0]), [0, 1, 2]), d0]);

  // Payment of 80 (> 50)
  await vault.call('prepare', await prepare(80));
  const d1 = net.now + 600;
  await vault.call('execute', [0, approve(await vault.call('paymentDigest', [0, d1]), [0, 1]), d1]);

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
  const dig2 = await vault.call('paymentDigest', [0, d2]);
  await reverts(vault.call('execute', [0, approve(dig2, [0, 1]), d2]), 'NotEnoughApprovals');

  // Retrying with 3 approvals succeeds and moves 80
  await vault.call('execute', [0, approve(dig2, [0, 1, 2]), d2]);
  const [, , moved2] = await vault.call('payment', [0]);
  const [needsMore2, stage2] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved2), 80n);
  assert.equal(await decBool(needsMore2), false);
  assert.equal(stage2, 2n);
  assert.equal(await token.call('plainBalance', [friend]), 80n);
});

test('encrypted spending limit: over-limit succeeds in one shot if highThreshold approvals are already provided', async () => {
  const { net, vault, token, prepare, prepareLimit, approve, dec } = await setup(3, 2);
  await vault.call('prepareLimit', await prepareLimit(50));
  const d0 = net.now + 600;
  await vault.call('activateLimit', [0, approve(await vault.call('activateLimitDigest', [0, d0]), [0, 1, 2]), d0]);

  await vault.call('prepare', await prepare(90));
  const d1 = net.now + 600;
  await vault.call('execute', [0, approve(await vault.call('paymentDigest', [0, d1]), [0, 1, 2]), d1]);
  const [, , moved] = await vault.call('payment', [0]);
  const [, stage] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved), 90n);
  assert.equal(stage, 2n);
  assert.equal(await token.call('plainBalance', [friend]), 90n);
});

// --- Feature 2: Sealed Counter-Offers ---

test('sealed counter-offers: individual ceilings stay private to submitter, one offer per member, one round per payment', async () => {
  const { net, vault, token, prepare, offer, approve, viewers, dec, canDecrypt } = await setup(3, 2);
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
  const dig1 = await vault.call('settleOffersDigest', [0, d1]);
  await vault.call('settleOffers', [0, approve(dig1, [0, 1]), d1]);

  const [, , moved] = await vault.call('payment', [0]);
  const [, stage, mask, count] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved), 60n);
  assert.equal(stage, 2n);
  assert.equal(mask, 7n);
  assert.equal(count, 3n);
  assert.equal(await token.call('plainBalance', [friend]), 60n);

  // Strictly one round: cannot re-settle or execute afterward
  await reverts(vault.call('settleOffers', [0, approve(dig1, [0, 1]), d1]), 'AlreadySent');
  await reverts(vault.call('execute', [0, approve(await vault.call('paymentDigest', [0, d1]), [0, 1]), d1]), 'AlreadySent');
});

test('sealed counter-offers: capped at requested amount and non-participants count as 0', async () => {
  const { net, vault, token, prepare, offer, approve, dec } = await setup(4, 2);
  // Payment 0: request 50, offers [80, 70] (members 2 & 3 do not participate) -> min(70, 50) = 50
  await vault.call('prepare', await prepare(50));
  await vault.call('submitOffer', await offer(0, 80, 0));
  const d0 = net.now + 600;
  // Cannot settle with only 1 offer (< threshold 2)
  await reverts(vault.call('settleOffers', [0, approve(await vault.call('settleOffersDigest', [0, d0]), [0, 1]), d0]), 'NotEnoughApprovals');

  await vault.call('submitOffer', await offer(0, 70, 1));
  await vault.call('settleOffers', [0, approve(await vault.call('settleOffersDigest', [0, d0]), [0, 1]), d0]);
  const [, , moved0] = await vault.call('payment', [0]);
  assert.equal(await dec(moved0), 50n);
  assert.equal(await token.call('plainBalance', [friend]), 50n);
});

test('sealed counter-offers: 5-member sorting network computes exact M-th highest across 3-of-5 and 4-of-5', async () => {
  const { net, vault, prepare, offer, approve, dec } = await setup(5, 3);
  // Offers in scrambled order: [40, 120, 75, 20, 95], request 150 -> sorted [120, 95, 75, 40, 20] -> 3rd highest = 75
  await vault.call('prepare', await prepare(150));
  await vault.call('submitOffer', await offer(0, 40, 0));
  await vault.call('submitOffer', await offer(0, 120, 1));
  await vault.call('submitOffer', await offer(0, 75, 2));
  await vault.call('submitOffer', await offer(0, 20, 3));
  await vault.call('submitOffer', await offer(0, 95, 4));

  const d0 = net.now + 600;
  await vault.call('settleOffers', [0, approve(await vault.call('settleOffersDigest', [0, d0]), [0, 1, 2]), d0]);
  const [, , moved] = await vault.call('payment', [0]);
  assert.equal(await dec(moved), 75n);

  // Also test 4 participants out of 5 with M=3: [30, 90, 60, 80] -> sorted [90, 80, 60, 30] -> 3rd highest = 60
  await vault.call('prepare', await prepare(100));
  await vault.call('submitOffer', await offer(1, 30, 0));
  await vault.call('submitOffer', await offer(1, 90, 1));
  await vault.call('submitOffer', await offer(1, 60, 2));
  await vault.call('submitOffer', await offer(1, 80, 4));
  const d1 = net.now + 600;
  await vault.call('settleOffers', [1, approve(await vault.call('settleOffersDigest', [1, d1]), [0, 1, 2]), d1]);
  const [, , moved1] = await vault.call('payment', [1]);
  assert.equal(await dec(moved1), 60n);
});

test('sealed counter-offers + encrypted spending limit interaction', async () => {
  const { net, vault, prepare, prepareLimit, offer, approve, dec, decBool } = await setup(3, 2);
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
  await vault.call('settleOffers', [0, approve(await vault.call('settleOffersDigest', [0, d0]), [0, 1]), d0]);
  const [, , moved0] = await vault.call('payment', [0]);
  assert.equal(await dec(moved0), 60n);

  // Case B: k = 3, offers [45, 35, 10], req 100 -> agreedM = 35 (<= 50) -> pays 35
  await vault.call('prepare', await prepare(100));
  await vault.call('submitOffer', await offer(1, 45, 0));
  await vault.call('submitOffer', await offer(1, 35, 1));
  await vault.call('submitOffer', await offer(1, 10, 2));
  const d1 = net.now + 600;
  await vault.call('settleOffers', [1, approve(await vault.call('settleOffersDigest', [1, d1]), [0, 1]), d1]);
  const [, , moved1] = await vault.call('payment', [1]);
  assert.equal(await dec(moved1), 35n);

  // Case C: k = 2 (< highThreshold), offers [90, 70], req 100 -> agreedM = 70 (> 50) -> pays 0 & flags needsMore, closes payment
  await vault.call('prepare', await prepare(100));
  await vault.call('submitOffer', await offer(2, 90, 0));
  await vault.call('submitOffer', await offer(2, 70, 1));
  const d2 = net.now + 600;
  await vault.call('settleOffers', [2, approve(await vault.call('settleOffersDigest', [2, d2]), [0, 1]), d2]);
  const [, , moved2] = await vault.call('payment', [2]);
  const [needsMore2, stage2] = await vault.call('paymentMeta', [2]);
  assert.equal(await dec(moved2), 0n);
  assert.equal(await decBool(needsMore2), true);
  assert.equal(stage2, 2n);
});

test('2-of-2 vault: limit actions revert with NoHigherThreshold; execute and settleOffers still work', async () => {
  const { net, vault, token, prepare, prepareLimit, offer, approve, dec } = await setup(2, 2);
  assert.equal(await vault.call('highThreshold'), 2n);
  await reverts(vault.call('prepareLimit', await prepareLimit(50)), 'NoHigherThreshold');
  const d0 = net.now + 600;
  // No proposal can exist, so the digest is a placeholder: the guard runs before any other check.
  await reverts(vault.call('activateLimit', [0, approve(ethers.ZeroHash, [0, 1]), d0]), 'NoHigherThreshold');
  await reverts(vault.call('clearLimit', [approve(await vault.call('clearLimitDigest', [d0]), [0, 1]), d0]), 'NoHigherThreshold');

  await vault.call('prepare', await prepare(100));
  const d1 = net.now + 600;
  await vault.call('execute', [0, approve(await vault.call('paymentDigest', [0, d1]), [0, 1]), d1]);
  const [, , moved] = await vault.call('payment', [0]);
  const [, stage] = await vault.call('paymentMeta', [0]);
  assert.equal(await dec(moved), 100n);
  assert.equal(stage, 2n);

  await vault.call('prepare', await prepare(100));
  await vault.call('submitOffer', await offer(1, 80, 0));
  await vault.call('submitOffer', await offer(1, 60, 1));
  const d2 = net.now + 600;
  await vault.call('settleOffers', [1, approve(await vault.call('settleOffersDigest', [1, d2]), [0, 1]), d2]);
  const [, , moved1] = await vault.call('payment', [1]);
  assert.equal(await dec(moved1), 60n);
  assert.equal(await token.call('plainBalance', [friend]), 160n);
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
  assert.equal(
    hex(proto.settleOffersDigest({ vault: vault.address, nonce: 0, ref: 0, offeredMask: 0b101, deadline: d })),
    await vault.call('settleOffersDigest', [0, d]),
  );
});
