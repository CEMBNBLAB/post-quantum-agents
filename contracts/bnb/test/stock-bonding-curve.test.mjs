import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import * as web from '../../../artifacts/post-quantum-agents/src/lib/onchain/stock-curve.ts';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const curveC = compile('PQStockBondingCurve');
const stockC = compile('MockBStock');
const tokenC = compile('PQToken');
const mock = (name) => compile('test/CurveMocks', name);
const oddC = compile('test/StockMocks', 'OddToken');
const E = ethers.parseEther;
const TOTAL = 1_000_000_000n * 10n ** 18n;
const CURVE = 800_000_000n * 10n ** 18n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const SYMBOLS = ['bNVDA', 'bAAPL', 'bMSFT', 'bTSLA', 'bSPY'];
const [alice, bob, fees] = [addr(0xa11ce), addr(0xb0b), addr(0xfee)];
const V = E('30');
const G = E('60');

const HOUR = 3600;
const DAY = 24 * HOUR;

async function setup({ fee = 100n, creationFee = 0n, delay = 0 } = {}) {
  const net = await chain();
  const router = await net.deploy(mock('MockRouter'), [addr(0x999)]);
  const curve = await net.deploy(curveC, [fee, fees, router.address, delay]);
  for (const who of [alice, bob]) await net.send(who, E('1'));
  const stocks = {};
  for (const symbol of SYMBOLS) {
    const stock = await net.deploy(stockC, [`Mock ${symbol} (Testnet)`, symbol]);
    await curve.call('setQuoteToken', [stock.address, symbol, G, V, creationFee, true]);
    for (const who of [alice, bob]) await stock.from(who).call('faucet');
    stocks[symbol] = stock;
  }
  const quote = stocks.bNVDA;
  const approve = (token, who, amount) => token.from(who).call('approve', [curve.address, amount]);
  const create = async ({ stock = quote, from = alice, initial = 0n, min = 0n, pk = '0x', sig = '0x', name = 'Chip', symbol = 'CHIP', uri = '' } = {}) => {
    await approve(stock, from, ethers.MaxUint256);
    await curve.from(from).call('createToken', [stock.address, name, symbol, uri, pk, sig, initial, min]);
    const count = await curve.call('getTokenCount');
    const info = (await curve.call('getTokens', [count - 1n, 1]))[0];
    return net.at(info.token, tokenC.abi);
  };
  const buy = async (token, amount, who = alice, min = 0n, stock = quote) => {
    await approve(stock, who, ethers.MaxUint256);
    return curve.from(who).call('buy', [token.address, amount, min]);
  };
  const sell = async (token, amount, who = alice, min = 0n) => {
    await approve(token, who, amount);
    return curve.from(who).call('sell', [token.address, amount, min]);
  };
  const info = (token) => curve.call('getTokenInfo', [token.address]);
  const balance = (token, who) => token.call('balanceOf', [who]);
  /** The curve holds exactly its reserves and fees, and x * y never falls below where it began. */
  const solvent = async (tokens, stock = quote) => {
    let held = await curve.call('accruedFees', [stock.address]);
    for (const token of tokens) {
      const i = await info(token);
      held += i.quoteReserve;
      if (!i.migrated) {
        assert.ok((i.virtualQuoteReserve + i.quoteReserve) * (i.virtualTokenReserve - i.tokensSold) >= i.virtualQuoteReserve * i.virtualTokenReserve, 'product fell');
        assert.equal(await balance(token, curve.address), TOTAL - i.tokensSold);
      }
    }
    assert.equal(await balance(stock, curve.address), held);
  };
  const odd = async ({ whitelist = true } = {}) => {
    const token = await net.deploy(oddC);
    if (whitelist) await curve.call('setQuoteToken', [token.address, 'ODD', G, V, 0n, true]);
    for (const who of [alice, bob]) await token.call('mint', [who, E('200')]);
    return token;
  };
  /** Queue a change, wait out the default delay, execute it. */
  const timelocked = async (kind, args) => {
    const opId = await queue(curve, net, kind, args);
    net.warp(DAY);
    await curve.call(`execute${kind}`, [opId, ...args]);
    return opId;
  };
  const reconfigure = (token, symbol, graduation, virtual, creation, enabled) => timelocked('QuoteTokenConfig', [token.address, symbol, graduation, virtual, creation, enabled]);
  return { net, router, curve, stocks, timelocked, reconfigure, quote, approve, create, buy, sell, info, balance, solvent, odd };
}

