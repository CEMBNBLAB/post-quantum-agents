import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import * as web from '../../../artifacts/post-quantum-agents/src/lib/onchain/launchpad.ts';
import { RUNTIME_V1 } from '../../../artifacts/post-quantum-agents/src/lib/onchain/circle-contract-v1.ts';
import { RUNTIME_V2 } from '../../../artifacts/post-quantum-agents/src/lib/onchain/circle-contract-v2.ts';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const pad = compile('PQLaunchpad');
const mua = compile('PQAgentCircle');
const E = ethers.parseEther;
const DAY = 86400;
const id = ethers.id('launch-1');
const policy = ethers.id('PQA_SEALED_COMMIT_REVEAL_V1');
const coder = ethers.AbiCoder.defaultAbiCoder();

async function setup({ soft = E('1.5'), hard = E('3'), max = E('1') } = {}) {
  const net = await chain();
  const members = [keys(), keys()];
  const vault = await net.deploy(mua, [members.map((m) => m.hash), 2]);
  const lp = await net.deploy(pad);
  const terms = [id, vault.address, policy, soft, hard, net.now, net.now + 7 * DAY, max];
  await lp.call('createLaunch', terms);
  const bidder = async (n, amount) => {
    const who = { address: addr(0xb000 + n), key: keys(), salt: ethers.id(`salt-${n}`), recipient: addr(0xd000 + n), amount };
    await net.send(who.address, E('10'));
    who.commitment = await lp.call('commitmentOf', [id, who.address, amount, who.salt]);
    who.proof = async (recipient = who.recipient, signer = who.key, from = who.address) => coder.encode(['address', 'bytes', 'bytes'], [
      recipient, signer.publicKey, sign(signer, await lp.call('bidDigest', [id, from, who.commitment, recipient])),
    ]);
    return who;
  };
  const commit = async (who, value = max) => lp.from(who.address).call('commitSealedBid', [id, who.commitment, await who.proof()], value);
  const reveal = (who) => lp.from(who.address).call('revealBid', [id, who.amount, who.salt]);
  const refund = (who) => lp.from(who.address).call('refund', [id, who.address]);
  return { net, vault, lp, terms, bidder, commit, reveal, refund };
}

test('the treasury constant is the published Mua vault', async () => {
  const { lp } = await setup();
  const published = ethers.keccak256(mua.runtime);
  assert.equal(await lp.call('TREASURY_CODE_HASH'), published);
});

test('the web app signs the same bytes the contract checks', async () => {
  const { lp } = await setup();
  const [who, to, salt] = [addr(0xb0b), addr(0xd0d), ethers.id('salt')];
  const commitment = web.commitmentOf(lp.address, id, who, E('0.3'), salt);
  assert.equal(commitment, await lp.call('commitmentOf', [id, who, E('0.3'), salt]));
  assert.equal(web.bidDigest(lp.address, id, who, commitment, to), await lp.call('bidDigest', [id, who, commitment, to]));
  assert.equal(BigInt(web.REVEAL_WINDOW), await lp.call('REVEAL_WINDOW'));
});

test('only an M-of-N Mua vault can be the treasury, and terms are checked', async () => {
  const { net, lp, vault, terms } = await setup();
  const other = (i, value) => [ethers.id('other'), ...terms.slice(1).map((v, j) => (j === i - 1 ? value : v))];
  await reverts(lp.call('createLaunch', terms), 'LaunchExists');
  await reverts(lp.call('createLaunch', other(1, addr(0xbeef))), 'BadTreasury');
  await reverts(lp.call('createLaunch', other(1, lp.address)), 'BadTreasury');
  // The same code without members or a threshold, as other init code could leave it.
  await net.setCode(addr(0xfa4e), mua.runtime);
  await reverts(lp.call('createLaunch', other(1, addr(0xfa4e))), 'BadTreasury');
  await reverts(lp.call('createLaunch', other(3, 0n)), 'BadTerms');
  await reverts(lp.call('createLaunch', other(4, E('1'))), 'BadTerms'); // hard below soft
  await reverts(lp.call('createLaunch', other(6, net.now + 91 * DAY)), 'BadTerms');
  await reverts(lp.call('createLaunch', other(7, E('4'))), 'BadTerms');
  await lp.call('createLaunch', other(1, vault.address));
});

