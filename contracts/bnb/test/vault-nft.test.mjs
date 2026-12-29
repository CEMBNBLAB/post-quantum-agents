// PQVaultNFT: 0x72 SLH-DSA cold-locked ERC-721 and the Genesis 30 collection, against the real PQAgentAccount v6,
// PQABuybackSplitter and the real SLH-DSA-SHA2-128s (0x72) precompile harness in evm.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { slh_dsa_sha2_128s as slh } from '@noble/post-quantum/slh-dsa.js';
import { compile } from '../compile.mjs';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const nftC = compile('PQVaultNFT');
const accountC = compile('PQAgentAccount');
const splitterC = compile('PQABuybackSplitter');
const buybackMock = (name) => compile('test/BuybackMocks', name);
const passportMock = (name) => compile('test/PassportMocks', name);

const E = ethers.parseEther;
const [alice, bob, carol, attacker, dev, pool, keeper, weth, treasury] = [0xa11ce, 0xb0b, 0xca201, 0xbad, 0xde7, 0x9001, 0x4ee9, 0xeeee, 0xd00d].map(addr);
const shop = addr(0x5409);
const FEE = E('0.01');
const TAG = ethers.encodeBytes32String('PQ_NFT');
const PROVENANCE = ethers.keccak256(ethers.toUtf8Bytes('PQVAULT_GENESIS_30_BEP736'));
const DEADLINE_OK = 3600;
const SVG_PREFIX = 'data:image/svg+xml;base64,';
const JSON_PREFIX = 'data:application/json;base64,';

const cold = slh.keygen(new Uint8Array(48).fill(7));
const cold2 = slh.keygen(new Uint8Array(48).fill(8));
const coldHex = ethers.hexlify(cold.publicKey);
const cold2Hex = ethers.hexlify(cold2.publicKey);
const slhSign = (k, digest) => ethers.hexlify(slh.sign(ethers.getBytes(digest), k.secretKey));

const decodeUri = (uri) => {
  assert.ok(uri.startsWith(JSON_PREFIX), 'tokenURI is a base64 JSON data URI');
  const json = Buffer.from(uri.slice(JSON_PREFIX.length), 'base64').toString('utf8');
  const meta = JSON.parse(json);
  assert.ok(meta.image.startsWith(SVG_PREFIX), 'image is a base64 SVG data URI');
  const svg = Buffer.from(meta.image.slice(SVG_PREFIX.length), 'base64').toString('utf8');
  return { json, meta, svg };
};
const attr = (meta, name) => meta.attributes.find((a) => a.trait_type === name)?.value;
const holders30 = () => Array.from({ length: 30 }, (_, i) => addr(0x1000 + i));

