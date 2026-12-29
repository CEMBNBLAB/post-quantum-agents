// PQAgentAccount v6: the SLH-DSA cold key (0x72) and the strike counter that freezes the vault.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { slh_dsa_sha2_128s as slh } from '@noble/post-quantum/slh-dsa.js';
import solc from 'solc';
import { readFileSync } from 'node:fs';
import { compile } from '../compile.mjs';
import * as web from '../../../artifacts/post-quantum-agents/src/lib/onchain/safe.ts';
import * as sdk from '../../../lib/sdk/src/breaker.ts';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const compiled = compile('PQAgentAccount');
const mocks = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'Mocks.sol': { content: readFileSync(new URL('./Mocks.sol', import.meta.url), 'utf8') } },
  settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
}))).contracts['Mocks.sol'].MockBep20;
const reenter = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'Reenter.sol': { content: readFileSync(new URL('./Reenter.sol', import.meta.url), 'utf8') } },
  settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
}))).contracts['Reenter.sol'].WalletReenter;
const DAY = 86400;
const [shop, other] = [addr(0xb0b), addr(0xbad)];
const cold = slh.keygen(new Uint8Array(48).fill(1));
const stranger = slh.keygen(new Uint8Array(48).fill(2));
const coldHex = ethers.hexlify(cold.publicKey);
const code = (name) => ethers.encodeBytes32String(name);
const slhSign = (k, digest) => slh.sign(ethers.getBytes(digest), k.secretKey);

async function setup({ limit = 100n, periodLimit = 200n, guardian = false } = {}) {
  const net = await chain();
  const [owner, agent, ward] = [keys(), keys(), keys()];
  const account = await net.deploy(compiled, [owner.hash, limit, ethers.ZeroAddress, periodLimit, DAY, guardian ? ward.hash : ethers.ZeroHash, 3600], 1000n);
  const execute = async (target, data, value = 0n, key = owner) => {
    const deadline = net.now + 600;
    const digest = await account.call('actionDigest', [target, value, data, await account.call('nonce'), deadline]);
    return account.call('execute', [key.publicKey, sign(key, digest), target, value, data, deadline]);
  };
  const self = (name, args = [], key) => execute(account.address, account.iface.encodeFunctionData(name, args), 0n, key);
  const add = (per = 10n, daily = 25n, key = agent, expires = net.now + 7 * DAY, target = shop) => self('addSessionAgent', [key.hash, target, per, daily, expires]);
  const signed = async (value = 1n, { target = shop, key = agent, signer = key } = {}) => {
    const deadline = net.now + 600;
    const nonce = (await account.call('agentSession', [key.hash]))[5];
    const digest = await account.call('agentDigest', [key.hash, target, value, nonce, deadline]);
    return [key.publicKey, sign(signer, digest), target, value, deadline];
  };
  const checked = async (value, options) => account.call('executeAsAgentChecked', await signed(value, options));
  const state = async () => ({
    strikes: await account.call('strikeCount'), frozen: await account.call('vaultFrozen'), reason: await account.call('lastViolationReason'),
  });
  const agentNonce = async (key = agent) => (await account.call('agentSession', [key.hash]))[5];
  /** Three over-limit payments, which freezes a wallet on the default setting. */
  const freeze = async () => { while (!(await account.call('vaultFrozen'))) await checked(11n); };
  const unfreezeArgs = async (scheme, key = scheme === 0x71 ? owner : cold) => {
    const deadline = net.now + 600;
    const digest = await account.call('unfreezeDigest', [scheme, deadline]);
    return scheme === 0x71 ? [scheme, key.publicKey, sign(key, digest), deadline] : [scheme, key.publicKey, slhSign(key, digest), deadline];
  };
  const recoverArgs = async (newHash, key = cold) => {
    const deadline = net.now + 600;
    return [key.publicKey, slhSign(key, await account.call('slhRecoverDigest', [newHash, deadline])), newHash, deadline];
  };
  /** [publicKey, signature, ...values, deadline] signed by a cold key over a digest view. */
  const coldArgs = async (view, values = [], key = cold) => {
    const deadline = net.now + 600;
    return [key.publicKey, slhSign(key, await account.call(view, [...values, deadline])), ...values, deadline];
  };
  const requestArgs = async (key = owner) => {
    const deadline = net.now + 600;
    return [key.publicKey, sign(key, await account.call('requestUnfreezeDigest', [deadline])), deadline];
  };
  return { net, owner, agent, ward, account, execute, self, add, signed, checked, state, agentNonce, freeze, unfreezeArgs, recoverArgs, coldArgs, requestArgs };
}

test('a new v7 wallet has no cold key, allows three strikes and is not frozen', async () => {
  const { account } = await setup();
  assert.deepEqual(
    [await account.call('VERSION'), await account.call('slhDsaPublicKey'), await account.call('maxStrikes'), await account.call('strikeCount'), await account.call('vaultFrozen'), await account.call('recoveryNonce')],
    [7n, ethers.ZeroHash, 3n, 0n, false, 0n]);
});

