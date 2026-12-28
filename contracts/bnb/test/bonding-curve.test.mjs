import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import * as web from '../../../artifacts/post-quantum-agents/src/lib/onchain/curve.ts';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const curveC = compile('PQBondingCurve');
const tokenC = compile('PQToken');
const mock = (name) => compile('test/CurveMocks', name);
const E = ethers.parseEther;
const V = E('1.5');
const G = E('3');
const CURVE = 800_000_000n * 10n ** 18n;
const TOTAL = 1_000_000_000n * 10n ** 18n;
const [alice, bob, fees] = [addr(0xa11ce), addr(0xb0b), addr(0xfee)];

async function setup({ fee = 100n } = {}) {
  const net = await chain();
  const wbnb = await net.deploy(mock('MockWBNB'));
  const router = await net.deploy(mock('MockRouter'), [wbnb.address]);
  const factory = await net.deploy(compile('PQTaxTokenFactory'));
  const curve = await net.deploy(curveC, [V, G, fee, fees, router.address, factory.address]);
  for (const who of [alice, bob]) await net.send(who, E('100'));
  const create = async ({ from = alice, value = 0n, min = 0n, pk = '0x', sig = '0x', name = 'Quantum', symbol = 'QTM', uri = '' } = {}) => {
    await curve.from(from).call('createToken', [name, symbol, uri, pk, sig, min], value);
    const count = await curve.call('getTokenCount');
    const info = (await curve.call('getTokens', [count - 1n, 1]))[0];
    return net.at(info.token, tokenC.abi);
  };
  const buy = (token, value, who = alice, min = 0n) => curve.from(who).call('buy', [token.address, min], value);
  const sell = async (token, amount, who = alice, min = 0n) => {
    await token.from(who).call('approve', [curve.address, amount]);
    return curve.from(who).call('sell', [token.address, amount, min]);
  };
  const info = (token) => curve.call('getTokenInfo', [token.address]);
  /** The curve always holds its reserves plus its fees, and x * y never falls below where it began. */
  const solvent = async (...tokens) => {
    let reserves = await curve.call('accruedFees');
    const [vT] = [await curve.call('virtualTokenReserve')];
    for (const token of tokens) {
      const i = await info(token);
      reserves += i.bnbReserve;
      assert.ok((V + i.bnbReserve) * (vT - i.tokensSold) >= V * vT, 'product fell');
      assert.equal(await token.call('balanceOf', [curve.address]), TOTAL - i.tokensSold);
    }
    assert.equal(await net.balance(curve.address), reserves);
  };
  const pairFor = async (token) => net.at(await router.call('getPair', [token.address, wbnb.address]), mock('MockPair').abi);
  return { net, wbnb, router, curve, create, buy, sell, info, solvent, pairFor };
}

test('a standard launch mints a fixed supply to the curve, with no owner functions', async () => {
  const { curve, create, info } = await setup();
  const token = await create({ uri: 'data:,hello' });
  assert.equal(await token.call('totalSupply'), TOTAL);
  assert.equal(await token.call('balanceOf', [curve.address]), TOTAL);
  assert.equal(await token.call('decimals'), 18n);
  const i = await info(token);
  assert.deepEqual([i.name, i.symbol, i.metadataURI, i.creator, i.pqVerified], ['Quantum', 'QTM', 'data:,hello', alice, false]);
  const names = tokenC.abi.filter((f) => f.type === 'function').map((f) => f.name).sort();
  assert.deepEqual(names, ['allowance', 'approve', 'balanceOf', 'curve', 'decimals', 'name', 'symbol', 'totalSupply', 'transfer', 'transferFrom', 'unlock', 'unlocked']);
});

test('a valid ML-DSA-65 attestation marks the token; anything else reverts', async () => {
  const { curve, create, info } = await setup();
  const k = keys();
  const digest = await curve.call('creationDigest', [alice, 'Quantum', 'QTM', '']);
  const sig = sign(k, digest);
  const i = await info(await create({ pk: k.publicKey, sig }));
  assert.equal(i.pqVerified, true);
  assert.equal(i.pqKeyHash, k.hash);
  await reverts(create({ pk: k.publicKey, sig: sign(keys(), digest) }), 'BadPqSignature');
  await reverts(create({ pk: k.publicKey, sig, name: 'Other' }), 'BadPqSignature');
  await reverts(create({ from: bob, pk: k.publicKey, sig }), 'BadPqSignature');
  await reverts(create({ pk: k.publicKey }), 'BadPqSignature');
  await reverts(create({ sig }), 'BadPqSignature');
});