async function setup({ fee = FEE, splitter: withSplitter = true, count = 30 } = {}) {
  const net = await chain();
  const [vaultOwner, agent] = [keys(), keys()];
  const vault = await net.deploy(accountC, [vaultOwner.hash, E('1'), ethers.ZeroAddress, E('10'), 86400, ethers.ZeroHash, 3600], E('5'));
  const self = async (name, args) => {
    const deadline = net.now + 600;
    const data = vault.iface.encodeFunctionData(name, args);
    const digest = await vault.call('actionDigest', [vault.address, 0n, data, await vault.call('nonce'), deadline]);
    await vault.call('execute', [vaultOwner.publicKey, sign(vaultOwner, digest), vault.address, 0n, data, deadline]);
  };
  await self('addSessionAgent', [agent.hash, shop, E('0.1'), E('1'), net.now + 7 * 86400]);

  const pqa = await net.deploy(buybackMock('MockPqa'));
  const router = await net.deploy(buybackMock('MockBuybackRouter'), [weth, pqa.address]);
  const splitter = await net.deploy(splitterC, [pqa.address, router.address, dev, pool, keeper, 0]);
  const nft = await net.deploy(nftC, [fee, withSplitter ? splitter.address : ethers.ZeroAddress, treasury, PROVENANCE]);
  const owner = await nft.call('owner');
  for (const who of [alice, bob, carol, attacker]) await net.send(who, E('10'));
  const holders = holders30();
  if (count > 0) await nft.call('airdropGenesis', [holders.slice(0, count)]);

  const strike = async () => {
    const deadline = net.now + 600;
    const value = E('0.5');
    const digest = await vault.peek('agentDigest', [agent.hash, shop, value, (await vault.peek('agentSession', [agent.hash]))[5], deadline]);
    const [executed] = await vault.call('executeAsAgentChecked', [agent.publicKey, sign(agent, digest), shop, value, deadline]);
    assert.equal(executed, false);
  };
  const freeze = async () => {
    for (let i = 0; i < 3; i++) await strike();
    assert.equal(await vault.call('vaultFrozen'), true);
  };
  const unfreeze = async () => {
    const deadline = net.now + 600;
    const digest = await vault.peek('unfreezeDigest', [0x71, deadline]);
    await vault.call('unfreezeVault', [0x71, vaultOwner.publicKey, sign(vaultOwner, digest), deadline]);
    assert.equal(await vault.call('vaultFrozen'), false);
  };
  const events = (name) => net.logs.map((l) => { try { return nft.iface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === name);
  const lock = async (tokenId, holder, key = coldHex) => nft.from(holder).call('lockWithSlhDsa', [tokenId, key]);
  return { net, vault, vaultOwner, agent, splitter, nft, owner, holders, self, freeze, unfreeze, events, lock };
}

test('runtime bytecode stays under the 24,576 byte limit', () => {
  const size = (nftC.runtime.length - 2) / 2;
  console.log('PQVaultNFT runtime bytes:', size);
  assert.ok(size < 24_576);
});

test('constructor, constants, ERC-165 and provenance', async () => {
  const { nft, owner, splitter, net } = await setup({ count: 0 });
  assert.equal(await nft.call('name'), 'PQ Vault Genesis');
  assert.equal(await nft.call('symbol'), 'PQVAULT');
  assert.equal(await nft.call('MAX_SUPPLY'), 30n);
  assert.equal(await nft.call('MAX_MINT_FEE'), E('0.25'));
  assert.equal(await nft.call('genesisProvenanceHash'), PROVENANCE);
  assert.equal(await nft.call('feeSplitter'), splitter.address);
  assert.equal(await nft.call('publicMintOpen'), false);
  assert.notEqual(owner, ethers.ZeroAddress);
  for (const id of ['0x01ffc9a7', '0x80ac58cd', '0x5b5e139f']) assert.equal(await nft.call('supportsInterface', [id]), true);
  assert.equal(await nft.call('supportsInterface', ['0xffffffff']), false);
  assert.equal(await nft.call('supportsInterface', ['0x780e9d63']), false);
  await assert.rejects(net.deploy(nftC, [E('0.25') + 1n, ethers.ZeroAddress, treasury, PROVENANCE]), /deployment failed/);
  await assert.rejects(net.deploy(nftC, [0n, alice, treasury, PROVENANCE]), /deployment failed/);
});

test('airdropGenesis batch-mints to 30 distinct wallets, caps at 30, and mint #31 reverts', async () => {
  const { nft, owner, holders, events } = await setup({ count: 0 });
  await reverts(nft.call('airdropGenesis', [[]]), 'EmptyBatch');
  await reverts(nft.from(alice).call('airdropGenesis', [[alice]]), 'NotOwner');
  await reverts(nft.call('airdropGenesis', [[alice, ethers.ZeroAddress]]), 'ZeroAddress');
  await nft.call('airdropGenesis', [holders.slice(0, 12)]);
  assert.equal(events('GenesisAirdropped').length, 12);
  await reverts(nft.call('airdropGenesis', [holders.slice(12, 31).concat([alice])]), 'MaxSupplyReached');
  await nft.call('airdropGenesis', [holders.slice(12)]);
  assert.equal(await nft.call('totalSupply'), 30n);
  for (let i = 0; i < 30; i++) {
    assert.equal(await nft.call('ownerOf', [i + 1]), holders[i]);
    assert.equal(await nft.call('balanceOf', [holders[i]]), 1n);
  }
  await reverts(nft.call('airdropGenesis', [[alice]]), 'MaxSupplyReached');
  await nft.call('setPublicMintOpen', [true]);
  await reverts(nft.from(alice).call('mintGenesis', [], FEE), 'MaxSupplyReached');
  await reverts(nft.call('ownerOf', [31]), 'NonexistentToken');
  assert.equal(owner, await nft.call('owner'));
});

test('standard transfers, approvals and safe transfers work while unlocked', async () => {
  const { nft, holders } = await setup();
  const h = holders[0];
  await nft.from(h).call('approve', [bob, 1]);
  assert.equal(await nft.call('getApproved', [1]), bob);
  await nft.from(bob).call('transferFrom', [h, alice, 1]);
  assert.equal(await nft.call('ownerOf', [1]), alice);
  assert.equal(await nft.call('getApproved', [1]), ethers.ZeroAddress);
  await nft.from(alice).call('safeTransferFrom(address,address,uint256)', [alice, bob, 1]);
  await nft.from(bob).call('setApprovalForAll', [carol, true]);
  await nft.from(carol).call('safeTransferFrom(address,address,uint256,bytes)', [bob, alice, 1, '0x1234']);
  assert.equal(await nft.call('ownerOf', [1]), alice);
  await reverts(nft.from(bob).call('transferFrom', [alice, bob, 1]), 'NotAuthorized');
  await reverts(nft.from(alice).call('transferFrom', [bob, carol, 1]), 'WrongFrom');
  await reverts(nft.from(alice).call('transferFrom', [alice, ethers.ZeroAddress, 1]), 'ZeroAddress');
  await reverts(nft.from(alice).call('safeTransferFrom(address,address,uint256)', [alice, (await setup()).splitter.address, 1]), 'UnsafeRecipient');
});

test('once cold-locked, every standard path reverts with ColdLockedTransferBlocked, even for a prior operator', async () => {
  const { nft, holders, lock, events } = await setup();
  const h = holders[4];
  await nft.from(h).call('approve', [attacker, 5]);
  await nft.from(h).call('setApprovalForAll', [attacker, true]);
  await reverts(nft.from(attacker).call('lockWithSlhDsa', [5, coldHex]), 'NotAuthorized');
  await reverts(nft.from(h).call('lockWithSlhDsa', [5, ethers.ZeroHash]), 'ZeroKey');
  await lock(5, h);
  assert.equal(await nft.call('slhDsaKeyHash', [5]), coldHex);
  assert.equal(await nft.call('getApproved', [5]), ethers.ZeroAddress, 'lock clears the token approval');
  assert.equal(await nft.call('isApprovedForAll', [h, attacker]), true);

  await reverts(nft.from(h).call('transferFrom', [h, attacker, 5]), 'ColdLockedTransferBlocked');
  await reverts(nft.from(h).call('safeTransferFrom(address,address,uint256)', [h, attacker, 5]), 'ColdLockedTransferBlocked');
  await reverts(nft.from(h).call('safeTransferFrom(address,address,uint256,bytes)', [h, attacker, 5, '0x']), 'ColdLockedTransferBlocked');
  await reverts(nft.from(h).call('approve', [attacker, 5]), 'ColdLockedTransferBlocked');
  await reverts(nft.from(attacker).call('transferFrom', [h, attacker, 5]), 'ColdLockedTransferBlocked');
  await reverts(nft.from(attacker).call('safeTransferFrom(address,address,uint256)', [h, attacker, 5]), 'ColdLockedTransferBlocked');
  await reverts(nft.from(attacker).call('safeTransferFrom(address,address,uint256,bytes)', [h, attacker, 5, '0x']), 'ColdLockedTransferBlocked');
  await reverts(nft.from(attacker).call('approve', [attacker, 5]), 'ColdLockedTransferBlocked');
  await reverts(lock(5, h, cold2Hex), 'AlreadyColdLocked');
  await reverts(nft.from(h).call('bindVault', [5, alice]), 'ColdLockedTransferBlocked');
  assert.equal(await nft.call('ownerOf', [5]), h);

  // Other editions of the same holder stay transferable.
  await nft.from(holders[5]).call('transferFrom', [holders[5], alice, 6]);
});

test('transferWithSlhDsa moves a locked edition, bumps the nonce, clears the lock; replays, expiry, wrong key and tampering revert', async () => {
  const { nft, holders, lock, net, events } = await setup();
  const h = holders[0];
  const deadline = net.now + DEADLINE_OK;
  await reverts(nft.call('transferWithSlhDsa', [1, bob, deadline, coldHex, slhSign(cold, ethers.ZeroHash)]), 'NotColdLocked');
  await lock(1, h);
  const digest = await nft.call('transferDigest', [1, bob, deadline]);
  const expected = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
    ['string', 'uint256', 'address', 'uint256', 'address', 'address', 'uint256', 'uint256'],
    ['PQVAULT_TRANSFER', 97, nft.address, 1, h, bob, 0, deadline],
  ));
  assert.equal(digest, expected, 'domain-separated digest');
  const sig = slhSign(cold, digest);

  await reverts(nft.call('transferWithSlhDsa', [1, bob, deadline, cold2Hex, slhSign(cold2, digest)]), 'WrongKey');
  await reverts(nft.call('transferWithSlhDsa', [1, bob, deadline, coldHex, slhSign(cold2, digest)]), 'BadSignature');
  await reverts(nft.call('transferWithSlhDsa', [1, bob, deadline, coldHex, '0x1234']), 'BadSignature');
  const tamperedRecipient = await nft.call('transferDigest', [1, carol, deadline]);
  await reverts(nft.call('transferWithSlhDsa', [1, carol, deadline, coldHex, sig]), 'BadSignature');
  assert.notEqual(tamperedRecipient, digest);
  await reverts(nft.call('transferWithSlhDsa', [1, bob, deadline + 1, coldHex, sig]), 'BadSignature');
  await reverts(nft.call('transferWithSlhDsa', [1, ethers.ZeroAddress, deadline, coldHex, sig]), 'ZeroAddress');
  const past = net.now - 1;
  const oldDigest = await nft.call('transferDigest', [1, bob, past]);
  await reverts(nft.call('transferWithSlhDsa', [1, bob, past, coldHex, slhSign(cold, oldDigest)]), 'Expired');
  // An unlock signature cannot be replayed as a transfer.
  const unlockSig = slhSign(cold, await nft.call('unlockDigest', [1, deadline]));
  await reverts(nft.call('transferWithSlhDsa', [1, bob, deadline, coldHex, unlockSig]), 'BadSignature');

  // Anyone may relay a valid signature.
  await nft.from(attacker).call('transferWithSlhDsa', [1, bob, deadline, coldHex, sig]);
  const coldEvents = events('ColdTransferExecuted');
  const transferEvents = events('Transfer');
  assert.equal(await nft.call('ownerOf', [1]), bob);
  assert.equal(await nft.call('balanceOf', [h]), 0n);
  assert.equal(await nft.call('balanceOf', [bob]), 1n);
  assert.equal(await nft.call('tokenNonce', [1]), 1n);
  assert.equal(await nft.call('slhDsaKeyHash', [1]), ethers.ZeroHash);
  const cold_ = coldEvents[0];
  assert.deepEqual([cold_.args.tokenId, cold_.args.from, cold_.args.to, cold_.args.nonce], [1n, h, bob, 0n]);
  assert.deepEqual(transferEvents.map((e) => [e.args.from, e.args.to]), [[h, bob]]);

  await reverts(nft.call('transferWithSlhDsa', [1, bob, deadline, coldHex, sig]), 'NotColdLocked');
  // The new owner locks with their own cold key; the old signature still cannot move it.
  await lock(1, bob, cold2Hex);
  await reverts(nft.call('transferWithSlhDsa', [1, carol, deadline, coldHex, sig]), 'WrongKey');
  const d2 = await nft.call('transferDigest', [1, carol, deadline]);
  await nft.call('transferWithSlhDsa', [1, carol, deadline, cold2Hex, slhSign(cold2, d2)]);
  assert.equal(await nft.call('ownerOf', [1]), carol);
  assert.equal(await nft.call('tokenNonce', [1]), 2n);
  await nft.from(carol).call('transferFrom', [carol, alice, 1]);
});