test('the 0x72 mock accepts exactly 7,920 bytes', async () => {
  const { account, self, recoverArgs } = await setup();
  await self('setSlhDsaKey', [coldHex]);
  const [pk, sig, next, deadline] = await recoverArgs(keys().hash);
  for (const bad of [sig.slice(1), ethers.concat([sig, '0x00']), '0x']) await reverts(account.call('recoverOwnerKeyWithSlh', [pk, bad, next, deadline]), 'BadSignature');
  // A byte moved from the signature into the key must not verify either.
  const bytes = ethers.getBytes(sig);
  await reverts(account.call('recoverOwnerKeyWithSlh', [ethers.concat([pk, bytes.slice(0, 1)]), bytes.slice(1), next, deadline]), 'WrongKey');
  await reverts(account.call('recoverOwnerKeyWithSlh', [pk.slice(1), sig, next, deadline]), 'WrongKey');
});

test('the owner sets the cold key once, and can neither replace nor remove it', async () => {
  const { account, self } = await setup();
  await reverts(account.call('setSlhDsaKey', [coldHex]), 'OnlySelf');
  await reverts(self('setSlhDsaKey', [coldHex], keys()), 'WrongKey');
  await reverts(self('setSlhDsaKey', [ethers.ZeroHash]), 'BadPolicy');
  await self('setSlhDsaKey', [coldHex]);
  assert.equal(await account.call('slhDsaPublicKey'), coldHex);
  for (const next of [ethers.hexlify(stranger.publicKey), ethers.ZeroHash, coldHex]) await reverts(self('setSlhDsaKey', [next]), 'ColdKeyAlreadySet');
  assert.equal(await account.call('slhDsaPublicKey'), coldHex);
});

test('only the current cold key replaces or removes itself, once per signature', async () => {
  const { net, account, self, coldArgs, owner } = await setup();
  const next = ethers.hexlify(stranger.publicKey);
  await reverts(account.call('rotateSlhDsaKey', await coldArgs('slhRotateKeyDigest', [next])), 'NoSlhKey');
  await self('setSlhDsaKey', [coldHex]);
  const deadline = net.now + 600;
  // Neither a stranger's cold key nor the owner's ML-DSA key.
  await reverts(account.call('rotateSlhDsaKey', await coldArgs('slhRotateKeyDigest', [next], stranger)), 'WrongKey');
  await reverts(account.call('rotateSlhDsaKey', [owner.publicKey, sign(owner, await account.call('slhRotateKeyDigest', [next, deadline])), next, deadline]), 'WrongKey');
  const args = await coldArgs('slhRotateKeyDigest', [next]);
  await reverts(account.call('rotateSlhDsaKey', [args[0], args[1], ethers.ZeroHash, args[3]]), 'BadSignature');
  await account.call('rotateSlhDsaKey', args);
  assert.deepEqual([await account.call('slhDsaPublicKey'), await account.call('recoveryNonce')], [next, 1n]);
  await reverts(account.call('rotateSlhDsaKey', args), 'WrongKey');
  const back = await coldArgs('slhRotateKeyDigest', [coldHex], stranger);
  await account.call('rotateSlhDsaKey', back);
  await reverts(account.call('rotateSlhDsaKey', back), 'WrongKey');
  await account.call('rotateSlhDsaKey', await coldArgs('slhRotateKeyDigest', [ethers.ZeroHash]));
  assert.equal(await account.call('slhDsaPublicKey'), ethers.ZeroHash);
  net.warp(1);
  // Removed: the owner may set one again.
  await self('setSlhDsaKey', [coldHex]);
  const late = await coldArgs('slhRotateKeyDigest', [ethers.ZeroHash]);
  net.warp(601);
  await reverts(account.call('rotateSlhDsaKey', late), 'Expired');
});

test('with a cold key the owner may only tighten the breaker; the cold key may loosen it', async () => {
  const { account, self, coldArgs, add, checked, state } = await setup();
  await self('setSlhDsaKey', [coldHex]);
  for (const loose of [4n, 0n, 100n]) await reverts(self('setMaxStrikes', [loose]), 'ColdKeyRequired');
  await self('setMaxStrikes', [3n]);
  await self('setMaxStrikes', [2n]);
  const args = await coldArgs('slhMaxStrikesDigest', [10n]);
  await reverts(account.call('setMaxStrikesWithSlh', [args[0], args[1], 11n, args[3]]), 'BadSignature');
  await reverts(account.call('setMaxStrikesWithSlh', await coldArgs('slhMaxStrikesDigest', [10n], stranger)), 'WrongKey');
  await account.call('setMaxStrikesWithSlh', args);
  assert.equal(await account.call('maxStrikes'), 10n);
  await reverts(account.call('setMaxStrikesWithSlh', args), 'BadSignature');
  await account.call('setMaxStrikesWithSlh', await coldArgs('slhMaxStrikesDigest', [0n]));
  await add();
  await checked(11n);
  // Enabling from off is a tightening, and freezes at once if the strikes are already there.
  await self('setMaxStrikes', [1n]);
  assert.equal((await state()).frozen, true);
});