test('quotes match trades exactly, fees accrue and are pulled', async () => {
  const { net, curve, create, buy, sell, info, solvent } = await setup();
  const token = await create();
  for (const value of [E('0.05'), E('0.777'), 1000003n]) {
    const before = await token.call('balanceOf', [alice]);
    const q = await curve.call('quoteBuy', [token.address, value]);
    await buy(token, value);
    assert.equal((await token.call('balanceOf', [alice])) - before, q.tokensOut);
  }
  const held = await token.call('balanceOf', [alice]);
  for (const amount of [held / 7n, held / 3n]) {
    const q = await curve.call('quoteSell', [token.address, amount]);
    const before = await net.balance(alice);
    await sell(token, amount);
    assert.equal((await net.balance(alice)) - before, q.bnbOut);
    await solvent(token);
  }
  assert.equal((await info(token)).trades, 5n);
  const owed = await curve.call('accruedFees');
  assert.ok(owed > 0n);
  await curve.from(bob).call('claimFees');
  assert.equal(await net.balance(fees), owed);
  await reverts(curve.call('claimFees'), 'NothingToWithdraw');
});

test('no round trip or split selling takes out more than was put in, even with no fee', async () => {
  const { net, create, buy, sell, solvent } = await setup({ fee: 0n });
  const token = await create();
  await buy(token, E('0.3'), bob);
  let seed = 7n;
  for (let round = 0; round < 25; round++) {
    seed = (seed * 48271n) % 2147483647n;
    const value = seed * 10n ** BigInt(round % 9) + 3n;
    const before = await net.balance(alice);
    await buy(token, value);
    const got = await token.call('balanceOf', [alice]);
    const part = got / (2n + (seed % 5n));
    // A part too small to be worth one wei is refused, which also keeps it from being extracted.
    for (const amount of [part, got - part]) await sell(token, amount).catch((e) => assert.equal(e.revert, 'ZeroAmount'));
    assert.ok((await net.balance(alice)) <= before, `profit in round ${round}`);
    await solvent(token);
  }
});

test('slippage limits protect buys, sells and the initial buy', async () => {
  const { curve, create, buy, sell, info } = await setup();
  const token = await create();
  const q = await curve.call('quoteBuy', [token.address, E('1')]);
  await reverts(buy(token, E('1'), alice, q.tokensOut + 1n), 'Slippage');
  await buy(token, E('1'), alice, q.tokensOut);
  const s = await curve.call('quoteSell', [token.address, q.tokensOut]);
  await reverts(sell(token, q.tokensOut, alice, s.bnbOut + 1n), 'Slippage');
  await sell(token, q.tokensOut, alice, s.bnbOut);
  await reverts(create({ value: E('0.1'), min: CURVE }), 'Slippage');
  await reverts(create({ min: 1n }), 'Slippage');
  const bought = await create({ value: E('0.1') });
  assert.ok((await bought.call('balanceOf', [alice])) > 0n);
  assert.equal((await info(bought)).trades, 1n);
});

test('graduation takes only what is needed, refunds the rest and locks trading', async () => {
  const { net, curve, create, buy, sell, info, solvent } = await setup();
  const token = await create();
  await buy(token, E('1'));
  const q = await curve.call('quoteBuy', [token.address, E('10')]);
  assert.equal(q.graduates, true);
  const before = await net.balance(bob);
  await buy(token, E('10'), bob);
  assert.equal(before - (await net.balance(bob)), E('10') - q.refund);
  const i = await info(token);
  assert.equal(i.graduated, true);
  assert.equal(i.bnbReserve, G);
  assert.ok(i.tokensSold <= CURVE && CURVE - i.tokensSold < 10n ** 12n, 'the whole curve supply is sold');
  await reverts(buy(token, E('0.1')), 'Graduated');
  await reverts(sell(token, 10n ** 18n), 'Graduated');
  assert.equal((await curve.call('quoteBuy', [token.address, E('1')])).tokensOut, 0n);
  await solvent(token);
});

test('the initial buy can graduate a token in the same transaction', async () => {
  const { create, info } = await setup();
  const token = await create({ value: E('50') });
  const i = await info(token);
  assert.equal(i.graduated, true);
  assert.equal(i.bnbReserve, G);
});