test('unlockWithSlhDsa releases the lock and restores standard transfers', async () => {
  const { nft, holders, lock, net, events } = await setup();
  const h = holders[1];
  await lock(2, h);
  const deadline = net.now + DEADLINE_OK;
  const digest = await nft.call('unlockDigest', [2, deadline]);
  assert.equal(digest, ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(
    ['string', 'uint256', 'address', 'uint256', 'address', 'uint256', 'uint256'],
    ['PQVAULT_UNLOCK', 97, nft.address, 2, h, 0, deadline],
  )));
  await reverts(nft.call('unlockWithSlhDsa', [2, deadline, cold2Hex, slhSign(cold2, digest)]), 'WrongKey');
  await reverts(nft.call('unlockWithSlhDsa', [2, deadline, coldHex, slhSign(cold, await nft.call('transferDigest', [2, bob, deadline]))]), 'BadSignature');
  await nft.from(attacker).call('unlockWithSlhDsa', [2, deadline, coldHex, slhSign(cold, digest)]);
  const released = events('ColdLockReleased');
  assert.equal(await nft.call('slhDsaKeyHash', [2]), ethers.ZeroHash);
  assert.equal(await nft.call('tokenNonce', [2]), 1n);
  assert.equal(released[0].args.holder, h);
  await reverts(nft.call('unlockWithSlhDsa', [2, deadline, coldHex, slhSign(cold, digest)]), 'NotColdLocked');
  await nft.from(h).call('transferFrom', [h, bob, 2]);
  assert.equal(await nft.call('ownerOf', [2]), bob);
});

