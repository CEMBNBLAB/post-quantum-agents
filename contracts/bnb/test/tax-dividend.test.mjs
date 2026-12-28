import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import { addr, chain, keys, reverts, sign } from './evm.mjs';

const curveC = compile('PQBondingCurve');
const tokenC = compile('PQTaxDividendToken');
const trackerC = compile('PQDividendTracker');
const factoryC = compile('PQTaxTokenFactory');
const mock = (name) => compile('test/CurveMocks', name);
const E = ethers.parseEther;
const V = E('1.5');
const G = E('3');
const TOTAL = 1_000_000_000n * 10n ** 18n;
const CURVE = 800_000_000n * 10n ** 18n;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const DAY = 86400;
const [alice, bob, carol, fees, creator] = [addr(0xa11ce), addr(0xb0b), addr(0xca401), addr(0xfee), addr(0xc4ea704)];

const config = (over = {}) => ({
  buyTaxBps: 500, sellTaxBps: 1000, creatorFeeRecipient: creator, creatorBps: 4000, dividendBps: 3000, burnBps: 2000, lpBps: 1000,
  minimumShareBalance: E('10000'), antiFarmerDuration: 0, ...over,
});

async function setup() {
  const net = await chain();
  const wbnb = await net.deploy(mock('MockWBNB'));
  const router = await net.deploy(mock('MockRouter'), [wbnb.address]);
  const factory = await net.deploy(factoryC);
  const curve = await net.deploy(curveC, [V, G, 100n, fees, router.address, factory.address]);
  for (const who of [alice, bob, carol]) await net.send(who, E('100'));

  const launch = async (over = {}, { value = 0n, from = alice } = {}) => {
    await curve.from(from).call('createTaxToken', ['Tax', 'TAX', '', config(over), ethers.ZeroHash, '0x', '0x'], value);
    const count = await curve.call('getTokenCount');
    const info = (await curve.call('getTokens', [count - 1n, 1]))[0];
    const token = net.at(info.token, tokenC.abi);
    const tracker = net.at(info.tax.dividendTracker, trackerC.abi);
    return { token, tracker };
  };
  const buy = (token, value, who = alice, min = 0n) => curve.from(who).call('buy', [token.address, min], value);
  const sell = async (token, amount, who = alice, min = 0n) => {
    await token.from(who).call('approve', [curve.address, amount]);
    return curve.from(who).call('sell', [token.address, amount, min]);
  };
  const info = (token) => curve.call('getTokenInfo', [token.address]);
  const held = (token, who) => token.call('balanceOf', [who]);
  /** The curve's balance is exactly what it owes, and x * y never falls below where it began. */
  const solvent = async (...tokens) => {
    let owed = (await curve.call('accruedFees')) + (await curve.call('totalCreatorAccrued')) + (await curve.call('totalExtraLpBnb'));
    const vT = await curve.call('virtualTokenReserve');
    for (const token of tokens) {
      const i = await info(token);
      if (!i.graduated) {
        assert.ok((V + i.bnbReserve) * (vT - i.tokensSold) >= V * vT, 'product fell');
        assert.equal(await held(token, curve.address), TOTAL - i.tokensSold);
      }
      owed += i.bnbReserve;
    }
    assert.equal(await net.balance(curve.address), owed);
  };
  const migrate = async (token) => {
    await curve.call('migrateLiquidity', [token.address]);
    const pair = net.at(await router.call('getPair', [token.address, wbnb.address]), mock('MockPair').abi);
    return pair;
  };
  const graduate = async (token) => {
    await buy(token, E('20'), carol);
    return migrate(token);
  };
  return { net, wbnb, router, factory, curve, launch, buy, sell, info, held, solvent, graduate, migrate };
}