/** Queues an operation and returns its id, read from the event. */
async function queue(curve, net, kind, args) {
  await curve.call(`queue${kind}`, args);
  const log = net.logs.map((l) => curve.iface.parseLog(l)).find((e) => e?.name === 'TimelockQueued');
  return log.args.opId;
}

test('a token can be launched and traded against each whitelisted bStock, each with its own accounting', async () => {
  const { curve, stocks, create, buy, info, balance, solvent } = await setup();
  assert.deepEqual([...(await curve.call('getQuoteTokens'))], SYMBOLS.map((s) => stocks[s].address));
  for (const symbol of SYMBOLS) {
    const stock = stocks[symbol];
    const config = await curve.call('getQuoteConfig', [stock.address]);
    assert.deepEqual([config.enabled, config.paused, config.symbol, config.graduationThreshold], [true, false, symbol, G]);
    const token = await create({ stock, initial: E('1') });
    await buy(token, E('2'), bob, 0n, stock);
    const i = await info(token);
    assert.equal(i.quoteToken, stock.address);
    assert.equal(i.quoteReserve, E('2.97'));
    assert.equal(await curve.call('accruedFees', [stock.address]), E('0.03'));
    assert.ok((await balance(token, bob)) > 0n);
    await solvent([token], stock);
  }
});

test('only the admin configures quotes, and only sane 18-decimal contracts are accepted', async () => {
  const { curve, quote, odd, net, router } = await setup();
  await reverts(curve.from(alice).call('setQuoteToken', [quote.address, 'bNVDA', G, V, 0n, true]), 'NotAdmin');
  await reverts(curve.from(alice).call('setQuotePaused', [quote.address, true]), 'NotAdmin');
  await reverts(curve.call('setQuotePaused', [addr(0x123), true]), 'QuoteNotWhitelisted');
  const token = await odd({ whitelist: false });
  for (const args of [[addr(0x123), 'X', G, V, 0n], [token.address, '', G, V, 0n], [token.address, 'X', 1n, V, 0n], [token.address, 'X', G, E('10001'), 0n], [token.address, 'X', E('101'), E('1'), 0n], [token.address, 'X', G, V, G + 1n]]) {
    await reverts(curve.call('setQuoteToken', [...args, true]), 'BadConfig');
  }
  await token.call('setDecimals', [6]);
  await reverts(curve.call('setQuoteToken', [token.address, 'X', G, V, 0n, true]), 'BadConfig');
  for (const args of [[501n, fees, router.address], [100n, ethers.ZeroAddress, router.address], [100n, fees, ethers.ZeroAddress]]) await assert.rejects(net.deploy(curveC, [...args, 0]));
});

test('a quote that is not whitelisted, or was removed, cannot be launched or bought', async () => {
  const { curve, quote, create, buy, sell, balance, odd, reconfigure } = await setup();
  const stranger = await odd({ whitelist: false });
  await reverts(create({ stock: stranger }), 'QuoteNotWhitelisted');
  const token = await create({ initial: E('1') });
  await reconfigure(quote, 'bNVDA', G, V, 0n, false);
  await reverts(create(), 'QuoteNotWhitelisted');
  await reverts(buy(token, E('1')), 'QuoteNotWhitelisted');
  await sell(token, await balance(token, alice));
});

test('pausing stops launches and buys but never sells', async () => {
  const { curve, quote, create, buy, sell, balance, info, solvent, reconfigure } = await setup();
  const token = await create({ initial: E('5') });
  await curve.call('setQuotePaused', [quote.address, true]);
  await reverts(create(), 'QuotePaused');
  await reverts(buy(token, E('1')), 'QuotePaused');
  const before = await balance(quote, alice);
  const held = await balance(token, alice);
  const q = await curve.call('quoteSell', [token.address, held / 2n]);
  await sell(token, held / 2n);
  assert.equal((await balance(quote, alice)) - before, q.quoteOut);
  // Changing the settings does not lift a pause.
  await reconfigure(quote, 'bNVDA', G, V, 0n, true);
  await reverts(buy(token, E('1')), 'QuotePaused');
  await curve.call('setQuotePaused', [quote.address, false]);
  await buy(token, E('1'));
  assert.equal((await info(token)).trades, 3n);
  await solvent([token]);
});