test('zero amounts, unknown tokens, zero addresses and bad settings are refused', async () => {
  const { net, curve, create, buy, sell } = await setup();
  const token = await create();
  await reverts(buy(token, 0n), 'ZeroAmount');
  await reverts(buy(token, 1n), 'ZeroAmount');
  await reverts(curve.call('sell', [token.address, 0n, 0n]), 'ZeroAmount');
  await reverts(curve.call('buy', [addr(0x999), 0n], 1000n), 'UnknownToken');
  await reverts(curve.call('sell', [ethers.ZeroAddress, 1n, 0n]), 'UnknownToken');
  await reverts(curve.call('quoteBuy', [addr(0x999), 1n]), 'UnknownToken');
  await reverts(curve.call('migrateLiquidity', [token.address]), 'NotGraduated');
  await reverts(token.from(alice).call('transfer', [ethers.ZeroAddress, 0n]), 'ZeroAddress');
  await reverts(token.from(alice).call('approve', [ethers.ZeroAddress, 1n]), 'ZeroAddress');
  await reverts(token.from(alice).call('transferFrom', [bob, ethers.ZeroAddress, 0n]), 'ZeroAddress');
  await reverts(token.from(alice).call('transferFrom', [bob, alice, 1n]), 'InsufficientAllowance');
  await reverts(sell(token, 1n), 'ZeroAmount');
  await reverts(create({ name: '' }), 'BadMetadata');
  await reverts(create({ symbol: 'ABCDEFGHIJK' }), 'BadMetadata');
  const [router, factory] = [addr(0x1234), addr(0x5678)];
  for (const args of [[V, G, 501n, fees, router, factory], [V, G, 100n, ethers.ZeroAddress, router, factory], [0n, G, 100n, fees, router, factory], [V, V * 101n, 100n, fees, router, factory], [V, G, 100n, fees, ethers.ZeroAddress, factory], [V, G, 100n, fees, router, ethers.ZeroAddress]]) {
    await assert.rejects(net.deploy(curveC, args));
  }
  await net.deploy(curveC, [V, G, 100n, fees, router, factory]); // the same settings with both set are fine
  assert.equal((await curve.call('getTokens', [5, 10])).length, 0);
});

test('a malicious receiver cannot re-enter on a graduation refund or a sell payout', async () => {
  const { net, curve, create, info, solvent } = await setup();
  const token = await create();
  const attacker = await net.deploy(mock('Reenterer'), [curve.address]);
  await net.send(alice, E('100'));
  await attacker.from(alice).call('buy', [token.address], E('1'));
  await attacker.from(alice).call('sell', [(await token.call('balanceOf', [attacker.address])) / 2n]);
  assert.equal(await attacker.call('attempts'), 2n);
  await attacker.from(alice).call('buy', [token.address], E('10'));
  assert.equal(await attacker.call('attempts'), 4n);
  assert.equal(await attacker.call('blocked'), 4n);
  assert.equal((await info(token)).bnbReserve, G);
  await solvent(token);
});

async function graduated() {
  const s = await setup();
  const token = await s.create();
  const graduate = () => s.buy(token, E('10'));
  return { ...s, token, graduate };
}

test('migration moves the reserve and unsold tokens to the pool, burns the LP and unlocks, once', async () => {
  const { net, wbnb, curve, token, pairFor, graduate } = await graduated();
  await graduate();
  await curve.from(bob).call('migrateLiquidity', [token.address]);
  const pair = await pairFor(token);
  assert.equal(await wbnb.call('balanceOf', [pair.address]), G);
  assert.equal(await token.call('balanceOf', [curve.address]), 0n);
  assert.ok((await token.call('balanceOf', [pair.address])) >= TOTAL - CURVE);
  assert.equal(await pair.call('balanceOf', ['0x000000000000000000000000000000000000dEaD']), await pair.call('totalSupply'));
  assert.equal(await net.balance(curve.address), await curve.call('accruedFees'));
  assert.equal(await token.call('unlocked'), true);
  await reverts(curve.call('migrateLiquidity', [token.address]), 'AlreadyMigrated');
});