test('a tax launch is free, fixes its settings and excludes the contracts from rewards', async () => {
  const { net, curve, router, launch, info, held } = await setup();
  const before = await net.balance(alice);
  const { token, tracker } = await launch();
  assert.equal(await net.balance(alice), before);
  assert.equal(await held(token, curve.address), TOTAL);
  const i = await info(token);
  assert.deepEqual(
    [i.tax.isTaxToken, i.tax.buyTaxBps, i.tax.sellTaxBps, i.tax.maxBuyTaxBps, i.tax.maxSellTaxBps, i.tax.creatorBps, i.tax.dividendBps, i.tax.burnBps, i.tax.lpBps, i.tax.creatorFeeRecipient, i.tax.taxAdmin],
    [true, 500n, 1000n, 500n, 1000n, 4000n, 3000n, 2000n, 1000n, creator, alice]);
  for (const who of [ethers.ZeroAddress, DEAD, curve.address, token.address, tracker.address, router.address]) {
    assert.equal(await tracker.call('isExcluded', [who]), true, who);
  }
  assert.equal(await tracker.call('totalShares'), 0n);
});

test('bad tax settings are refused', async () => {
  const { launch } = await setup();
  for (const over of [
    { buyTaxBps: 1001 }, { sellTaxBps: 1001 }, { lpBps: 999 }, { lpBps: 1001 },
    { creatorFeeRecipient: ethers.ZeroAddress }, { antiFarmerDuration: 365 * DAY + 1 }, { minimumShareBalance: 1n }, { minimumShareBalance: E('10000001') },
  ]) await reverts(launch(over), 'BadTaxConfig');
  await launch({ creatorFeeRecipient: ethers.ZeroAddress, creatorBps: 0, dividendBps: 7000 });
  await launch({ buyTaxBps: 0, sellTaxBps: 0, creatorBps: 0, dividendBps: 0, burnBps: 0, lpBps: 0 });
  const { tracker } = await launch({ minimumShareBalance: 0, antiFarmerDuration: 365 * DAY });
  assert.equal(await tracker.call('minimumShareBalance'), E('10000'));
});

test('a curve buy pays 1% + 0.3% + tax, each part lands where it should and the price stays pure', async () => {
  const { curve, launch, buy, info, held, solvent } = await setup();
  const { token } = await launch();
  const quote = await curve.call('quoteBuy', [token.address, E('1')]);
  await buy(token, E('1'));
  assert.equal(quote.fee, E('0.063')); // 1% + 0.3% + 5%
  assert.equal(await curve.call('accruedFees'), E('0.013'));
  assert.equal(await curve.call('creatorAccruedFees', [creator]), E('0.02'));
  assert.equal(await curve.call('extraLpBnb', [token.address]), E('0.005'));
  // 0.937 of the payment plus the 0.01 burn share enter the reserve, as one buy would.
  const i = await info(token);
  assert.equal(i.bnbReserve, E('0.947'));
  const vT = await curve.call('virtualTokenReserve');
  assert.equal(i.tokensSold, vT * E('0.947') / (V + E('0.947')));
  assert.equal(await held(token, alice), vT * E('0.937') / (V + E('0.937')));
  assert.equal(await held(token, DEAD), i.tokensSold - quote.tokensOut);
  await solvent(token);
});

test('a curve sell pays the sell tax and buys back the burn share', async () => {
  const { net, curve, launch, buy, sell, info, held, solvent } = await setup();
  const { token } = await launch();
  await buy(token, E('1'));
  const [accrued, dead, amount] = [await curve.call('accruedFees'), await held(token, DEAD), (await held(token, alice)) / 2n];
  const reserve = (await info(token)).bnbReserve;
  const quote = await curve.call('quoteSell', [token.address, amount]);
  const before = await net.balance(alice);
  await sell(token, amount);
  assert.equal((await net.balance(alice)) - before, quote.bnbOut);
  const gross = quote.bnbOut + quote.fee;
  assert.equal((await curve.call('accruedFees')) - accrued, (gross + 99n) / 100n + gross * 30n / 10_000n);
  assert.equal(reserve - (await info(token)).bnbReserve, gross - gross / 10n * 2000n / 10_000n);
  assert.ok((await held(token, DEAD)) > dead);
  await solvent(token);
});

test('many uneven trades on taxed and standard tokens keep both curves solvent', async () => {
  const { net, curve, launch, buy, sell, info, held, solvent } = await setup();
  const { token } = await launch();
  await curve.call('createToken', ['Std', 'STD', '', '0x', '0x', 0]);
  const std = (await curve.call('getTokens', [1, 1]))[0].token;
  const plain = net.at(std, tokenC.abi);
  for (let i = 1n; i <= 15n; i++) {
    for (const t of [token, plain]) await buy(t, 10n ** 16n + i * 7919n, i % 2n ? alice : bob);
    const amount = (await held(token, alice)) / (i + 1n);
    if (amount) await sell(token, amount);
    await solvent(token, plain);
  }
  await buy(token, E('20'), bob);
  const i = await info(token);
  assert.equal(i.graduated, true);
  assert.equal(i.bnbReserve, G);
  assert.ok(i.tokensSold <= CURVE);
});

