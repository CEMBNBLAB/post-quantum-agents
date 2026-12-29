// PQAgentPassport: soulbound, 100% on-chain dynamic SVG passports, against the real PQAgentAccount v6 and PQABuybackSplitter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const passportC = compile('PQAgentPassport');
const accountC = compile('PQAgentAccount');
const splitterC = compile('PQABuybackSplitter');
const mock = (name) => compile('test/PassportMocks', name);
const buybackMock = (name) => compile('test/BuybackMocks', name);
const [ownerVaultC, emptyC, reenterC, refusingC] = ['MockOwnerVault', 'MockEmpty', 'RefundReenterer', 'RefusingReceiver'].map(mock);

const E = ethers.parseEther;
const [alice, bob, carol, dev, pool, keeper, weth, treasury] = [0xa11ce, 0xb0b, 0xca201, 0xde7, 0x9001, 0x4ee9, 0xeeee, 0xd00d].map(addr);
const shop = addr(0x5409);
const FEE = E('0.005');
const TAG = ethers.encodeBytes32String('PQ_NFT');
const SVG_PREFIX = 'data:image/svg+xml;base64,';
const JSON_PREFIX = 'data:application/json;base64,';

const decodeUri = (uri) => {
  assert.ok(uri.startsWith(JSON_PREFIX), 'tokenURI is a base64 JSON data URI');
  const json = Buffer.from(uri.slice(JSON_PREFIX.length), 'base64').toString('utf8');
  const meta = JSON.parse(json);
  assert.ok(meta.image.startsWith(SVG_PREFIX), 'image is a base64 SVG data URI');
  const svg = Buffer.from(meta.image.slice(SVG_PREFIX.length), 'base64').toString('utf8');
  return { json, meta, svg };
};
const attr = (meta, name) => meta.attributes.find((a) => a.trait_type === name)?.value;

async function setup({ fee = FEE, splitter: withSplitter = true } = {}) {
  const net = await chain();
  const [vaultOwner, agent, agent2] = [keys(), keys(), keys()];
  const vault = await net.deploy(accountC, [vaultOwner.hash, E('1'), ethers.ZeroAddress, E('10'), 86400, ethers.ZeroHash, 3600], E('5'));
  const self = async (name, args) => {
    const deadline = net.now + 600;
    const data = vault.iface.encodeFunctionData(name, args);
    const digest = await vault.call('actionDigest', [vault.address, 0n, data, await vault.call('nonce'), deadline]);
    await vault.call('execute', [vaultOwner.publicKey, sign(vaultOwner, digest), vault.address, 0n, data, deadline]);
  };
  await self('addSessionAgent', [agent.hash, shop, E('0.1'), E('1'), net.now + 7 * 86400]);
  await self('addSessionAgent', [agent2.hash, shop, E('0.1'), E('1'), net.now + 7 * 86400]);

  const pqa = await net.deploy(buybackMock('MockPqa'));
  const router = await net.deploy(buybackMock('MockBuybackRouter'), [weth, pqa.address]);
  const splitter = await net.deploy(splitterC, [pqa.address, router.address, dev, pool, keeper, 0]);
  const passport = await net.deploy(passportC, [fee, withSplitter ? splitter.address : ethers.ZeroAddress, treasury]);
  for (const who of [alice, bob, carol]) await net.send(who, E('10'));
  const owner = await passport.call('owner');

  const strike = async (who = agent) => {
    const deadline = net.now + 600;
    const value = E('0.5'); // over the agent's per-payment limit: a policy strike
    const digest = await vault.peek('agentDigest', [who.hash, shop, value, (await vault.peek('agentSession', [who.hash]))[5], deadline]);
    const [executed] = await vault.call('executeAsAgentChecked', [who.publicKey, sign(who, digest), shop, value, deadline]);
    assert.equal(executed, false);
  };
  const unfreeze = async () => {
    const deadline = net.now + 600;
    const digest = await vault.peek('unfreezeDigest', [0x71, deadline]);
    await vault.call('unfreezeVault', [0x71, vaultOwner.publicKey, sign(vaultOwner, digest), deadline]);
  };
  const events = (name) => net.logs.map((l) => { try { return passport.iface.parseLog(l); } catch { return null; } }).filter((e) => e?.name === name);
  return { net, vaultOwner, agent, agent2, vault, self, splitter, passport, owner, strike, unfreeze, events };
}