test('a stolen owner key can only request an unfreeze, which waits and can be cancelled by the cold key', async () => {
  const { net, account, self, add, freeze, checked, state, coldArgs, requestArgs, unfreezeArgs, owner } = await setup();
  await self('setSlhDsaKey', [coldHex]);
  await add();
  await reverts(account.call('requestUnfreeze', await requestArgs()), 'NothingPending'); // cannot be armed early
  await checked(11n);
  await reverts(account.call('unfreezeVault', await unfreezeArgs(0x71)), 'ColdKeyRequired'); // nor clear strikes
  await freeze();
  await reverts(account.call('unfreezeVault', await unfreezeArgs(0x71)), 'ColdKeyRequired');
  await reverts(account.call('requestUnfreeze', await requestArgs(keys())), 'WrongKey');
  const nonce = await account.call('recoveryNonce');
  const args = await requestArgs();
  await account.call('requestUnfreeze', args);
  assert.equal(await account.call('pendingUnfreeze'), BigInt(net.now + 3600));
  // The owner key cannot use up what the cold key holder is signing offline.
  assert.equal(await account.call('recoveryNonce'), nonce);
  await reverts(account.call('requestUnfreeze', await requestArgs()), 'AlreadyPending');
  await reverts(account.call('executeUnfreeze'), 'TooEarly');
  const deadline = net.now + 600;
  await reverts(account.call('cancelUnfreeze', [owner.publicKey, sign(owner, await account.call('cancelUnfreezeDigest', [deadline])), deadline]), 'WrongKey');
  const cancel = await coldArgs('cancelUnfreezeDigest');
  await account.call('cancelUnfreeze', cancel);
  net.warp(3600);
  await reverts(account.call('executeUnfreeze'), 'NothingPending');
  await reverts(account.call('requestUnfreeze', args), 'Expired');
  await account.call('requestUnfreeze', await requestArgs());
  await reverts(account.call('cancelUnfreeze', cancel), 'Expired');
  assert.equal((await state()).frozen, true);
});

test('replayed request and cancel signatures are refused', async () => {
  const { account, self, add, freeze, coldArgs, requestArgs } = await setup();
  await self('setSlhDsaKey', [coldHex]);
  await add();
  await freeze();
  const request = await requestArgs();
  await account.call('requestUnfreeze', request);
  const cancel = await coldArgs('cancelUnfreezeDigest');
  await account.call('cancelUnfreeze', cancel);
  await reverts(account.call('requestUnfreeze', request), 'BadSignature');
  await account.call('requestUnfreeze', await requestArgs());
  await reverts(account.call('cancelUnfreeze', cancel), 'BadSignature');
});

test('a request that nobody cancels runs after the delay, so a lost cold key locks nothing', async () => {
  const { net, account, self, add, freeze, state, coldArgs, requestArgs } = await setup();
  await self('setSlhDsaKey', [coldHex]);
  await add();
  await freeze();
  const unused = await coldArgs('unfreezeDigest', [0x72]);
  await account.call('requestUnfreeze', await requestArgs());
  net.warp(3600);
  await account.call('executeUnfreeze');
  assert.deepEqual([(await state()).frozen, (await state()).strikes, await account.call('pendingUnfreeze')], [false, 0n, 0n]);
  await reverts(account.call('executeUnfreeze'), 'NothingPending');
  await freeze();
  // A cold-key signature that was never used cannot lift a later freeze.
  await reverts(account.call('unfreezeVault', [0x72, unused[0], unused[1], net.now + 600]), 'BadSignature');
});

test('the cold key unfreezing or changing itself drops a pending request', async () => {
  const { net, account, self, add, freeze, coldArgs, requestArgs, unfreezeArgs } = await setup();
  await self('setSlhDsaKey', [coldHex]);
  await add();
  await freeze();
  await account.call('requestUnfreeze', await requestArgs());
  await account.call('unfreezeVault', await unfreezeArgs(0x72));
  assert.equal(await account.call('pendingUnfreeze'), 0n);
  await freeze();
  await account.call('requestUnfreeze', await requestArgs());
  await account.call('rotateSlhDsaKey', await coldArgs('slhRotateKeyDigest', [ethers.hexlify(stranger.publicKey)]));
  assert.equal(await account.call('pendingUnfreeze'), 0n);
  net.warp(3600);
  await reverts(account.call('executeUnfreeze'), 'NothingPending');
});