test('a commitment needs the equal deposit, one bid per wallet and a matching ML-DSA signature', async () => {
  const { net, lp, bidder, commit } = await setup();
  const a = await bidder(1, E('0.4'));
  const as = lp.from(a.address);
  await reverts(as.call('commitSealedBid', [id, a.commitment, await a.proof()], E('0.4')), 'WrongDeposit');
  await reverts(as.call('commitSealedBid', [id, a.commitment, await a.proof(a.recipient, keys(), addr(1))], E('1')), 'BadSignature');
  // A recipient swapped after signing, or a proof copied by another wallet.
  const [, publicKey, signature] = coder.decode(['address', 'bytes', 'bytes'], await a.proof());
  await reverts(as.call('commitSealedBid', [id, a.commitment, coder.encode(['address', 'bytes', 'bytes'], [addr(0xbad), publicKey, signature])], E('1')), 'BadSignature');
  const thief = await bidder(2, E('1'));
  await reverts(lp.from(thief.address).call('commitSealedBid', [id, a.commitment, await a.proof()], E('1')), 'BadSignature');
  await commit(a);
  await reverts(commit(a), 'AlreadyCommitted');
  const stored = await lp.call('bid', [id, a.address]);
  assert.equal(stored.pqKeyHash, a.key.hash);
  assert.equal(stored.amount, 0n); // nothing about the size is on chain
  net.warp(7 * DAY);
  await reverts(commit(thief), 'NotOpen');
});

test('success pays the Mua treasury what was bid and returns the rest to the bound recipient', async () => {
  const { net, vault, lp, bidder, commit, reveal, refund } = await setup();
  const [a, b, silent] = [await bidder(1, E('1')), await bidder(2, E('0.6')), await bidder(3, E('1'))];
  for (const who of [a, b, silent]) await commit(who);
  await reverts(reveal(a), 'NotRevealPhase');
  net.warp(7 * DAY);
  await reverts(lp.from(a.address).call('revealBid', [id, E('0.9'), a.salt]), 'BadReveal');
  await reveal(a);
  await reveal(b);
  await reverts(reveal(a), 'AlreadyRevealed');
  await reverts(lp.call('finalizeLaunch', [id]), 'TooEarly');
  await reverts(refund(a), 'NotFinalized');
  net.warp(3 * DAY);
  await reverts(reveal(silent), 'NotRevealPhase');
  await lp.call('finalizeLaunch', [id]);
  await reverts(lp.call('finalizeLaunch', [id]), 'AlreadyFinalized');
  assert.equal(await net.balance(vault.address), E('1.6'));
  await reverts(refund(a), 'NothingToRefund');
  await refund(b);
  await refund(silent);
  await reverts(refund(b), 'NothingToRefund');
  assert.equal(await net.balance(b.recipient), E('0.4'));
  assert.equal(await net.balance(silent.recipient), E('1'));
  assert.equal(await net.balance(lp.address), 0n);
});

test('a missed soft cap refunds everyone', async () => {
  const { net, vault, lp, bidder, commit, reveal, refund } = await setup();
  const [a, b] = [await bidder(1, E('0.5')), await bidder(2, E('0.5'))];
  await commit(a);
  await commit(b);
  net.warp(7 * DAY);
  await reveal(a);
  await reveal(b);
  net.warp(3 * DAY);
  await lp.call('finalizeLaunch', [id]);
  assert.equal((await lp.call('launch', [id])).succeeded, false);
  await refund(a);
  await refund(b);
  assert.equal(await net.balance(a.recipient), E('1'));
  assert.equal(await net.balance(b.recipient), E('1'));
  assert.equal(await net.balance(vault.address), 0n);
});

test('a soft cap out of reach can be closed at endTime', async () => {
  const { net, lp, bidder, commit, refund } = await setup();
  const a = await bidder(1, E('1'));
  await commit(a);
  await reverts(lp.call('finalizeLaunch', [id]), 'TooEarly');
  net.warp(7 * DAY);
  await lp.call('finalizeLaunch', [id]);
  await refund(a);
  assert.equal(await net.balance(a.recipient), E('1'));
});

test('oversubscription fills pro rata and the escrow always covers it', async () => {
  const { net, vault, lp, bidder, commit, reveal, refund } = await setup({ soft: E('1'), hard: E('2') });
  const all = [await bidder(1, E('1')), await bidder(2, E('1')), await bidder(3, E('1'))];
  for (const who of all) await commit(who);
  net.warp(7 * DAY);
  for (const who of all) await reveal(who);
  net.warp(3 * DAY);
  await lp.call('finalizeLaunch', [id]);
  assert.equal(await net.balance(vault.address), E('2'));
  for (const who of all) await refund(who);
  const each = E('1') - (E('2') + 2n) / 3n;
  for (const who of all) assert.equal(await net.balance(who.recipient), each);
  assert.ok((await net.balance(lp.address)) < 3n);
});

test('a recipient cannot re-enter refund', async () => {
  const { net, lp, bidder, commit } = await setup();
  const a = await bidder(1, E('1'));
  // A recipient that calls refund again from its receive function, and reverts if that call succeeds.
  const attacker = compile('test/Reenter');
  const evil = await net.deploy(attacker, [lp.address, id]);
  a.recipient = evil.address;
  await commit(a);
  net.warp(7 * DAY);
  await lp.call('finalizeLaunch', [id]);
  await lp.from(a.address).call('refund', [id, a.address]);
  assert.equal(await evil.call('blocked'), true);
  assert.equal(await net.balance(evil.address), E('1'));
});