test('constructor: fee cap, splitter must be a contract, owner set', async () => {
  const { passport, owner, splitter, net } = await setup();
  assert.deepEqual([await passport.call('mintFee'), await passport.call('feeSplitter'), await passport.call('feeRecipient')], [FEE, splitter.address, treasury]);
  assert.equal(await passport.call('MAX_MINT_FEE'), E('0.25'));
  assert.notEqual(owner, ethers.ZeroAddress);
  await assert.rejects(net.deploy(passportC, [E('0.25') + 1n, ethers.ZeroAddress, treasury]), /deployment failed/);
  await net.deploy(passportC, [E('0.25'), ethers.ZeroAddress, treasury]);
  await assert.rejects(net.deploy(passportC, [0n, alice, treasury]), /deployment failed/);
  assert.equal((passportC.runtime.length - 2) / 2 < 24_576, true);
});

test('runtime bytecode stays under the 24,576 byte limit', () => {
  const size = (passportC.runtime.length - 2) / 2;
  console.log('PQAgentPassport runtime bytes:', size);
  assert.ok(size < 24_576);
});

test('mint binds (vault, agent) 1-to-1 and emits Transfer + PassportMinted', async () => {
  const { passport, vault, agent, events, owner } = await setup();
  const id = await passport.call('mintPassport', [vault.address, agent.hash, 'Scout Agent-01'], FEE);
  assert.equal(id, 1n);
  const transfer = events('Transfer')[0];
  assert.deepEqual([transfer.args.from, transfer.args.to, transfer.args.tokenId], [ethers.ZeroAddress, owner, 1n]);
  const minted = events('PassportMinted')[0];
  assert.deepEqual([minted.args.tokenId, minted.args.vault, minted.args.agentKeyHash, minted.args.label], [1n, vault.address, agent.hash, 'Scout Agent-01']);
  assert.equal(await passport.call('ownerOf', [1n]), await passport.call('owner'));
  assert.equal(await passport.call('passportOf', [vault.address, agent.hash]), 1n);
  const [v, k, label] = await passport.call('passportInfo', [1n]);
  assert.deepEqual([v, k, label], [vault.address, agent.hash, 'Scout Agent-01']);
  await reverts(passport.call('mintPassport', [vault.address, agent.hash, 'Again'], FEE), 'PassportExists');
});

test('the vault owner key itself can hold a passport, and a second agent gets its own', async () => {
  const { passport, vault, vaultOwner, agent2 } = await setup();
  await passport.call('mintPassport', [vault.address, vaultOwner.hash, 'Vault.Owner'], FEE);
  await passport.call('mintPassport', [vault.address, agent2.hash, 'agent_2'], FEE);
  assert.equal(await passport.call('totalMinted'), 2n);
});

test('mint rejects bad vaults, zero key, unknown agents and bad labels', async () => {
  const { passport, vault, agent, net } = await setup();
  const unknown = keys();
  await reverts(passport.call('mintPassport', [alice, agent.hash, 'x'], FEE), 'NotAContract');
  await reverts(passport.call('mintPassport', [vault.address, ethers.ZeroHash, 'x'], FEE), 'ZeroKeyHash');
  await reverts(passport.call('mintPassport', [vault.address, unknown.hash, 'x'], FEE), 'UnknownAgent');
  for (const label of ['', 'a'.repeat(33), '<script>', 'a"b', 'a&b', "a'b", 'a>b', 'a/b', 'caf\u00e9', 'tab\there', 'emoji\u{1F600}']) {
    await reverts(passport.call('mintPassport', [vault.address, agent.hash, label], FEE), 'BadLabel');
  }
  await passport.call('mintPassport', [vault.address, agent.hash, 'A'.repeat(32)], FEE);
  const empty = await net.deploy(emptyC);
  await reverts(passport.call('mintPassport', [empty.address, agent.hash, 'x'], FEE), 'UnknownAgent');
});