test('rotating or recovering the owner key drops a pending request and keeps the freeze', async () => {
  for (const way of ['guardian', 'self', 'cold']) {
    const { net, ward, account, self, add, freeze, state, recoverArgs, requestArgs } = await setup({ guardian: true });
    await self('setSlhDsaKey', [coldHex]);
    await add();
    await freeze();
    await account.call('requestUnfreeze', await requestArgs());
    const next = keys().hash;
    if (way === 'guardian') {
      const deadline = net.now + 600;
      await account.call('requestRotate', [ward.publicKey, sign(ward, await account.call('rotationDigest', [next, deadline])), next, deadline]);
      net.warp(3600);
      await account.call('executeRotate');
    } else if (way === 'self') await self('rotateKey', [next]);
    else await account.call('recoverOwnerKeyWithSlh', await recoverArgs(next));
    assert.deepEqual([await account.call('pendingUnfreeze'), (await state()).frozen, await account.call('slhDsaPublicKey')], [0n, true, coldHex], way);
    net.warp(3600);
    await reverts(account.call('executeUnfreeze'), 'NothingPending');
  }
});

test('rotating the owner key drops a limit raise the old key queued', async () => {
  const { account, self } = await setup();
  await self('setLimits', [500n, 900n]);
  const next = keys();
  await self('rotateKey', [next.hash]);
  assert.equal(await account.call('pendingLimitsReadyAt'), 0n);
  await reverts(account.call('applyLimits'), 'NothingPending');
});

test('the cold key replaces a lost owner key once, and the old key and its agents stop', async () => {
  const { net, owner, account, self, add, recoverArgs, checked, state, agent } = await setup();
  await reverts(account.call('recoverOwnerKeyWithSlh', await recoverArgs(keys().hash)), 'NoSlhKey');
  await self('setSlhDsaKey', [coldHex]);
  await add();
  await self('setLimits', [500n, 900n]); // queued by the old key
  const next = keys();
  const args = await recoverArgs(next.hash);
  const nonce = await account.call('nonce');
  await account.call('recoverOwnerKeyWithSlh', args);
  assert.deepEqual([await account.call('publicKeyHash'), await account.call('nonce'), await account.call('recoveryNonce'), await account.call('pendingLimitsReadyAt')], [next.hash, nonce + 1n, 1n, 0n]);
  assert.equal((await account.call('agentSession', [agent.hash]))[0], false);
  await reverts(account.call('recoverOwnerKeyWithSlh', args), 'BadSignature');
  await reverts(self('setMaxStrikes', [1n], owner), 'WrongKey');
  await self('setMaxStrikes', [1n], next);
  // An agent from the old key epoch is refused and cannot strike.
  await reverts(checked(1n), 'UnknownAgent');
  assert.deepEqual([(await state()).strikes, (await state()).frozen], [0n, false]);
});

test('recovery refuses a wrong signature, a wrong key, a bad new hash and an expired deadline', async () => {
  const { net, account, self, recoverArgs, ward } = await setup({ guardian: true });
  await self('setSlhDsaKey', [coldHex]);
  const next = keys().hash;
  const [pk, , , deadline] = await recoverArgs(next);
  await reverts(account.call('recoverOwnerKeyWithSlh', [pk, slhSign(stranger, await account.call('slhRecoverDigest', [next, deadline])), next, deadline]), 'BadSignature');
  await reverts(account.call('recoverOwnerKeyWithSlh', await recoverArgs(next, stranger)), 'WrongKey');
  const [, sig] = await recoverArgs(next);
  await reverts(account.call('recoverOwnerKeyWithSlh', [pk, sig, keys().hash, deadline]), 'BadSignature');
  for (const bad of [ethers.ZeroHash, ward.hash]) await reverts(account.call('recoverOwnerKeyWithSlh', await recoverArgs(bad)), 'BadPolicy');
  const args = await recoverArgs(next);
  net.warp(601);
  await reverts(account.call('recoverOwnerKeyWithSlh', args), 'Expired');
});

test('recovery drops a guardian request and works while frozen, leaving the freeze in place', async () => {
  const { net, ward, account, self, add, freeze, recoverArgs, state } = await setup({ guardian: true });
  await self('setSlhDsaKey', [coldHex]);
  await add();
  await freeze();
  const wanted = keys().hash;
  const deadline = net.now + 600;
  await account.call('requestRotate', [ward.publicKey, sign(ward, await account.call('rotationDigest', [wanted, deadline])), wanted, deadline]);
  const next = keys().hash;
  await account.call('recoverOwnerKeyWithSlh', await recoverArgs(next));
  assert.deepEqual([await account.call('publicKeyHash'), await account.call('pendingKeyHash'), (await state()).frozen], [next, ethers.ZeroHash, true]);
  await reverts(account.call('executeRotate'), 'NothingPending');
});