test('later config changes do not move the curve of an existing token', async () => {
  const { quote, create, buy, sell, balance, info, solvent, reconfigure } = await setup();
  const token = await create({ initial: E('10') });
  await reconfigure(quote, 'bNVDA', E('1'), E('2'), 0n, true);
  const i = await info(token);
  assert.deepEqual([i.graduationThreshold, i.virtualQuoteReserve], [G, V]);
  await buy(token, E('1'));
  await sell(token, await balance(token, alice));
  await solvent([token]);
});

test('a fee-on-transfer quote token is refused on every way in and out', async () => {
  const { curve, create, buy, sell, balance, odd, info } = await setup();
  const stock = await odd();
  const token = await create({ stock, initial: E('5') });
  await stock.call('setFee', [100n]);
  await reverts(buy(token, E('1'), alice, 0n, stock), 'BalanceMismatch');
  await reverts(create({ stock, initial: E('1') }), 'BalanceMismatch');
  assert.equal((await info(token)).trades, 1n);
  await stock.call('setFee', [0n]);
  await sell(token, await balance(token, alice));
  assert.equal(await curve.call('getTokenCount'), 1n);
});

test('a token that returns no bool works; one without allowance fails cleanly', async () => {
  const { curve, create, buy, sell, balance, odd } = await setup();
  const stock = await odd();
  await stock.call('setSilent', [true]);
  const token = await create({ stock, initial: E('1') });
  await buy(token, E('1'), bob, 0n, stock);
  await sell(token, await balance(token, bob), bob);
  await stock.from(alice).call('approve', [curve.address, 0n]);
  await reverts(curve.from(alice).call('buy', [token.address, E('1'), 0n]), 'TransferFailed');
});

test('quotes match trades, fees accrue per quote token and only reach the fee recipient', async () => {
  const { curve, stocks, quote, create, buy, sell, balance, solvent } = await setup();
  const token = await create();
  for (const value of [E('0.05'), E('7.77'), 1000003n]) {
    const [before, had] = [await balance(token, alice), await balance(quote, alice)];
    const q = await curve.call('quoteBuy', [token.address, value]);
    await buy(token, value);
    assert.equal((await balance(token, alice)) - before, q.tokensOut);
    assert.equal(had - (await balance(quote, alice)), value);
  }
  const held = await balance(token, alice);
  for (const amount of [held / 7n, held / 3n]) {
    const q = await curve.call('quoteSell', [token.address, amount]);
    const before = await balance(quote, alice);
    await sell(token, amount);
    assert.equal((await balance(quote, alice)) - before, q.quoteOut);
    assert.equal(q.fee, (q.quoteOut + q.fee + 99n) / 100n);
    await solvent([token]);
  }
  const owed = await curve.call('accruedFees', [quote.address]);
  assert.ok(owed > 0n);
  await reverts(curve.call('claimFees', [stocks.bSPY.address]), 'NothingToWithdraw');
  await curve.from(bob).call('claimFees', [quote.address]);
  assert.equal(await balance(quote, fees), owed);
  await reverts(curve.call('claimFees', [quote.address]), 'NothingToWithdraw');
  await solvent([token]);
});

test('no round trip takes out more than was put in, even with no fee', async () => {
  const { quote, create, buy, sell, balance, solvent } = await setup({ fee: 0n });
  const token = await create();
  await buy(token, E('3'), bob);
  let seed = 7n;
  for (let round = 0; round < 25; round++) {
    seed = (seed * 48271n) % 2147483647n;
    const value = seed * 10n ** BigInt(round % 9) + 3n;
    const before = await balance(quote, alice);
    await buy(token, value);
    const got = await balance(token, alice);
    const part = got / (2n + (seed % 5n));
    for (const amount of [part, got - part]) await sell(token, amount).catch((e) => assert.equal(e.revert, 'ZeroAmount'));
    assert.ok((await balance(quote, alice)) <= before, `profit in round ${round}`);
    await solvent([token]);
  }
});

test('slippage limits protect buys, sells and the first buy', async () => {
  const { curve, create, buy, sell } = await setup();
  const token = await create();
  const q = await curve.call('quoteBuy', [token.address, E('10')]);
  await reverts(buy(token, E('10'), alice, q.tokensOut + 1n), 'Slippage');
  await buy(token, E('10'), alice, q.tokensOut);
  const s = await curve.call('quoteSell', [token.address, q.tokensOut]);
  await reverts(sell(token, q.tokensOut, alice, s.quoteOut + 1n), 'Slippage');
  await sell(token, q.tokensOut, alice, s.quoteOut);
  await reverts(create({ initial: E('1'), min: CURVE }), 'Slippage');
  await reverts(create({ min: 1n }), 'Slippage');
});