test('mint authorization: owner, approved minter, vault itself, vault owner(); strangers rejected', async () => {
  const { passport, vault, agent, agent2, net } = await setup();
  await reverts(passport.from(alice).call('mintPassport', [vault.address, agent.hash, 'x'], FEE), 'NotAuthorized');
  await passport.call('setMinter', [alice, true]);
  await passport.from(alice).call('mintPassport', [vault.address, agent.hash, 'by minter'], FEE);
  await passport.call('setMinter', [alice, false]);
  await reverts(passport.from(alice).call('mintPassport', [vault.address, agent2.hash, 'x'], FEE), 'NotAuthorized');
  await passport.from(vault.address).call('mintPassport', [vault.address, agent2.hash, 'by vault'], FEE);

  const owned = await net.deploy(ownerVaultC, [bob, agent.hash]);
  await reverts(passport.from(alice).call('mintPassport', [owned.address, agent.hash, 'x'], FEE), 'NotAuthorized');
  await passport.from(bob).call('mintPassport', [owned.address, agent.hash, 'vault owner'], FEE);
  await reverts(passport.from(alice).call('setMinter', [alice, true]), 'NotOwner');
});

test('tokenURI decodes to JSON and a valid on-chain SVG showing the clean state', async () => {
  const { passport, vault, agent } = await setup();
  await passport.call('mintPassport', [vault.address, agent.hash, 'Scout Agent-01'], FEE);
  const { meta, svg, json } = decodeUri(await passport.peek('tokenURI', [1n]));
  assert.equal(meta.name, 'PQ Agent Passport #0001');
  assert.match(svg, /^<svg [^>]*viewBox="0 0 600 360"/);
  assert.ok(svg.endsWith('</svg>'));
  assert.ok(svg.includes('>Scout Agent-01<'));
  assert.ok(svg.includes('BEP-736 0x71 ML-DSA-65'));
  assert.ok(svg.includes('ACTIVE \u00b7 CLEAN'));
  assert.ok(svg.includes('#0D6361'));
  assert.ok(svg.includes('#320C1A') && svg.includes('#FAF0F2') && svg.includes('#F4AEBE'));
  assert.ok(svg.includes('STRIKES: 0 / 3'));
  assert.ok(svg.includes('#0001'));
  const short = (h) => h.slice(0, 6) + '...' + h.slice(-4);
  assert.ok(svg.includes(short(agent.hash)));
  assert.ok(svg.includes(short(vault.address.toLowerCase())));
  assert.ok(!/ipfs|https?:\/\/(?!www\.w3\.org)/.test(json));
  assert.equal(attr(meta, 'Standard'), 'BEP-736 0x71');
  assert.equal(attr(meta, 'Status'), 'ACTIVE \u00b7 CLEAN');
  assert.equal(attr(meta, 'Vault Frozen'), 'false');
  assert.equal(attr(meta, 'Strikes'), 0);
  assert.equal(attr(meta, 'Max Strikes'), 3);
  assert.equal(attr(meta, 'Vault'), vault.address.toLowerCase());
  assert.equal(attr(meta, 'Key Hash'), agent.hash);
  assert.equal(await passport.peek('svgOf', [1n]), svg);
  await reverts(passport.peek('tokenURI', [2n]), 'NonexistentToken');
});