test('graduating a taxed token refunds the excess and every split keeps the books exact', async () => {
  for (const over of [{}, { burnBps: 10_000, creatorBps: 0, dividendBps: 0, lpBps: 0 }, { lpBps: 10_000, creatorBps: 0, dividendBps: 0, burnBps: 0 }, { buyTaxBps: 0 }]) {
    for (const value of [E('20'), G + E('0.3') + 12345n]) {
      const { net, curve, launch, buy, info, solvent } = await setup();
      const { token } = await launch(over);
      await buy(token, E('0.5') + 7n);
      const quote = await curve.call('quoteBuy', [token.address, value]);
      const before = await net.balance(bob);
      await buy(token, value, bob);
      assert.equal(before - (await net.balance(bob)), value - quote.refund);
      const i = await info(token);
      if (quote.graduates) assert.equal(i.bnbReserve, G);
      assert.ok(i.tokensSold <= CURVE);
      await solvent(token);
    }
  }
});

test('the tax can only go down, and renouncing ends it', async () => {
  const { curve, launch, buy, info } = await setup();
  const { token } = await launch();
  const admin = token.from(alice);
  await reverts(token.from(bob).call('lowerTax', [0, 0]), 'OnlyTaxAdmin');
  await reverts(admin.call('lowerTax', [501, 1000]), 'BadTaxConfig');
  await reverts(admin.call('lowerTax', [500, 1001]), 'BadTaxConfig');
  await admin.call('lowerTax', [200, 300]);
  await reverts(admin.call('lowerTax', [500, 300]), 'BadTaxConfig'); // not back up to the launch ceiling
  assert.equal((await curve.call('quoteBuy', [token.address, E('1')])).fee, E('0.033'));
  assert.equal((await info(token)).tax.maxBuyTaxBps, 500n);
  await admin.call('renounceTax');
  assert.equal(await token.call('taxAdmin'), ethers.ZeroAddress);
  assert.equal((await curve.call('quoteBuy', [token.address, E('1')])).fee, E('0.01')); // no protocol cut without tax
  await buy(token, E('1'));
  assert.equal(await curve.call('totalCreatorAccrued'), 0n);
  await reverts(admin.call('lowerTax', [0, 0]), 'OnlyTaxAdmin');
});

test('a creator recipient that refuses BNB cannot block trades or migration', async () => {
  const { net, curve, launch, buy, sell, held, graduate, solvent } = await setup();
  const refuser = await net.deploy(mock('RevertingRecipient'));
  const { token } = await launch({ creatorFeeRecipient: refuser.address });
  await buy(token, E('1'));
  await sell(token, (await held(token, alice)) / 2n);
  await reverts(curve.call('claimCreatorFeesFor', [refuser.address]), 'TransferFailed');
  const pair = await graduate(token);
  await token.from(alice).call('transfer', [pair.address, await held(token, alice)]);
  await pair.call('give', [token.address, bob, E('1000000')]);
  assert.ok((await curve.call('creatorAccruedFees', [refuser.address])) > 0n);
  await solvent(token);
});

test('creator fees are pulled, once, by the recipient or for it, and cannot be re-entered', async () => {
  const { net, curve, launch, buy } = await setup();
  const attacker = await net.deploy(mock('ClaimReenterer'));
  const { token } = await launch({ creatorFeeRecipient: attacker.address });
  await buy(token, E('1'));
  await attacker.from(alice).call('claim', [curve.address, false]);
  assert.equal(await net.balance(attacker.address), E('0.02'));
  assert.equal(await attacker.call('attempts'), 2n);
  assert.equal(await attacker.call('succeeded'), 0n);
  await reverts(curve.call('claimCreatorFeesFor', [attacker.address]), 'NothingToWithdraw');
  const { token: second } = await launch();
  await buy(second, E('1'));
  await curve.from(bob).call('claimCreatorFeesFor', [creator]);
  assert.equal(await net.balance(creator), E('0.02'));
  assert.equal(await curve.call('totalCreatorAccrued'), 0n);
});