test('every kind of breach is recorded without reverting and uses up the signature', async () => {
  const s = await setup({ limit: 50n, periodLimit: 1000n });
  const { net, account, self, add, signed, state, agentNonce, agent } = s;
  await self('setMaxStrikes', [0n]);
  const expect = async (name, args, key = agent) => {
    const before = [await agentNonce(key), (await state()).strikes, await net.balance(shop) + await net.balance(other)];
    const events = await account.call('executeAsAgentChecked', args);
    assert.deepEqual([events[0], events[1]], [false, code(name)], name);
    assert.deepEqual([await agentNonce(key), (await state()).strikes, await net.balance(shop) + await net.balance(other)], [before[0] + 1n, before[1] + 1n, before[2]], name);
    assert.equal((await state()).reason, code(name));
    assert.equal(await account.call('lastViolationAt'), BigInt(net.now));
    // The same signature cannot add a second strike.
    await reverts(account.call('executeAsAgentChecked', args), 'BadSignature');
  };
  await add(10n, 25n);
  await expect('TARGET_NOT_ALLOWED', await signed(1n, { target: other }));
  await expect('OVER_LIMIT', await signed(0n));
  await expect('OVER_LIMIT', await signed(11n));
  await add(60n, 100n);
  await expect('OVER_LIMIT', await signed(51n)); // the wallet's own limit
  await add(10n, 25n);
  const paid = await account.call('executeAsAgentChecked', await signed(10n));
  assert.deepEqual([paid[0], paid[1]], [true, ethers.ZeroHash]);
  await account.call('executeAsAgentChecked', await signed(10n));
  await expect('OVER_PERIOD_LIMIT', await signed(6n));
  assert.equal((await state()).strikes, 5n);
  assert.equal((await state()).frozen, false);
});

test('a revoked, expired or old-epoch agent is refused and can never strike or freeze', async () => {
  const { net, account, self, add, signed, state, agentNonce, agent } = await setup();
  await self('setMaxStrikes', [1n]);
  const refused = async (error) => {
    for (const [value, target] of [[1n, shop], [11n, shop], [1n, other]]) await reverts(account.call('executeAsAgentChecked', await signed(value, { target })), error);
    assert.deepEqual([(await state()).strikes, (await state()).frozen, await agentNonce()], [0n, false, 0n]);
  };
  await add(10n, 25n, agent, net.now + 100);
  net.warp(100);
  await refused('AgentExpired');
  await add();
  await self('revokeSessionAgent', [agent.hash]);
  await refused('UnknownAgent');
  await add();
  await self('rotateKey', [keys().hash]);
  await reverts(account.call('executeAsAgentChecked', await signed(1n)), 'UnknownAgent');
});

test('the wallet cap and the payment slots are breaches too', async () => {
  const s = await setup({ limit: 50n, periodLimit: 60n });
  await s.add(10n, 100n);
  for (let i = 0; i < 6; i++) await s.checked(10n);
  assert.equal((await s.checked(1n))[1], code('OVER_PERIOD_LIMIT'));
  const many = await setup({ limit: 50n, periodLimit: 1000n });
  await many.add(1n, 100n);
  for (let i = 0; i < 32; i++) assert.equal((await many.checked(1n))[0], true);
  assert.equal((await many.checked(1n))[1], code('TOO_MANY_PAYMENTS'));
  await reverts(many.account.call('executeAsAgent', await many.signed(1n)), 'TooManyPayments');
});

test('nothing but a registered agent signature can create a strike', async () => {
  const { net, account, add, signed, state, agentNonce, agent } = await setup();
  await add();
  await reverts(account.call('executeAsAgentChecked', await signed(11n, { signer: keys() })), 'BadSignature');
  const unknown = keys();
  await reverts(account.call('executeAsAgentChecked', await signed(11n, { key: unknown })), 'UnknownAgent');
  const late = await signed(11n);
  net.warp(601);
  await reverts(account.call('executeAsAgentChecked', late), 'Expired');
  assert.deepEqual([(await state()).strikes, await agentNonce(agent)], [0n, 0n]);
});

test('the reverting executeAsAgent is unchanged and records nothing', async () => {
  const { account, add, signed, state, agentNonce } = await setup();
  await add();
  await reverts(account.call('executeAsAgent', await signed(11n)), 'OverLimit');
  await reverts(account.call('executeAsAgent', await signed(1n, { target: other })), 'NotAllowed');
  assert.deepEqual([(await state()).strikes, await agentNonce()], [0n, 0n]);
});

test('the third strike freezes the vault, which then pays nothing', async () => {
  const { net, account, execute, self, add, signed, checked, state, owner, agent } = await setup();
  const token = await net.deploy({ abi: mocks.abi, bytecode: '0x' + mocks.evm.bytecode.object });
  await self('setTokenLimits', [token.address, 5n, 0n]);
  await add();
  await checked(11n);
  await checked(11n);
  assert.equal((await state()).frozen, false);
  const third = await checked(11n);
  assert.deepEqual([third[0], (await state()).strikes, (await state()).frozen], [false, 3n, true]);
  await reverts(account.call('executeAsAgent', await signed(1n)), 'VaultFrozen');
  await reverts(account.call('executeAsAgentChecked', await signed(1n)), 'VaultFrozen');
  await reverts(execute(shop, '0x', 1n), 'VaultFrozen');
  const deadline = net.now + 600;
  const digest = await account.call('tokenDigest', [token.address, shop, 1n, await account.call('nonce'), deadline]);
  await reverts(account.call('executeTokenTransfer', [owner.publicKey, sign(owner, digest), token.address, shop, 1n, deadline]), 'VaultFrozen');
  assert.equal(await net.balance(shop), 0n);
  // Policy changes and incoming funds still work.
  await self('setLimits', [1n, 1n]);
  await self('revokeSessionAgent', [agent.hash]);
  await net.send(account.address, 5n);
  assert.equal(await net.balance(account.address), 1005n);
});