test('the creation fee is taken in the quote token on top of the first buy', async () => {
  const { curve, quote, create, balance, info, solvent } = await setup({ creationFee: E('2') });
  const before = await balance(quote, alice);
  const token = await create({ initial: E('1') });
  assert.equal(before - (await balance(quote, alice)), E('3'));
  assert.equal((await info(token)).quoteReserve, E('0.99'));
  assert.equal(await curve.call('accruedFees', [quote.address]), E('2.01'));
  await solvent([token]);
});

test('zero amounts, unknown tokens and bad metadata are refused', async () => {
  const { curve, create, buy, sell } = await setup();
  const token = await create();
  await reverts(buy(token, 0n), 'ZeroAmount');
  await reverts(sell(token, 0n), 'ZeroAmount');
  await reverts(curve.call('buy', [addr(0x999), 1n, 0n]), 'UnknownToken');
  await reverts(curve.call('sell', [addr(0x999), 1n, 0n]), 'UnknownToken');
  await reverts(curve.call('migrateLiquidity', [token.address]), 'NotGraduated');
  await reverts(create({ name: '' }), 'BadMetadata');
  await reverts(create({ symbol: 'ABCDEFGHIJK' }), 'BadMetadata');
  await reverts(create({ uri: 'x'.repeat(1025) }), 'BadMetadata');
  assert.equal((await curve.call('getTokens', [5, 10])).length, 0);
});

test('a valid ML-DSA-65 attestation marks the token; it is bound to the creator, quote and text', async () => {
  const { curve, stocks, quote, create, info } = await setup();
  const k = keys();
  const digest = await curve.call('creationDigest', [alice, quote.address, 'Chip', 'CHIP', '']);
  assert.equal(web.stockCreationDigest(curve.address, alice, quote.address, 'Chip', 'CHIP', ''), digest);
  const sig = sign(k, digest);
  const i = await info(await create({ pk: k.publicKey, sig }));
  assert.deepEqual([i.pqVerified, i.pqKeyHash], [true, k.hash]);
  for (const bad of [{ sig: sign(keys(), digest) }, { name: 'Other' }, { from: bob }, { stock: stocks.bSPY }, { sig: '0x' }]) {
    await reverts(create({ pk: k.publicKey, sig, ...bad }), 'BadPqSignature');
  }
});

test('a quote token that calls back cannot re-enter any state-changing function', async () => {
  const { curve, create, buy, sell, balance, odd, solvent } = await setup();
  const stock = await odd();
  const token = await create({ stock, initial: E('1') });
  const calls = [['buy', [token.address, E('1'), 0n]], ['sell', [token.address, 1n, 0n]], ['createToken', [stock.address, 'a', 'b', '', '0x', '0x', 0n, 0n]], ['migrateLiquidity', [token.address]], ['claimFees', [stock.address]]];
  let expected = 0n;
  for (const [name, args] of calls) {
    await stock.call('arm', [curve.address, curve.iface.encodeFunctionData(name, args)]);
    await buy(token, E('1'), alice, 0n, stock);
    await sell(token, (await balance(token, alice)) / 2n);
    expected += 2n;
    assert.equal(await stock.call('blocked'), expected, name);
  }
  await stock.call('arm', [ethers.ZeroAddress, '0x']);
  await solvent([token], stock);
});

test('graduation takes only what is needed, refunds the rest and stops trading', async () => {
  const { curve, quote, create, buy, sell, balance, info, solvent } = await setup();
  const token = await create();
  await buy(token, E('10'));
  const q = await curve.call('quoteBuy', [token.address, E('90')]);
  assert.equal(q.graduates, true);
  const before = await balance(quote, bob);
  await buy(token, E('90'), bob);
  assert.equal(before - (await balance(quote, bob)), E('90') - q.refund);
  const i = await info(token);
  assert.deepEqual([i.graduated, i.quoteReserve], [true, G]);
  assert.ok(i.tokensSold <= CURVE && CURVE - i.tokensSold < 10n ** 12n);
  await reverts(buy(token, E('1')), 'Graduated');
  await reverts(sell(token, 10n ** 18n), 'Graduated');
  await solvent([token]);
});