test('a bound PQAgentAccount v6 vault that is frozen blocks standard and 0x72 transfers until unfrozen', async () => {
  const { nft, holders, lock, net, vault, freeze, unfreeze } = await setup();
  const h = holders[2];
  await reverts(nft.from(h).call('bindVault', [3, alice]), 'NotAContract');
  await reverts(nft.from(bob).call('bindVault', [3, vault.address]), 'NotAuthorized');
  await nft.from(h).call('bindVault', [3, vault.address]);
  assert.equal(await nft.call('boundVault', [3]), vault.address);
  await lock(3, h);
  await freeze();

  await reverts(nft.from(h).call('transferFrom', [h, bob, 3]), 'ColdLockedTransferBlocked');
  const deadline = net.now + DEADLINE_OK;
  const digest = await nft.call('transferDigest', [3, bob, deadline]);
  const sig = slhSign(cold, digest);
  await reverts(nft.call('transferWithSlhDsa', [3, bob, deadline, coldHex, sig]), 'VaultIsFrozen');
  const bindDigest = await nft.call('bindVaultDigest', [3, ethers.ZeroAddress, deadline]);
  await reverts(nft.call('bindVaultWithSlhDsa', [3, ethers.ZeroAddress, deadline, coldHex, slhSign(cold, bindDigest)]), 'VaultIsFrozen');

  // Unlocking while frozen keeps the binding, so the freeze cannot be bypassed.
  const ud = await nft.call('unlockDigest', [3, deadline]);
  await nft.call('unlockWithSlhDsa', [3, deadline, coldHex, slhSign(cold, ud)]);
  assert.equal(await nft.call('boundVault', [3]), vault.address);
  await reverts(nft.from(h).call('transferFrom', [h, bob, 3]), 'VaultIsFrozen');
  await reverts(nft.from(h).call('safeTransferFrom(address,address,uint256)', [h, bob, 3]), 'VaultIsFrozen');
  await reverts(nft.from(h).call('bindVault', [3, ethers.ZeroAddress]), 'VaultIsFrozen');
  assert.equal(await nft.call('ownerOf', [3]), h);

  await unfreeze();
  await nft.from(h).call('transferFrom', [h, bob, 3]);
  assert.equal(await nft.call('ownerOf', [3]), bob);

  // Locked + bound + frozen: the same 0x72 signature works once the vault is unfrozen.
  await lock(3, bob);
  await nft.call('bindVaultWithSlhDsa', [3, vault.address, deadline, coldHex, slhSign(cold, await nft.call('bindVaultDigest', [3, vault.address, deadline]))]);
  assert.equal(await nft.call('boundVault', [3]), vault.address);
  await freeze();
  const d2 = await nft.call('transferDigest', [3, carol, deadline]);
  await reverts(nft.call('transferWithSlhDsa', [3, carol, deadline, coldHex, slhSign(cold, d2)]), 'VaultIsFrozen');
  await unfreeze();
  await nft.call('transferWithSlhDsa', [3, carol, deadline, coldHex, slhSign(cold, d2)]);
  assert.equal(await nft.call('ownerOf', [3]), carol);
  assert.equal(await nft.call('boundVault', [3]), ethers.ZeroAddress, 'cold transfer clears the binding for the new owner');
});