test('the guardian can still recover a frozen vault', async () => {
  const { net, ward, account, add, freeze } = await setup({ guardian: true });
  await add();
  await freeze();
  const next = keys().hash;
  const deadline = net.now + 600;
  await account.call('requestRotate', [ward.publicKey, sign(ward, await account.call('rotationDigest', [next, deadline])), next, deadline]);
  net.warp(3600);
  await account.call('executeRotate');
  assert.equal(await account.call('publicKeyHash'), next);
});

test('setMaxStrikes is owner only; zero records without freezing; lowering it can freeze at once', async () => {
  const { account, self, add, checked, state } = await setup();
  await reverts(account.call('setMaxStrikes', [1n]), 'OnlySelf');
  await reverts(self('setMaxStrikes', [1n], keys()), 'WrongKey');
  await self('setMaxStrikes', [0n]);
  await add();
  for (let i = 0; i < 4; i++) await checked(11n);
  assert.deepEqual([(await state()).strikes, (await state()).frozen], [4n, false]);
  await self('setMaxStrikes', [5n]);
  assert.equal((await state()).frozen, false);
  await self('setMaxStrikes', [4n]);
  assert.equal((await state()).frozen, true);
  await self('setMaxStrikes', [0n]);
  assert.equal((await state()).frozen, true);
});

for (const scheme of [0x71, 0x72]) {
  test(`unfreezing with 0x${scheme.toString(16)} clears the strikes once and cannot be replayed`, async () => {
    const { account, self, add, freeze, state, unfreezeArgs, checked } = await setup();
    if (scheme === 0x72) await self('setSlhDsaKey', [coldHex]);
    await add();
    await reverts(account.call('unfreezeVault', await unfreezeArgs(scheme)), 'NothingPending');
    await freeze();
    const args = await unfreezeArgs(scheme);
    await account.call('unfreezeVault', args);
    assert.deepEqual([(await state()).strikes, (await state()).frozen, await account.call('recoveryNonce')], [0n, false, 1n]);
    assert.equal((await checked(1n))[0], true);
    await freeze();
    await reverts(account.call('unfreezeVault', args), 'BadSignature');
  });
}

test('no agent key, stranger key, other scheme or cross-scheme signature unfreezes', async () => {
  const { net, account, self, add, freeze, state, unfreezeArgs, owner, agent } = await setup();
  await add();
  await freeze();
  await reverts(account.call('unfreezeVault', await unfreezeArgs(0x72)), 'NoSlhKey');
  await reverts(account.call('unfreezeVault', await unfreezeArgs(0x71, agent)), 'WrongKey');
  await reverts(account.call('unfreezeVault', await unfreezeArgs(0x71, keys())), 'WrongKey');
  const deadline = net.now + 600;
  for (const scheme of [0, 1, 0x70, 0x73, 255]) await reverts(account.call('unfreezeVault', [scheme, owner.publicKey, sign(owner, await account.call('unfreezeDigest', [scheme, deadline])), deadline]), 'BadPolicy');
  // Signed for 0x72, presented as 0x71.
  await reverts(account.call('unfreezeVault', [0x71, owner.publicKey, sign(owner, await account.call('unfreezeDigest', [0x72, deadline])), deadline]), 'BadSignature');
  await self('setSlhDsaKey', [coldHex]);
  await reverts(account.call('unfreezeVault', await unfreezeArgs(0x72, stranger)), 'WrongKey');
  const late = await unfreezeArgs(0x72);
  net.warp(601);
  await reverts(account.call('unfreezeVault', late), 'Expired');
  assert.equal((await state()).frozen, true);
});

test('each cold-key signature works for its own function only', async () => {
  const { net, account, self, add, freeze, requestArgs } = await setup();
  await self('setSlhDsaKey', [coldHex]);
  await add();
  await freeze();
  await account.call('requestUnfreeze', await requestArgs());
  const deadline = net.now + 600;
  const value = ethers.zeroPadValue('0x72', 32);
  const views = {
    unfreeze: ['unfreezeDigest', [0x72]], recover: ['slhRecoverDigest', [value]], rotate: ['slhRotateKeyDigest', [value]],
    strikes: ['slhMaxStrikesDigest', [value]], cancel: ['cancelUnfreezeDigest', []],
  };
  const calls = {
    unfreeze: (pk, sig) => account.call('unfreezeVault', [0x72, pk, sig, deadline]),
    recover: (pk, sig) => account.call('recoverOwnerKeyWithSlh', [pk, sig, value, deadline]),
    rotate: (pk, sig) => account.call('rotateSlhDsaKey', [pk, sig, value, deadline]),
    strikes: (pk, sig) => account.call('setMaxStrikesWithSlh', [pk, sig, BigInt(value), deadline]),
    cancel: (pk, sig) => account.call('cancelUnfreeze', [pk, sig, deadline]),
  };
  for (const [signedFor, [view, values]] of Object.entries(views)) {
    const sig = slhSign(cold, await account.call(view, [...values, deadline]));
    for (const [used, call] of Object.entries(calls)) if (used !== signedFor) await reverts(call(cold.publicKey, sig), 'BadSignature');
  }
  // The address is part of every digest, so another wallet with the same cold key does not accept them.
  const two = await net.deploy(compiled, [keys().hash, 1n, ethers.ZeroAddress, 0n, 0, ethers.ZeroHash, 0]);
  assert.notEqual(two.address, account.address);
  for (const [view, values] of Object.values(views)) assert.notEqual(await two.call(view, [...values, deadline]), await account.call(view, [...values, deadline]), view);
});