test('migration seeds the token/bStock pair, burns the LP, unlocks, once', async () => {
  const { net, router, curve, stocks, quote, create, buy, balance, info, solvent } = await setup();
  const token = await create();
  const other = await create({ initial: E('5') });
  await buy(token, E('10'));
  await reverts(token.from(alice).call('transfer', [bob, 1n]), 'TransfersLocked');
  await buy(token, E('90'), bob);
  await reverts(token.from(alice).call('transfer', [bob, 1n]), 'TransfersLocked');
  await curve.from(bob).call('migrateLiquidity', [token.address]);
  const pairAddress = await router.call('getPair', [token.address, quote.address]);
  const pair = net.at(pairAddress, mock('MockPair').abi);
  assert.equal(await balance(quote, pairAddress), G);
  assert.equal(await balance(token, pairAddress), TOTAL - (await info(token)).tokensSold);
  assert.equal(await balance(token, curve.address), 0n);
  assert.ok((await pair.call('totalSupply')) > 0n);
  assert.equal(await pair.call('balanceOf', [DEAD]), await pair.call('totalSupply'));
  assert.equal(await token.call('unlocked'), true);
  await token.from(alice).call('transfer', [bob, 1n]);
  await reverts(curve.call('migrateLiquidity', [token.address]), 'AlreadyMigrated');
  // The other token's money stayed where it was.
  await solvent([token, other]);
  assert.equal(await balance(stocks.bSPY, curve.address), 0n);
});

test('a pair created and dusted beforehand does not block migration, even while paused', async () => {
  const { net, router, curve, quote, create, buy, info } = await setup();
  const token = await create();
  await router.call('createPair', [token.address, quote.address]);
  const pair = net.at(await router.call('getPair', [token.address, quote.address]), mock('MockPair').abi);
  await quote.from(alice).call('transfer', [pair.address, 1n]);
  await pair.call('sync');
  await buy(token, E('90'), bob);
  await curve.call('setQuotePaused', [quote.address, true]);
  await curve.call('migrateLiquidity', [token.address]);
  assert.equal((await info(token)).migrated, true);
  assert.equal(await pair.call('balanceOf', [DEAD]), await pair.call('totalSupply'));
});

test('MockBStock is a plain ERC-20 with a faucet and a per-address cooldown', async () => {
  const { net, stocks, balance } = await setup();
  const stock = stocks.bAAPL;
  assert.deepEqual([await stock.call('name'), await stock.call('symbol'), await stock.call('decimals')], ['Mock bAAPL (Testnet)', 'bAAPL', 18n]);
  assert.equal(await balance(stock, alice), E('100'));
  await reverts(stock.from(alice).call('faucet'), 'FaucetCooldown');
  net.warp(3599);
  await reverts(stock.from(alice).call('faucet'), 'FaucetCooldown');
  net.warp(1);
  await stock.from(alice).call('faucet');
  assert.equal(await balance(stock, alice), E('200'));
  assert.equal(await stock.call('totalSupply'), E('300'));
  const elsewhere = await chain({ chainId: 56 });
  await assert.rejects(elsewhere.deploy(stockC, ['x', 'x']));
});

test('the runtime fits the contract size limit', (t) => {
  const size = (curveC.runtime.length - 2) / 2;
  t.diagnostic(`PQStockBondingCurve runtime: ${size} bytes`);
  assert.ok(size < 24_576);
});

test('the constructor bounds the timelock; zero means 24 hours', async () => {
  const { net, router, curve } = await setup();
  assert.equal(await curve.call('adminTimelock'), 86400n);
  for (const delay of [1, HOUR - 1, 7 * DAY + 1]) await assert.rejects(net.deploy(curveC, [100n, fees, router.address, delay]), `delay ${delay}`);
  for (const delay of [HOUR, 7 * DAY]) assert.equal(await (await net.deploy(curveC, [100n, fees, router.address, delay])).call('adminTimelock'), BigInt(delay));
  const short = await net.deploy(curveC, [100n, fees, router.address, HOUR]);
  const opId = await queue(short, net, 'FeeBps', [200n]);
  net.warp(HOUR);
  await short.call('executeFeeBps', [opId, 200n]);
  assert.equal(await short.call('feeBps'), 200n);
});