test('live state: a strike turns the passport to WARNING, the breaker to FROZEN, unfreeze back, with no NFT transaction', async () => {
  const { passport, vault, agent, strike, unfreeze } = await setup();
  await passport.call('mintPassport', [vault.address, agent.hash, 'Scout'], FEE);
  const read = async () => decodeUri(await passport.peek('tokenURI', [1n]));

  await strike();
  assert.equal(await vault.call('strikeCount'), 1n);
  let r = await read();
  assert.ok(r.svg.includes('ACTIVE \u00b7 WARNING') && r.svg.includes('#C87A19') && r.svg.includes('STRIKES: 1 / 3'));
  assert.equal(attr(r.meta, 'Status'), 'ACTIVE \u00b7 WARNING');
  assert.equal(attr(r.meta, 'Strikes'), 1);

  await strike();
  await strike();
  assert.equal(await vault.call('vaultFrozen'), true);
  r = await read();
  assert.ok(r.svg.includes('CIRCUIT BREAKER FROZEN') && r.svg.includes('#CC3419') && r.svg.includes('STRIKES: 3 / 3'));
  assert.equal(attr(r.meta, 'Vault Frozen'), 'true');

  await unfreeze();
  assert.equal(await vault.call('vaultFrozen'), false);
  r = await read();
  assert.ok(r.svg.includes('ACTIVE \u00b7 CLEAN') && r.svg.includes('#0D6361') && r.svg.includes('STRIKES: 0 / 3'));
});

test('a revoked agent key is shown as revoked', async () => {
  const { passport, vault, agent, self } = await setup();
  await passport.call('mintPassport', [vault.address, agent.hash, 'Scout'], FEE);
  await self('revokeSessionAgent', [agent.hash]);
  const { svg, meta } = decodeUri(await passport.peek('tokenURI', [1n]));
  assert.ok(svg.includes('AGENT REVOKED') && svg.includes('KEY REVOKED') && svg.includes('#C87A19'));
  assert.equal(attr(meta, 'Agent Active'), 'false');
});

test('tokenURI never bricks on a vault without the optional getters', async () => {
  const { passport, agent, net } = await setup();
  const owned = await net.deploy(ownerVaultC, [bob, agent.hash]);
  await passport.from(bob).call('mintPassport', [owned.address, agent.hash, 'minimal'], FEE);
  const { svg } = decodeUri(await passport.peek('tokenURI', [1n]));
  assert.ok(svg.includes('ACTIVE \u00b7 CLEAN') && svg.includes('STRIKES: 0 / 0'));
});

test('soulbound: transfers and approvals revert; burn by holder works and frees the pair', async () => {
  const { passport, vault, agent, owner } = await setup();
  await passport.call('mintPassport', [vault.address, agent.hash, 'Scout'], FEE);
  await reverts(passport.call('transferFrom', [owner, alice, 1n]), 'SoulboundTransferBlocked');
  await reverts(passport.call('safeTransferFrom(address,address,uint256)', [owner, alice, 1n]), 'SoulboundTransferBlocked');
  await reverts(passport.call('safeTransferFrom(address,address,uint256,bytes)', [owner, alice, 1n, '0x']), 'SoulboundTransferBlocked');
  await reverts(passport.call('approve', [alice, 1n]), 'SoulboundTransferBlocked');
  await reverts(passport.call('setApprovalForAll', [alice, true]), 'SoulboundTransferBlocked');
  assert.equal(await passport.call('getApproved', [1n]), ethers.ZeroAddress);
  assert.equal(await passport.call('isApprovedForAll', [owner, alice]), false);
  assert.equal(await passport.call('balanceOf', [owner]), 1n);

  await reverts(passport.from(alice).call('burn', [1n]), 'NotAuthorized');
  await passport.call('burn', [1n]);
  await reverts(passport.call('ownerOf', [1n]), 'NonexistentToken');
  await reverts(passport.peek('tokenURI', [1n]), 'NonexistentToken');
  assert.equal(await passport.call('passportOf', [vault.address, agent.hash]), 0n);
  assert.equal(await passport.call('balanceOf', [owner]), 0n);
  assert.equal(await passport.call('totalBurned'), 1n);
  await reverts(passport.call('burn', [1n]), 'NonexistentToken');
  // Freed: the same pair can be issued again, with a fresh id.
  await passport.call('mintPassport', [vault.address, agent.hash, 'Scout v2'], FEE);
  assert.equal(await passport.call('passportOf', [vault.address, agent.hash]), 2n);
});