test('a recipient or token that calls back into the wallet is turned away', async () => {
  const { net, account, self, signed, execute, owner, agent, state, agentNonce } = await setup();
  const attacker = await net.deploy({ abi: reenter.abi, bytecode: '0x' + reenter.evm.bytecode.object });
  await self('setSlhDsaKey', [coldHex]);
  await self('addSessionAgent', [agent.hash, attacker.address, 10n, 25n, net.now + DAY]);
  await self('setTokenLimits', [attacker.address, 50n, 0n]);
  const deadline = net.now + 600;
  // A second agent payment and a breach, both properly signed for the moment of the callback.
  const later = async (method, value) => account.iface.encodeFunctionData(method, [agent.publicKey,
    sign(agent, await account.call('agentDigest', [agent.hash, attacker.address, value, 1n, deadline])), attacker.address, value, deadline]);
  const none = '0x';
  await attacker.call('arm', [account.address, [
    await later('executeAsAgentChecked', 11n),
    await later('executeAsAgentChecked', 1n),
    await later('executeAsAgent', 1n),
    account.iface.encodeFunctionData('execute', [none, none, shop, 1n, none, deadline]),
    account.iface.encodeFunctionData('executeTokenTransfer', [none, none, attacker.address, shop, 1n, deadline]),
    account.iface.encodeFunctionData('unfreezeVault', [0x71, none, none, deadline]),
    account.iface.encodeFunctionData('recoverOwnerKeyWithSlh', [none, none, ethers.ZeroHash, deadline]),
    account.iface.encodeFunctionData('rotateSlhDsaKey', [none, none, ethers.ZeroHash, deadline]),
  ]]);
  const paid = await account.call('executeAsAgentChecked', await signed(5n, { target: attacker.address }));
  assert.equal(paid[0], true);
  assert.deepEqual([await attacker.call('attempts'), await attacker.call('blocked'), (await state()).strikes, await agentNonce(), await net.balance(attacker.address)], [8n, 8n, 0n, 1n, 5n]);
  await execute(attacker.address, '0x', 1n);
  assert.equal(await attacker.call('blocked'), 16n);
  const at = net.now + 600;
  const digest = await account.call('tokenDigest', [attacker.address, shop, 1n, await account.call('nonce'), at]);
  await account.call('executeTokenTransfer', [owner.publicKey, sign(owner, digest), attacker.address, shop, 1n, at]);
  assert.equal(await attacker.call('blocked'), 24n);
  // The guard is released afterwards.
  assert.equal((await account.call('executeAsAgentChecked', await signed(1n, { target: attacker.address })))[0], true);
});

test('a frozen vault cannot be emptied by self-calls or by applying queued changes', async () => {
  const { net, account, self, add, freeze, execute, agent } = await setup();
  await self('setRecipient', [other, true]);
  await self('setLimits', [500n, 900n]);
  await add();
  await freeze();
  const before = await net.balance(account.address);
  net.warp(3600);
  await account.call('applyLimits');
  await reverts(execute(account.address, account.iface.encodeFunctionData('executeAsAgent', ['0x', '0x', shop, 1n, net.now + 1])), 'Reentrancy');
  await reverts(execute(shop, '0x', 1n), 'VaultFrozen');
  await reverts(execute(shop, account.iface.encodeFunctionData('setMaxStrikes', [0n]), 0n), 'CalldataNotAllowed');
  await self('revokeSessionAgent', [agent.hash]);
  assert.equal(await net.balance(account.address), before);
  assert.equal(await account.call('vaultFrozen'), true);
});