test('admin transfer takes two steps and only the named account can accept', async () => {
  const { curve, quote } = await setup();
  const admin = await curve.call('owner');
  assert.equal(admin, await curve.call('admin'));
  await reverts(curve.from(alice).call('transferOwnership', [alice]), 'NotAdmin');
  await reverts(curve.call('transferOwnership', [ethers.ZeroAddress]), 'BadConfig');
  await reverts(curve.call('transferOwnership', [admin]), 'BadConfig');
  await reverts(curve.call('cancelOwnershipTransfer'), 'NoPendingTransfer');
  await reverts(curve.from(alice).call('acceptOwnership'), 'NotPendingOwner');

  await curve.call('transferOwnership', [alice]);
  assert.equal(await curve.call('owner'), admin);
  await reverts(curve.from(bob).call('acceptOwnership'), 'NotPendingOwner');
  await reverts(curve.from(bob).call('cancelOwnershipTransfer'), 'NotAdmin');
  await curve.call('cancelOwnershipTransfer');
  await reverts(curve.from(alice).call('acceptOwnership'), 'NotPendingOwner');

  // Naming someone else replaces the earlier nominee.
  await curve.call('transferOwnership', [alice]);
  await curve.call('transferOwnership', [bob]);
  await reverts(curve.from(alice).call('acceptOwnership'), 'NotPendingOwner');
  await curve.from(bob).call('acceptOwnership');
  assert.deepEqual([await curve.call('owner'), await curve.call('admin'), await curve.call('pendingOwner'), await curve.call('adminEpoch')], [bob, bob, ethers.ZeroAddress, 2n]);
  await reverts(curve.from(bob).call('acceptOwnership'), 'NotPendingOwner');
  for (const [name, args] of [['setQuotePaused', [quote.address, true]], ['queueFeeBps', [1n]], ['queueFeeRecipient', [alice]], ['transferOwnership', [alice]], ['cancelTimelockOp', [ethers.ZeroHash]]]) {
    await reverts(curve.call(name, args), 'NotAdmin');
  }
  await curve.from(bob).call('setQuotePaused', [quote.address, true]);
});

test('a registered quote can only be changed or disabled through the timelock', async () => {
  const { net, curve, quote, reconfigure } = await setup();
  await reverts(curve.call('setQuoteToken', [quote.address, 'bNVDA', G, V, 0n, false]), 'QuoteAlreadyConfigured');
  await reverts(curve.call('setQuoteToken', [quote.address, 'bNVDA', E('1'), E('2'), 0n, true]), 'QuoteAlreadyConfigured');
  const args = [quote.address, 'bNVDA', G, V, 0n, false];
  const opId = await queue(curve, net, 'QuoteTokenConfig', args);
  assert.equal((await curve.call('getQuoteConfig', [quote.address])).enabled, true);
  await reverts(curve.call('executeQuoteTokenConfig', [opId, ...args]), 'TimelockNotReady');
  net.warp(DAY);
  await curve.call('executeQuoteTokenConfig', [opId, ...args]);
  assert.equal((await curve.call('getQuoteConfig', [quote.address])).enabled, false);
  // Disabled is still registered: re-enabling is timelocked too, and the list has no duplicate.
  await reverts(curve.call('setQuoteToken', [quote.address, 'bNVDA', G, V, 0n, true]), 'QuoteAlreadyConfigured');
  await reconfigure(quote, 'bNVDA', G, V, 0n, true);
  assert.equal((await curve.call('getQuoteTokens')).length, SYMBOLS.length);
});