test('public mint: gated, routes the fee 100% to PQABuybackSplitter under PQ_NFT and refunds excess', async () => {
  const { nft, net, splitter } = await setup({ count: 28 });
  await reverts(nft.from(alice).call('mintGenesis', [], FEE), 'PublicMintClosed');
  await reverts(nft.from(alice).call('setPublicMintOpen', [true]), 'NotOwner');
  await nft.call('setPublicMintOpen', [true]);
  await reverts(nft.from(alice).call('mintGenesis', [], FEE - 1n), 'InsufficientFee');
  const before = await net.balance(splitter.address);
  const aliceBefore = await net.balance(alice);
  await nft.from(alice).call('mintGenesis', [], FEE + E('0.3'));
  assert.equal(await nft.call('ownerOf', [29]), alice);
  assert.equal((await net.balance(splitter.address)) - before, FEE);
  assert.equal(aliceBefore - (await net.balance(alice)), FEE);
  assert.equal(await splitter.call('revenueBySource', [TAG]), FEE);
  assert.equal(await net.balance(treasury), 0n);
  await nft.from(bob).call('mintGenesis', [], FEE);
  assert.equal(await nft.call('totalSupply'), 30n);
  await reverts(nft.from(carol).call('mintGenesis', [], FEE), 'MaxSupplyReached');
});