test('holders share rewards by balance; earlier rewards wait for the first holder', async () => {
  const { net, curve, launch, buy, held } = await setup();
  const { token, tracker } = await launch();
  // Nobody holds anything when the first buy pays its share: it is parked, not lost.
  await buy(token, E('0.2'), alice);
  assert.equal(await tracker.call('pendingUndistributed'), E('0.003'));
  assert.equal(await tracker.call('totalDividendsDistributed'), 0n);
  await buy(token, E('0.2'), bob); // folds the parked share in, for alice alone
  assert.equal(await tracker.call('pendingUndistributed'), 0n);
  assert.ok(E('0.006') - (await tracker.call('claimableDividendOf', [alice])) < 2n);
  assert.equal(await tracker.call('claimableDividendOf', [bob]), 0n);

  const [a, b] = [await held(token, alice), await held(token, bob)];
  const before = [await tracker.call('claimableDividendOf', [alice]), await tracker.call('claimableDividendOf', [bob])];
  await tracker.from(carol).call('distribute', [], E('1'));
  const gained = [(await tracker.call('claimableDividendOf', [alice])) - before[0], (await tracker.call('claimableDividendOf', [bob])) - before[1]];
  assert.ok(gained[0] - E('1') * a / (a + b) <= 1n && E('1') * a / (a + b) - gained[0] <= 1n);
  assert.ok(gained[1] - E('1') * b / (a + b) <= 1n && E('1') * b / (a + b) - gained[1] <= 1n);
  assert.equal(await tracker.call('claimableDividendOf', [curve.address]), 0n);
  assert.equal(await tracker.call('claimableDividendOf', [DEAD]), 0n);

  const owed = await tracker.call('claimableDividendOf', [alice]);
  const balance = await net.balance(alice);
  await tracker.from(alice).call('claimDividend');
  assert.equal((await net.balance(alice)) - balance, owed);
  assert.equal(await tracker.call('withdrawnDividendOf', [alice]), owed);
  assert.equal(await tracker.call('accumulativeDividendOf', [alice]), owed);
  await reverts(tracker.from(alice).call('claimDividend'), 'NothingToClaim');
  const bobs = await tracker.call('claimableDividendOf', [bob]);
  const bobBefore = await net.balance(bob);
  await tracker.from(carol).call('claimDividendFor', [bob]);
  assert.equal((await net.balance(bob)) - bobBefore, bobs);
  await reverts(tracker.from(alice).call('setBalance', [alice, TOTAL]), 'OnlyToken');
  await reverts(tracker.from(alice).call('exclude', [bob]), 'OnlyToken');
});

test('a balance under the minimum earns nothing', async () => {
  const { launch, buy, held } = await setup();
  const { token, tracker } = await launch({ minimumShareBalance: E('10000000') });
  await buy(token, E('0.001'), bob);
  await buy(token, E('0.5'), alice);
  assert.ok((await held(token, bob)) < E('10000000'));
  await tracker.from(carol).call('distribute', [], E('1'));
  assert.equal(await tracker.call('claimableDividendOf', [bob]), 0n);
  assert.equal(await tracker.call('totalShares'), await held(token, alice));
});

test('claimDividend cannot be re-entered', async () => {
  const { net, curve, launch } = await setup();
  const attacker = await net.deploy(mock('ClaimReenterer'));
  const { token, tracker } = await launch();
  await net.send(alice, E('10'));
  await attacker.from(alice).call('buy', [curve.address, token.address], E('1'));
  await tracker.from(carol).call('distribute', [], E('1'));
  const owed = await tracker.call('claimableDividendOf', [attacker.address]);
  assert.ok(owed > E('1'));
  await attacker.from(alice).call('claim', [tracker.address, true]);
  assert.equal(await net.balance(attacker.address), owed);
  assert.equal(await attacker.call('attempts'), 2n);
  assert.equal(await attacker.call('succeeded'), 0n);
});