test('burn by the passport owner or the vault; a minter holder can burn its own', async () => {
  const { passport, vault, agent, agent2 } = await setup();
  await passport.call('setMinter', [alice, true]);
  await passport.from(alice).call('mintPassport', [vault.address, agent.hash, 'a'], FEE);
  await passport.from(alice).call('mintPassport', [vault.address, agent2.hash, 'b'], FEE);
  await reverts(passport.from(bob).call('burn', [1n]), 'NotAuthorized');
  await passport.from(alice).call('burn', [1n]);
  await passport.from(vault.address).call('burn', [2n]);
  await passport.from(alice).call('mintPassport', [vault.address, agent.hash, 'a'], FEE);
  await passport.call('burn', [3n]);
});

test('mint fee goes to PQABuybackSplitter under PQ_NFT and excess BNB is refunded', async () => {
  const { passport, vault, agent, splitter, net, events } = await setup();
  await passport.call('setMinter', [alice, true]);
  const before = await net.balance(alice);
  await passport.from(alice).call('mintPassport', [vault.address, agent.hash, 'Scout'], FEE + E('0.1'));
  const routed = events('MintFeeRouted')[0];
  const after = await net.balance(alice);
  assert.equal(before - after, FEE);
  assert.equal(await splitter.call('revenueBySource', [TAG]), FEE);
  assert.equal(await net.balance(splitter.address), FEE);
  assert.equal(await net.balance(passport.address), 0n);
  assert.deepEqual([routed.args.to, routed.args.amount, routed.args.viaSplitter], [splitter.address, FEE, true]);
  await reverts(passport.from(alice).call('mintPassport', [vault.address, agent.hash, 'Scout'], FEE - 1n), 'PassportExists');
  await passport.call('setMinter', [bob, true]);
});

test('insufficient fee reverts; with no splitter the fee goes to feeRecipient; zero fee refunds everything', async () => {
  const s = await setup({ splitter: false });
  await s.passport.call('setMinter', [alice, true]);
  await reverts(s.passport.from(alice).call('mintPassport', [s.vault.address, s.agent.hash, 'x'], FEE - 1n), 'InsufficientFee');
  const t0 = await s.net.balance(treasury);
  await s.passport.from(alice).call('mintPassport', [s.vault.address, s.agent.hash, 'x'], FEE);
  assert.equal((await s.net.balance(treasury)) - t0, FEE);

  const z = await setup({ fee: 0n });
  await z.passport.call('setMinter', [alice, true]);
  const b0 = await z.net.balance(alice);
  await z.passport.from(alice).call('mintPassport', [z.vault.address, z.agent.hash, 'free'], E('0.2'));
  assert.equal(await z.net.balance(alice), b0);
  assert.equal(await z.splitter.call('revenueBySource', [TAG]), 0n);
});

test('a splitter that refuses (paused is not a thing there) falls back: refusing recipient reverts the mint', async () => {
  const { passport, vault, agent, net } = await setup({ splitter: false });
  const refusing = await net.deploy(refusingC);
  await passport.call('setFeeSplitter', [ethers.ZeroAddress, refusing.address]);
  await reverts(passport.call('mintPassport', [vault.address, agent.hash, 'x'], FEE), 'FeeRouteFailed');
  await passport.call('setFeeSplitter', [ethers.ZeroAddress, ethers.ZeroAddress]);
  await reverts(passport.call('mintPassport', [vault.address, agent.hash, 'x'], FEE), 'FeeRouteFailed');
});