test('wallet-to-wallet transfers are locked until migration; curve trades are not', async () => {
  const { curve, create, buy, sell, pairFor, router, wbnb } = await setup();
  const token = await create();
  await buy(token, E('1'));
  const some = (await token.call('balanceOf', [alice])) / 4n;
  await reverts(token.from(alice).call('transfer', [bob, 1n]), 'TransfersLocked');
  await token.from(alice).call('approve', [bob, some]);
  await reverts(token.from(bob).call('transferFrom', [alice, bob, 1n]), 'TransfersLocked');
  // The pre-seeding attack: an outsider opens the pair but cannot put tokens in it.
  await router.call('createPair', [token.address, wbnb.address]);
  await reverts(token.from(alice).call('transfer', [(await pairFor(token)).address, some]), 'TransfersLocked');
  await reverts(token.from(alice).call('unlock'), 'OnlyCurve');
  await sell(token, some);
  await buy(token, E('10'), bob);
  await reverts(token.from(alice).call('transfer', [bob, 1n]), 'TransfersLocked'); // graduated, not yet migrated
  await curve.call('migrateLiquidity', [token.address]);
  await token.from(alice).call('transfer', [bob, some]);
  await token.from(bob).call('transferFrom', [alice, bob, some]);
});

test('WBNB dust sent to an empty pair does not block migration', async () => {
  const { wbnb, router, curve, token, pairFor, graduate } = await graduated();
  await router.call('createPair', [token.address, wbnb.address]);
  const pair = await pairFor(token);
  await wbnb.call('deposit', [], 1n);
  await wbnb.call('transfer', [pair.address, 1n]);
  await pair.call('sync');
  await graduate();
  await curve.call('migrateLiquidity', [token.address]);
  assert.equal((await curve.call('getTokenInfo', [token.address])).migrated, true);
});

test('graduation never takes more than the curve supply, after many uneven trades', async () => {
  const { create, buy, sell, info, solvent } = await setup({ fee: 0n });
  const token = await create();
  for (let i = 1n; i <= 12n; i++) {
    await buy(token, 10n ** 16n + i * 7919n);
    await sell(token, (await token.call('balanceOf', [alice])) / (i + 1n));
  }
  await buy(token, E('10'));
  const i = await info(token);
  assert.equal(i.graduated, true);
  assert.ok(i.tokensSold <= CURVE);
  await solvent(token);
});

test('only https and ipfs links from metadata are allowed', () => {
  assert.equal(web.safeMetadataUrl('https://example.com/a.png'), 'https://example.com/a.png');
  assert.ok(web.safeMetadataUrl('ipfs://bafybeigdyrzt/1.png'));
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'vbscript:x', 'http://example.com', '//example.com', ' https://example.com', 'https://a b', 'https://user:pw@example.com', 'https:/x', '']) {
    assert.equal(web.safeMetadataUrl(bad), null, bad);
  }
  const at97 = web.creationDigest(alice, bob, 'a', 'b', '');
  assert.equal(web.creationDigest(alice, bob, 'a', 'b', '', 97), at97);
  assert.notEqual(web.creationDigest(alice, bob, 'a', 'b', '', 56), at97);
});

test('the web app signs the creation digest the contract checks', async () => {
  const { curve, create, info } = await setup();
  const uri = web.metadataUri('Merhaba “dünya”', 'teal');
  const args = [alice, 'Kuantum İpliği', 'IPLIK', uri];
  assert.equal(web.creationDigest(curve.address, ...args), await curve.call('creationDigest', args));
  const i = await info(await create({ name: args[1], symbol: args[2], uri }));
  assert.deepEqual(web.parseMetadata(i.metadataURI), { description: 'Merhaba “dünya”', color: 'teal' });
});

test('launching is free, a standard trade pays exactly 1% and graduation takes nothing', async () => {
  const { net, wbnb, curve, create, buy, sell, info, pairFor } = await setup();
  const before = await net.balance(alice);
  const token = await create();
  assert.equal(await net.balance(alice), before);
  assert.equal(await net.balance(curve.address), 0n);
  await buy(token, E('1'));
  assert.equal(await curve.call('accruedFees'), E('0.01'));
  assert.equal((await info(token)).bnbReserve, E('0.99'));
  const held = await token.call('balanceOf', [alice]);
  const quote = await curve.call('quoteSell', [token.address, held / 2n]);
  await sell(token, held / 2n);
  assert.equal(quote.fee, ((quote.bnbOut + quote.fee) + 99n) / 100n);
  assert.equal((await info(token)).tax.isTaxToken, false);
  await buy(token, E('10'), bob);
  const [reserve, feesBefore] = [(await info(token)).bnbReserve, await curve.call('accruedFees')];
  await curve.call('migrateLiquidity', [token.address]);
  assert.equal(await wbnb.call('balanceOf', [(await pairFor(token)).address]), reserve);
  assert.equal(await curve.call('accruedFees'), feesBefore);
});