test('flash farmers get nothing; patient holders do, and dust cannot reset their clock', async () => {
  const { net, launch, buy, sell, held } = await setup();
  const { token, tracker } = await launch({ antiFarmerDuration: DAY });
  await buy(token, E('0.3'), alice);
  await tracker.from(carol).call('distribute', [], E('0.1'));
  assert.equal(await tracker.call('claimableDividendOf', [alice]), 0n); // not held long enough yet
  net.warp(DAY);
  const earned = await tracker.call('claimableDividendOf', [alice]);
  assert.ok(earned > 0n);

  await buy(token, E('1'), bob); // bob arrives, then tries to take a share of a large reward and leave
  await tracker.from(carol).call('distribute', [], E('1'));
  assert.equal(await tracker.call('claimableDividendOf', [bob]), 0n);
  const locked = await tracker.call('lockedDividendOf', [bob]);
  assert.ok(locked > 0n);
  await reverts(tracker.from(bob).call('claimDividend'), 'NothingToClaim');
  await sell(token, await held(token, bob), bob); // leaving early forfeits everything locked
  assert.equal(await tracker.call('lockedDividendOf', [bob]), 0n);
  net.warp(DAY);
  assert.equal(await tracker.call('claimableDividendOf', [bob]), 0n);
  await reverts(tracker.from(bob).call('claimDividend'), 'NothingToClaim');

  // Alice's rewards are safe, including after someone buys a crumb for her account.
  assert.ok((await tracker.call('claimableDividendOf', [alice])) > earned);
});

test('a long-held crumb cannot vouch for a large new balance', async () => {
  const { net, launch, buy, held } = await setup();
  const { token, tracker } = await launch({ antiFarmerDuration: DAY });
  await buy(token, E('0.0001'), alice);
  const crumb = await held(token, alice);
  assert.ok(crumb >= E('10000'));
  net.warp(300 * DAY);
  await buy(token, E('2'), alice);
  assert.ok(Number(await tracker.call('eligibleAt', [alice])) > net.now + DAY - 200);
});

test('migration opens transfers, moves reserve plus auto-LP to the pool and excludes the pair', async () => {
  const { net, wbnb, curve, launch, buy, held, info, migrate, solvent } = await setup();
  const { token, tracker } = await launch();
  await buy(token, E('1'));
  await reverts(token.from(alice).call('transfer', [bob, 1n]), 'TransfersLocked');
  await reverts(token.from(alice).call('unlock', [bob]), 'OnlyCurve');
  await buy(token, E('20'), carol);
  const total = (await info(token)).bnbReserve + (await curve.call('extraLpBnb', [token.address]));
  assert.ok(total > G);
  const pair = await migrate(token);
  assert.equal(await wbnb.call('balanceOf', [pair.address]), total);
  assert.equal(await token.call('dexPair'), pair.address);
  assert.equal(await tracker.call('isExcluded', [pair.address]), true);
  assert.equal(await tracker.call('sharesOf', [pair.address]), 0n);
  assert.equal(await pair.call('balanceOf', [DEAD]), await pair.call('totalSupply'));
  assert.equal(await curve.call('totalExtraLpBnb'), 0n);
  assert.equal(await tracker.call('totalShares'), (await held(token, alice)) + (await held(token, carol)));
  assert.equal(await net.balance(curve.address), (await curve.call('accruedFees')) + (await curve.call('totalCreatorAccrued')));
  await solvent(token);
});

test('after migration pool buys and sells are taxed, wallet transfers are not', async () => {
  const { launch, held, graduate } = await setup();
  const { token } = await launch();
  const pair = await graduate(token);
  const value = E('100000');
  await token.from(carol).call('transfer', [alice, value]);
  assert.equal(await held(token, alice), value); // wallet to wallet

  const dead = await held(token, DEAD);
  await pair.call('give', [token.address, bob, value]); // a buy
  assert.equal(await held(token, bob), value - value * 530n / 10_000n);
  assert.equal((await held(token, DEAD)) - dead, value * 500n / 10_000n * 2000n / 10_000n);

  const inPair = await held(token, pair.address);
  await token.from(alice).call('transfer', [pair.address, value]); // a sell
  assert.equal((await held(token, pair.address)) - inPair, value - value * 1030n / 10_000n);
  assert.equal(await token.call('pendingProtocolTokens'), value * 60n / 10_000n);
});