test('a zero commitment is refused with BadCommitment', async () => {
  const { lp, bidder, commit } = await setup();
  const a = await bidder(1, E('1'));
  await reverts(lp.from(a.address).call('commitSealedBid', [id, ethers.ZeroHash, await a.proof()], E('1')), 'BadCommitment');
  assert.equal((await lp.call('launch', [id])).bidders, 0n);
  await commit(a); // nothing was stored or paid by the refused call
});

test('a sale that can still reach its soft cap cannot be closed early', async () => {
  const { net, lp, bidder, commit } = await setup();
  await commit(await bidder(1, E('1')));
  await commit(await bidder(2, E('1')));
  net.warp(7 * DAY);
  await reverts(lp.call('finalizeLaunch', [id]), 'TooEarly');
});

test('uneven oversubscribed bids: treasury plus refunds never exceed the escrow', async () => {
  const { net, vault, lp, bidder, commit, reveal, refund } = await setup({ soft: 10n, hard: 1000n, max: 997n });
  const all = [await bidder(1, 997n), await bidder(2, 331n), await bidder(3, 7n), await bidder(4, 1n)];
  for (const who of all) await commit(who, 997n);
  const escrow = await net.balance(lp.address);
  net.warp(7 * DAY);
  for (const who of all) await reveal(who);
  net.warp(3 * DAY);
  await lp.call('finalizeLaunch', [id]);
  for (const who of all) await refund(who);
  let paid = await net.balance(vault.address);
  assert.equal(paid, 1000n);
  for (const who of all) paid += await net.balance(who.recipient);
  assert.equal(paid + (await net.balance(lp.address)), escrow);
  assert.ok((await net.balance(lp.address)) < BigInt(all.length));
});

test('one bidder\'s signed bid cannot be replayed by another wallet, even on the same terms', async () => {
  const { lp, bidder, commit } = await setup();
  const [a, b] = [await bidder(1, E('1')), await bidder(2, E('1'))];
  const proof = await a.proof();
  await commit(a);
  await reverts(lp.from(b.address).call('commitSealedBid', [id, a.commitment, proof], E('1')), 'BadSignature');
});

test('a treasury must have the v2 vault code, a threshold of at least 2 and distinct members', async () => {
  const { net, lp, terms } = await setup();
  const at = (n) => [ethers.id(`t-${n}`), addr(n), ...terms.slice(2)];
  const slot = BigInt(ethers.keccak256(ethers.toBeHex(0, 32)));
  // PQAgentCircle storage: slot 0 the key array, slot 1 the threshold.
  const vault = async (n, runtime, keyHashes, threshold) => {
    await net.setCode(addr(n), runtime);
    await net.setStorage(addr(n), 0n, BigInt(keyHashes.length));
    for (const [i, h] of keyHashes.entries()) await net.setStorage(addr(n), slot + BigInt(i), BigInt(h));
    await net.setStorage(addr(n), 1n, BigInt(threshold));
  };
  const two = [ethers.id('a'), ethers.id('b')];
  await vault(0x51, mua.runtime, two, 1);
  await vault(0x52, mua.runtime, [two[0], two[0]], 2);
  await vault(0x53, RUNTIME_V1, two, 2);
  await vault(0x56, RUNTIME_V2, two, 2); // the previous published vault
  await reverts(lp.call('createLaunch', at(0x56)), 'BadTreasury');
  await vault(0x54, mua.runtime, two, 2);
  for (const n of [0x51, 0x52, 0x53]) await reverts(lp.call('createLaunch', at(n)), 'BadTreasury');
  await lp.call('createLaunch', at(0x54)); // the control: the same storage with the v2 code and threshold 2
});

test('anyone can trigger a refund, and it only ever reaches the bound recipient', async () => {
  const { net, lp, bidder, commit } = await setup();
  const a = await bidder(1, E('1'));
  const stranger = addr(0x5717);
  await net.send(stranger, E('1'));
  await commit(a);
  net.warp(7 * DAY);
  await lp.call('finalizeLaunch', [id]);
  const before = await net.balance(stranger);
  await reverts(lp.from(stranger).call('refund', [id, stranger]), 'NoBid');
  await lp.from(stranger).call('refund', [id, a.address]);
  assert.equal(await net.balance(a.recipient), E('1'));
  assert.equal(await net.balance(stranger), before);
  await reverts(lp.from(a.address).call('refund', [id, a.address]), 'NothingToRefund');
});

test('a treasury with a zero member hash is refused', async () => {
  const { net, lp, terms } = await setup();
  const slot = BigInt(ethers.keccak256(ethers.toBeHex(0, 32)));
  await net.setCode(addr(0x55), mua.runtime);
  await net.setStorage(addr(0x55), 0n, 2n);
  await net.setStorage(addr(0x55), slot, BigInt(ethers.id('a')));
  await net.setStorage(addr(0x55), 1n, 2n);
  await reverts(lp.call('createLaunch', [ethers.id('z'), addr(0x55), ...terms.slice(2)]), 'BadTreasury');
});