test('reentrancy through the excess refund is blocked', async () => {
  const { passport, vault, agent, agent2, net, splitter } = await setup();
  const attacker = await net.deploy(reenterC);
  await passport.call('setMinter', [attacker.address, true]);
  await net.send(attacker.address, E('1'));
  const mintData = passport.iface.encodeFunctionData('mintPassport', [vault.address, agent.hash, 'one']);
  const again = passport.iface.encodeFunctionData('mintPassport', [vault.address, agent2.hash, 'two']);
  await attacker.call('mint', [passport.address, mintData, again], FEE + E('0.05'));
  assert.equal(await attacker.call('reentered'), true);
  assert.equal(await attacker.call('reentryOk'), false);
  assert.equal(await attacker.call('reentryError'), passport.iface.getError('Reentrancy').selector);
  assert.equal(await passport.call('totalMinted'), 1n);
  assert.equal(await net.balance(attacker.address), E('1') + E('0.05')); // only the excess came back
  assert.equal(await splitter.call('revenueBySource', [TAG]), FEE);
});

test('pause blocks minting; 2-step ownership; fee cap and splitter checks', async () => {
  const { passport, vault, agent, net, owner } = await setup();
  await passport.call('pause');
  assert.equal(await passport.call('paused'), true);
  await reverts(passport.call('mintPassport', [vault.address, agent.hash, 'x'], FEE), 'PausedError');
  await passport.call('unpause');
  await passport.call('mintPassport', [vault.address, agent.hash, 'x'], FEE);

  await reverts(passport.call('setMintFee', [E('0.25') + 1n]), 'FeeTooHigh');
  await passport.call('setMintFee', [E('0.25')]);
  assert.equal(await passport.call('mintFee'), E('0.25'));
  await reverts(passport.call('setFeeSplitter', [alice, treasury]), 'NotAContract');
  await reverts(passport.call('setMinter', [ethers.ZeroAddress, true]), 'ZeroAddress');

  await reverts(passport.call('transferOwnership', [ethers.ZeroAddress]), 'ZeroAddress');
  await passport.call('transferOwnership', [bob]);
  assert.equal(await passport.call('owner'), owner);
  await reverts(passport.from(carol).call('acceptOwnership'), 'NotPendingOwner');
  await passport.from(bob).call('acceptOwnership');
  assert.equal(await passport.call('owner'), bob);
  assert.equal(await passport.call('pendingOwner'), ethers.ZeroAddress);
  await reverts(passport.call('pause'), 'NotOwner');
  await passport.from(bob).call('transferOwnership', [carol]);
  await passport.from(bob).call('cancelOwnershipTransfer');
  await reverts(passport.from(carol).call('acceptOwnership'), 'NotPendingOwner');
  await reverts(passport.from(bob).call('cancelOwnershipTransfer'), 'NoPendingTransfer');
  for (const fn of ['pause', 'unpause', 'setMintFee']) {
    await reverts(fn === 'setMintFee' ? passport.from(alice).call(fn, [0n]) : passport.from(alice).call(fn), 'NotOwner');
  }
  void net;
});

test('ERC-165 and metadata interface', async () => {
  const { passport } = await setup();
  for (const id of ['0x01ffc9a7', '0x80ac58cd', '0x5b5e139f']) assert.equal(await passport.call('supportsInterface', [id]), true);
  assert.equal(await passport.call('supportsInterface', ['0xffffffff']), false);
  assert.equal(await passport.call('supportsInterface', ['0x780e9d63']), false);
  assert.deepEqual([await passport.call('name'), await passport.call('symbol')], ['PQ Agent Passport', 'PQPASS']);
  await reverts(passport.call('balanceOf', [ethers.ZeroAddress]), 'ZeroAddress');
});