test('the web app and SDK build the digests the contract checks, and the web app can unfreeze', async () => {
  const { net, account } = await setup();
  const d = { account: account.address, chainId: 97 };
  const hash = keys().hash;
  assert.equal(sdk.unfreezeDigest({ ...d, recoveryNonce: 0, scheme: 0x72, deadline: 5 }), await account.call('unfreezeDigest', [0x72, 5]));
  assert.equal(ethers.hexlify(web.unfreezeDigest(account.address, 0, 0x72, 5)), await account.call('unfreezeDigest', [0x72, 5]));
  assert.equal(sdk.slhRecoverOwnerDigest({ ...d, recoveryNonce: 0, newOwnerKeyHash: hash, deadline: 5 }), await account.call('slhRecoverDigest', [hash, 5]));
  assert.equal(sdk.sessionAgentDigest({ ...d, agentKeyHash: hash, agentNonce: 0, target: shop, value: 2n, deadline: 5 }), await account.call('agentDigest', [hash, shop, 2n, 0, 5]));
  const seed = '33'.repeat(32);
  const mine = await net.deploy(compiled, [ethers.keccak256(web.safeKeys(seed).publicKey), 10n, ethers.ZeroAddress, 0n, 0, ethers.ZeroHash, 0]);
  const call = async (data) => {
    const deadline = net.now + 600;
    const digest = await mine.call('actionDigest', [mine.address, 0n, data, await mine.call('nonce'), deadline]);
    const { publicKey, secretKey } = web.safeKeys(seed);
    await mine.call('execute', [publicKey, sign({ secretKey }, digest), mine.address, 0n, data, deadline]);
  };
  await call(web.encodeSelfCall('setMaxStrikes', [1n]));
  const agent = keys();
  await call(web.encodeSelfCall('addSessionAgent', [agent.hash, shop, 1n, 1n, net.now + DAY]));
  const deadline = net.now + 600;
  await mine.call('executeAsAgentChecked', [agent.publicKey, sign(agent, await mine.call('agentDigest', [agent.hash, shop, 2n, 0n, deadline])), shop, 2n, deadline]);
  assert.equal(await mine.call('vaultFrozen'), true);
  const a = web.signUnfreeze(mine.address, { recoveryNonce: 0, now: net.now }, seed);
  await mine.call('unfreezeVault', [0x71, a.publicKey, a.signature, a.deadline]);
  assert.equal(await mine.call('vaultFrozen'), false);
  // The other v6 digests the panel shows for offline signing.
  const value = ethers.zeroPadValue('0x05', 32);
  for (const [mineDigest, sdkDigest, view, values] of [
    [web.requestUnfreezeDigest(mine.address, 1, 0, 5), sdk.requestUnfreezeDigest({ account: mine.address, chainId: 97, recoveryNonce: 1, requestNonce: 0, deadline: 5 }), 'requestUnfreezeDigest', []],
    [web.cancelUnfreezeDigest(mine.address, 1, 5), sdk.cancelUnfreezeDigest({ account: mine.address, chainId: 97, recoveryNonce: 1, deadline: 5 }), 'cancelUnfreezeDigest', []],
    [web.slhRotateKeyDigest(mine.address, 1, value, 5), sdk.slhRotateKeyDigest({ account: mine.address, chainId: 97, recoveryNonce: 1, newKey: value, deadline: 5 }), 'slhRotateKeyDigest', [value]],
    [web.slhMaxStrikesDigest(mine.address, 1, 4, 5), sdk.slhMaxStrikesDigest({ account: mine.address, chainId: 97, recoveryNonce: 1, maxStrikes: 4, deadline: 5 }), 'slhMaxStrikesDigest', [4n]],
  ]) {
    const chainDigest = await mine.call(view, [...values, 5]);
    assert.deepEqual([ethers.hexlify(mineDigest), sdkDigest], [chainDigest, chainDigest], view);
  }
});

test('the runtime fits the contract size limit', () => {
  assert.ok((compiled.runtime.length - 2) / 2 <= 24_576);
});

test('the relayer list names every published runtime, including the first v6', () => {
  const read = (path) => readFileSync(new URL(`../../../artifacts/${path}`, import.meta.url), 'utf8');
  const codes = JSON.parse(read('api-server/src/lib/account-code.ts').match(/ACCOUNT_CODE = (\{.*?\}) as const/)[1]);
  const runtime = (file, name) => ethers.keccak256(read(`post-quantum-agents/src/lib/onchain/${file}`).match(new RegExp(`const ${name} = '(0x[0-9a-f]+)'`))[1]);
  assert.deepEqual(Object.keys(codes), ['v7', 'v6', 'v6Initial', 'v5', 'v4', 'v3', 'v2', 'v1']);
  assert.equal(codes.v7, runtime('contract.ts', 'RUNTIME'));
  assert.equal(codes.v6, '0x085e7d1cbf73ef28eb99ed1c85e2c34db0a5d4fdd214e82a3283a20197c9f264');
  assert.equal(codes.v6, runtime('contract-v6.ts', 'RUNTIME_V6'));
  assert.equal(codes.v6Initial, '0xecb36d0282a593a2c731ee516346083ab715a5d80364898cd951ce8ddc679f38');
  assert.equal(codes.v6Initial, runtime('contract-v6-initial.ts', 'RUNTIME_V6_INITIAL'));
  assert.equal(codes.v5, '0x67246dbfa878ac8f972d45649fd5837fadcb7135c97ba6bd1e09fc5ac4c8d5ba');
  assert.equal(codes.v5, runtime('contract-v5.ts', 'RUNTIME_V5'));
});