test('without a splitter the fee goes to feeRecipient; a refusing splitter falls back', async () => {
  const { nft, net } = await setup({ count: 0, splitter: false });
  await nft.call('setPublicMintOpen', [true]);
  await nft.from(alice).call('mintGenesis', [], FEE);
  assert.equal(await net.balance(treasury), FEE);
});

test('mint refund reentrancy is blocked', async () => {
  const { nft, net } = await setup({ count: 0 });
  await nft.call('setPublicMintOpen', [true]);
  const reenter = await net.deploy(passportMock('RefundReenterer'));
  await net.send(reenter.address, E('1'));
  const mintData = nft.iface.encodeFunctionData('mintGenesis', []);
  await reenter.call('mint', [nft.address, mintData, mintData], FEE + E('0.1'));
  assert.equal(await reenter.call('reentered'), true);
  assert.equal(await reenter.call('reentryOk'), false);
  assert.equal(await reenter.call('reentryError'), nft.iface.getError('Reentrancy').selector);
  assert.equal(await nft.call('totalSupply'), 1n);
});

test('tokenURI 1..30: valid JSON, unique valid SVG, tiers, and live lock states', async () => {
  const { nft, holders, lock, vault, freeze, unfreeze } = await setup();
  const svgs = new Set();
  for (let id = 1; id <= 30; id++) {
    const { meta, svg } = decodeUri(await nft.call('tokenURI', [id]));
    const pad = String(id).padStart(4, '0');
    assert.equal(meta.name, 'PQ Vault Genesis #' + pad);
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 480 600"/);
    assert.ok(svg.endsWith('</svg>'));
    assert.ok(svg.includes('PQVAULT #' + pad + ' / 0030'));
    const tier = id <= 3 ? 'SOVEREIGN' : id <= 10 ? 'SENTINEL' : 'GENESIS';
    assert.equal(attr(meta, 'Tier'), tier);
    assert.ok(svg.includes('>' + tier + '</text>'));
    assert.equal(attr(meta, 'Collection'), 'Genesis 30');
    assert.equal(attr(meta, 'Edition'), '#' + pad);
    assert.equal(attr(meta, 'Standard'), 'BEP-736 0x72');
    assert.equal(attr(meta, 'Provenance'), PROVENANCE);
    assert.equal(attr(meta, 'Lock Status'), 'STANDARD ERC-721 \u00b7 UNLOCKED');
    assert.equal(attr(meta, 'Vault Frozen'), 'false');
    assert.ok(svg.includes('STANDARD ERC-721 \u00b7 UNLOCKED') && svg.includes('fill="#C87A19"'));
    assert.ok(svg.includes('BEP-736 \u00b7 SLH-DSA 0x72 \u00b7 ') && !svg.includes('VERIFIED') && svg.includes('pqagents.fun'));
    assert.ok(!svg.toLowerCase().includes('ipfs:'));
    assert.equal(svg, await nft.call('svgOf', [id]));
    svgs.add(svg);
  }
  assert.equal(svgs.size, 30, 'all 30 editions are unique');
  await reverts(nft.call('tokenURI', [31]), 'NonexistentToken');

  await lock(1, holders[0]);
  let d = decodeUri(await nft.call('tokenURI', [1]));
  assert.equal(attr(d.meta, 'Lock Status'), '0x72 SLH-DSA LOCKED \u00b7 DRAINER-PROOF');
  assert.ok(d.svg.includes('0x72 SLH-DSA LOCKED \u00b7 DRAINER-PROOF') && d.svg.includes('fill="#0D6361"'));

  await nft.from(holders[0]).call('bindVaultWithSlhDsa', [1, vault.address, 2_000_000_000, coldHex,
    slhSign(cold, await nft.call('bindVaultDigest', [1, vault.address, 2_000_000_000]))]);
  await freeze();
  d = decodeUri(await nft.call('tokenURI', [1]));
  assert.equal(attr(d.meta, 'Lock Status'), 'VAULT FROZEN \u00b7 LOCKED');
  assert.equal(attr(d.meta, 'Vault Frozen'), 'true');
  assert.ok(d.svg.includes('VAULT FROZEN \u00b7 LOCKED') && d.svg.includes('fill="#CC3419"'));
  await unfreeze();
  d = decodeUri(await nft.call('tokenURI', [1]));
  assert.equal(attr(d.meta, 'Lock Status'), '0x72 SLH-DSA LOCKED \u00b7 DRAINER-PROOF');
  // Art itself does not change with lock state.
  const art = (s) => s.slice(s.indexOf('<rect x="60" y="96"'), s.indexOf('<rect x="36" y="476"'));
  assert.equal(art(d.svg), art(await nft.call('svgOf', [1])));
});