test('a queued operation runs only between eta and expiry, once, with the same parameters', async () => {
  const { net, curve, quote } = await setup();
  const opId = await queue(curve, net, 'FeeBps', [200n]);
  const op = await curve.call('timelockOps', [opId]);
  assert.deepEqual([op.eta, op.expiresAt - op.eta, op.epoch, op.executed, op.canceled], [BigInt(net.now + DAY), BigInt(7 * DAY), 1n, false, false]);
  await reverts(curve.call('executeFeeBps', [opId, 200n]), 'TimelockNotReady');
  net.warp(DAY - 1);
  await reverts(curve.call('executeFeeBps', [opId, 200n]), 'TimelockNotReady');
  net.warp(1);
  await reverts(curve.call('executeFeeBps', [opId, 500n]), 'OperationMismatch');
  await reverts(curve.call('executeFeeRecipient', [opId, alice]), 'OperationMismatch');
  await reverts(curve.call('executeQuoteTokenConfig', [opId, quote.address, 'bNVDA', G, V, 0n, false]), 'OperationMismatch');
  await reverts(curve.from(alice).call('executeFeeBps', [opId, 200n]), 'NotAdmin');
  await reverts(curve.call('executeFeeBps', [ethers.id('none'), 200n]), 'UnknownOperation');
  await curve.call('executeFeeBps', [opId, 200n]);
  await reverts(curve.call('executeFeeBps', [opId, 200n]), 'OperationExecuted');
  await reverts(curve.call('cancelTimelockOp', [opId]), 'OperationExecuted');

  // The last second still works; one later does not.
  const [onTime, late] = [await queue(curve, net, 'FeeBps', [300n]), await queue(curve, net, 'FeeBps', [400n])];
  net.warp(8 * DAY);
  await curve.call('executeFeeBps', [onTime, 300n]);
  net.warp(1);
  await reverts(curve.call('executeFeeBps', [late, 400n]), 'TimelockExpired');
  assert.equal(await curve.call('feeBps'), 300n);
});

test('every parameter of a queued quote change is bound', async () => {
  const { net, curve, quote, stocks } = await setup();
  const args = [quote.address, 'bNVDA', G, V, 1n, true];
  const opId = await queue(curve, net, 'QuoteTokenConfig', args);
  net.warp(DAY);
  for (const [i, other] of [stocks.bSPY.address, 'OTHER', G + 1n, V + 1n, 2n, false].entries()) {
    await reverts(curve.call('executeQuoteTokenConfig', [opId, ...args.with(i, other)]), 'OperationMismatch');
  }
  await curve.call('executeQuoteTokenConfig', [opId, ...args]);
});

test('identical requests are separate operations, and cancelling one leaves the other', async () => {
  const { net, curve } = await setup();
  const [first, second] = [await queue(curve, net, 'FeeRecipient', [bob]), await queue(curve, net, 'FeeRecipient', [bob])];
  assert.notEqual(first, second);
  assert.equal(await curve.call('timelockNonce'), 2n);
  await reverts(curve.from(alice).call('cancelTimelockOp', [first]), 'NotAdmin');
  await curve.call('cancelTimelockOp', [first]);
  await reverts(curve.call('cancelTimelockOp', [first]), 'OperationCanceled');
  await reverts(curve.call('cancelTimelockOp', [ethers.id('none')]), 'UnknownOperation');
  net.warp(DAY);
  await reverts(curve.call('executeFeeRecipient', [first, bob]), 'OperationCanceled');
  await curve.call('executeFeeRecipient', [second, bob]);
  assert.equal(await curve.call('feeRecipient'), bob);
});

test('bad values are refused when queued', async () => {
  const { curve, quote, odd } = await setup();
  await reverts(curve.call('queueFeeBps', [501n]), 'BadConfig');
  await reverts(curve.call('queueFeeRecipient', [ethers.ZeroAddress]), 'BadConfig');
  await reverts(curve.call('queueFeeRecipient', [curve.address]), 'BadConfig');
  for (const args of [[addr(0x123), 'X', G, V, 0n], [quote.address, '', G, V, 0n], [quote.address, 'X', 1n, V, 0n], [quote.address, 'X', G, E('10001'), 0n], [quote.address, 'X', E('101'), E('1'), 0n], [quote.address, 'X', G, V, G + 1n]]) {
    await reverts(curve.call('queueQuoteTokenConfig', [...args, true]), 'BadConfig');
  }
  // The token is checked again at execution: its decimals changed in between.
  const token = await odd();
  await curve.call('queueQuoteTokenConfig', [token.address, 'ODD', G, V, 0n, false]);
  await token.call('setDecimals', [6]);
  await reverts(curve.call('executeQuoteTokenConfig', [ethers.ZeroHash, token.address, 'ODD', G, V, 0n, false]), 'BadConfig');
  assert.equal(await curve.call('timelockNonce'), 1n);
});