test('a sell swaps the collected tax and pays protocol, creator, holders and liquidity', async () => {
  const { net, router, curve, launch, held, graduate, solvent } = await setup();
  const { token, tracker } = await launch();
  const pair = await graduate(token);
  const big = E('20000000');
  await token.from(carol).call('transfer', [pair.address, big]); // collects well over the threshold
  const [accrued, shared, lp] = [await curve.call('accruedFees'), await tracker.call('totalDividendsDistributed'), await pair.call('totalSupply')];
  const pendingBefore = await token.call('pendingCreatorTokens');

  // A router that fails leaves the sell working and the tax waiting.
  await router.call('setBroken', [true]);
  await token.from(carol).call('transfer', [pair.address, E('1000')]);
  assert.ok((await token.call('pendingCreatorTokens')) >= pendingBefore);
  assert.equal(await curve.call('accruedFees'), accrued);

  await router.call('setBroken', [false]);
  await token.from(carol).call('transfer', [pair.address, E('1000')]);
  assert.ok((await curve.call('accruedFees')) > accrued);
  assert.ok((await tracker.call('totalDividendsDistributed')) > shared);
  assert.ok((await pair.call('totalSupply')) > lp);
  assert.ok((await token.call('pendingCreatorTokens')) < pendingBefore);
  const owed = await token.call('claimableCreatorFees', [creator]);
  assert.ok(owed > 0n);
  assert.ok((await net.balance(token.address)) >= owed + (await token.call('pendingLpBnb')));
  await solvent(token);
  const before = await net.balance(creator);
  await token.from(bob).call('claimCreatorFeesFor', [creator]);
  assert.equal((await net.balance(creator)) - before, owed);
  await reverts(token.from(creator).call('claimCreatorFees'), 'NothingToClaim');
});

test('a reverting creator recipient cannot block DEX swaps either', async () => {
  const { net, launch, held, graduate } = await setup();
  const refuser = await net.deploy(mock('RevertingRecipient'));
  const { token } = await launch({ creatorFeeRecipient: refuser.address });
  const pair = await graduate(token);
  await token.from(carol).call('transfer', [pair.address, E('20000000')]);
  await token.from(carol).call('transfer', [pair.address, E('1000')]);
  assert.ok((await token.call('claimableCreatorFees', [refuser.address])) > 0n);
  await reverts(token.from(bob).call('claimCreatorFeesFor', [refuser.address]), 'TransferFailed');
  assert.ok((await held(token, pair.address)) > 0n);
});

test('the creator attestation covers the tax settings', async () => {
  const { curve, info } = await setup();
  const k = keys();
  const digest = await curve.call('taxCreationDigest', [alice, 'Tax', 'TAX', '', config()]);
  const sig = sign(k, digest);
  const create = (cfg, hash = k.hash, from = alice) => curve.from(from).call('createTaxToken', ['Tax', 'TAX', '', cfg, hash, k.publicKey, sig]);
  await reverts(create(config({ sellTaxBps: 900 })), 'BadPqSignature');
  await reverts(create(config(), ethers.ZeroHash), 'BadPqSignature');
  await reverts(create(config(), k.hash, bob), 'BadPqSignature');
  await reverts(curve.call('createTaxToken', ['Tax', 'TAX', '', config(), k.hash, '0x', '0x']), 'BadPqSignature');
  await create(config());
  const i = await info({ address: (await curve.call('getTokens', [0, 1]))[0].token });
  assert.equal(i.pqVerified, true);
  assert.equal(i.pqKeyHash, k.hash);
});

test('claiming creator fees from the token cannot be re-entered either', async () => {
  const { net, launch, graduate } = await setup();
  const attacker = await net.deploy(mock('ClaimReenterer'));
  const { token } = await launch({ creatorFeeRecipient: attacker.address });
  const pair = await graduate(token);
  await token.from(carol).call('transfer', [pair.address, E('20000000')]);
  await token.from(carol).call('transfer', [pair.address, E('1000')]);
  const owed = await token.call('claimableCreatorFees', [attacker.address]);
  await attacker.from(alice).call('claim', [token.address, false]);
  assert.equal(await net.balance(attacker.address), owed);
  assert.equal(await attacker.call('attempts'), 2n);
  assert.equal(await attacker.call('succeeded'), 0n);
});