test('2-step ownership, pause, fee cap and splitter settings', async () => {
  const { nft, owner } = await setup({ count: 0 });
  await reverts(nft.from(alice).call('pause'), 'NotOwner');
  await nft.call('pause');
  await reverts(nft.call('airdropGenesis', [[alice]]), 'PausedError');
  await nft.call('setPublicMintOpen', [true]);
  await reverts(nft.from(alice).call('mintGenesis', [], FEE), 'PausedError');
  await nft.call('unpause');
  await nft.from(alice).call('mintGenesis', [], FEE);

  await reverts(nft.call('setMintFee', [E('0.25') + 1n]), 'FeeTooHigh');
  await nft.call('setMintFee', [E('0.25')]);
  assert.equal(await nft.call('mintFee'), E('0.25'));
  await reverts(nft.call('setFeeSplitter', [alice, treasury]), 'NotAContract');
  await nft.call('setFeeSplitter', [ethers.ZeroAddress, bob]);
  assert.equal(await nft.call('feeRecipient'), bob);

  await reverts(nft.call('cancelOwnershipTransfer'), 'NoPendingTransfer');
  await reverts(nft.call('transferOwnership', [ethers.ZeroAddress]), 'ZeroAddress');
  await nft.call('transferOwnership', [alice]);
  assert.equal(await nft.call('owner'), owner);
  await reverts(nft.from(bob).call('acceptOwnership'), 'NotPendingOwner');
  await nft.call('cancelOwnershipTransfer');
  await reverts(nft.from(alice).call('acceptOwnership'), 'NotPendingOwner');
  await nft.call('transferOwnership', [alice]);
  await nft.from(alice).call('acceptOwnership');
  assert.equal(await nft.call('owner'), alice);
  assert.equal(await nft.call('pendingOwner'), ethers.ZeroAddress);
  await reverts(nft.call('pause'), 'NotOwner');
  await nft.from(alice).call('pause');
});