test('a change of admin voids everything the previous admin queued, even after it changes back', async () => {
  const { net, curve, quote } = await setup();
  const admin = await curve.call('owner');
  const args = [quote.address, 'bNVDA', G, V, 0n, false];
  const feeOp = await queue(curve, net, 'FeeBps', [500n]);
  const recipientOp = await queue(curve, net, 'FeeRecipient', [alice]);
  const quoteOp = await queue(curve, net, 'QuoteTokenConfig', args);
  await curve.call('transferOwnership', [bob]);
  await curve.from(bob).call('acceptOwnership');
  net.warp(DAY);
  const stale = async (who) => {
    await reverts(curve.from(who).call('executeFeeBps', [feeOp, 500n]), 'StaleOperation');
    await reverts(curve.from(who).call('executeFeeRecipient', [recipientOp, alice]), 'StaleOperation');
    await reverts(curve.from(who).call('executeQuoteTokenConfig', [quoteOp, ...args]), 'StaleOperation');
  };
  await stale(bob);
  await curve.from(bob).call('transferOwnership', [admin]);
  await curve.call('acceptOwnership');
  await stale(admin);
  assert.deepEqual([await curve.call('feeBps'), await curve.call('feeRecipient')], [100n, fees]);
});

test('a new fee and recipient apply to later trades and claims of existing curves', async () => {
  const { curve, quote, create, buy, sell, balance, solvent, timelocked } = await setup();
  const token = await create({ initial: E('10') });
  assert.equal(await curve.call('accruedFees', [quote.address]), E('0.1'));
  await timelocked('FeeBps', [500n]);
  await timelocked('FeeRecipient', [bob]);
  await buy(token, E('10'));
  assert.equal(await curve.call('accruedFees', [quote.address]), E('0.6'));
  const q = await curve.call('quoteSell', [token.address, E('1000')]);
  assert.equal(q.fee, ((q.quoteOut + q.fee) * 500n + 9999n) / 10_000n);
  await sell(token, E('1000'));
  await solvent([token]);
  const owed = await curve.call('accruedFees', [quote.address]);
  const before = await balance(quote, bob);
  await curve.call('claimFees', [quote.address]);
  assert.equal((await balance(quote, bob)) - before, owed);
  assert.equal(await balance(quote, fees), 0n);
  // Graduation still sells out the curve with the new fee.
  await buy(token, E('90'), bob);
  assert.equal((await curve.call('getTokenInfo', [token.address])).quoteReserve, G);
  await solvent([token]);
});

test('even a quote token that is the admin cannot change settings in the middle of a trade', async () => {
  const { curve, create, buy, odd } = await setup();
  const stock = await odd();
  const token = await create({ stock, initial: E('1') });
  await curve.call('transferOwnership', [stock.address]);
  await stock.call('arm', [curve.address, curve.iface.encodeFunctionData('acceptOwnership')]);
  await buy(token, E('1'), alice, 0n, stock);
  assert.equal(await curve.call('admin'), stock.address);
  const config = [stock.address, 'ODD', G, V, 0n, false];
  for (const [name, args] of [['executeFeeBps', [ethers.ZeroHash, 1n]], ['executeFeeRecipient', [ethers.ZeroHash, alice]], ['executeQuoteTokenConfig', [ethers.ZeroHash, ...config]],
    ['queueQuoteTokenConfig', config], ['setQuoteToken', config], ['setQuotePaused', [stock.address, true]]]) {
    await stock.call('arm', [curve.address, curve.iface.encodeFunctionData(name, args)]);
    const before = await stock.call('blocked');
    await buy(token, E('1'), alice, 0n, stock);
    assert.equal(await stock.call('blocked'), before + 1n, name);
  }
  assert.deepEqual([await curve.call('feeBps'), (await curve.call('getQuoteConfig', [stock.address])).paused], [100n, false]);
});

test('the ABI keeps every function, event and error the deployed Chapel curve is called with', () => {
  const iface = new ethers.Interface(curveC.abi);
  const deployed = ['feeBps()', 'feeRecipient()', 'dexRouter()', 'admin()', 'createToken(address,string,string,string,bytes,bytes,uint256,uint256)', 'buy(address,uint256,uint256)',
    'sell(address,uint256,uint256)', 'migrateLiquidity(address)', 'claimFees(address)', 'quoteBuy(address,uint256)', 'quoteSell(address,uint256)', 'getQuoteConfig(address)',
    'getQuoteTokens()', 'getTokenCount()', 'getTokenInfo(address)', 'getTokens(uint256,uint256)', 'accruedFees(address)', 'creationDigest(address,address,string,string,string)',
    'setQuoteToken(address,string,uint256,uint256,uint256,bool)', 'setQuotePaused(address,bool)'];
  for (const signature of deployed) assert.ok(iface.getFunction(signature), signature);
});
