import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAddress } from 'ethers';
import { MAINNET_BSTOCK_CONFIG, MAINNET_SLOT, MAINNET_STOCK_SYMBOLS, QUOTE_PAIRS, RISK_BADGE, mainnetQuoteConfig, quotePair } from './onchain/quote-pairs.ts';
import { STOCK_CURVE } from './onchain/stock-curve-deployment.ts';

test('the registry lists BNB and then the five blue-chip bStocks', () => {
  assert.deepEqual(QUOTE_PAIRS.map((p) => p.symbol), ['BNB', 'bNVDA', 'bAAPL', 'bMSFT', 'bTSLA', 'bSPY']);
  for (const p of QUOTE_PAIRS) {
    assert.equal(p.riskTier, RISK_BADGE);
    assert.equal(p.riskTier, 'Blue-Chip · Non-Rebasing Verified');
    assert.deepEqual([p.mainnetAddress, p.mainnetNote, p.decimals], [null, MAINNET_SLOT, 18]);
    assert.ok(Number(p.graduationThreshold) > 0);
  }
  assert.deepEqual(QUOTE_PAIRS.filter((p) => p.native).map((p) => p.symbol), ['BNB']);
});

test('testnet addresses are checksummed and distinct, or absent until deployed', () => {
  const addresses = QUOTE_PAIRS.map((p) => p.chapelTestnet).filter((a): a is string => a !== null);
  for (const a of addresses) assert.equal(a, getAddress(a));
  assert.equal(new Set(addresses).size, addresses.length);
  assert.equal(quotePair('BNB').chapelTestnet, null);
  // Either the whole stock deployment is recorded or none of it.
  assert.equal(addresses.length, STOCK_CURVE.address ? 5 : 0);
});

test('an unknown pair in a link falls back to BNB', () => {
  assert.equal(quotePair('bSPY').symbol, 'bSPY');
  for (const bad of [null, undefined, '', 'bGME', 'bnvda']) assert.equal(quotePair(bad).symbol, 'BNB');
});

test('each pair names its mainnet target, and mainnet is not deployed', () => {
  assert.deepEqual(QUOTE_PAIRS.map((p) => [p.symbol, p.mainnetSymbol, p.underlying]), [
    ['BNB', 'BNB', 'BNB'], ['bNVDA', 'NVDAB', 'NVIDIA'], ['bAAPL', 'AAPLB', 'Apple'], ['bMSFT', 'MSFTB', 'Microsoft'], ['bTSLA', 'TSLAB', 'Tesla'], ['bSPY', 'SPYB', 'S&P 500'],
  ]);
  const c = MAINNET_BSTOCK_CONFIG;
  assert.deepEqual([c.chainId, c.network, c.deployed, c.stockCurve], [56, 'bsc-mainnet', false, null]);
  assert.deepEqual(Object.keys(c.quotes), [...MAINNET_STOCK_SYMBOLS]);
  for (const q of Object.values(c.quotes)) assert.deepEqual([q.address, q.status, quotePair(q.testnetSymbol).mainnetSymbol], [null, 'pending-mainnet-deployment', q.mainnetSymbol]);
});

test('mainnet counts as deployed only with the curve and all five addresses; bad addresses are refused', () => {
  const at = (n: number) => '0x' + String(n).repeat(40);
  const one = mainnetQuoteConfig({ stockCurve: at(9), quotes: { NVDAB: { address: at(1) } } });
  assert.deepEqual([one.deployed, one.quotes.NVDAB.status, one.quotes.SPYB.status], [false, 'configured', 'pending-mainnet-deployment']);
  const quotes = Object.fromEntries(MAINNET_STOCK_SYMBOLS.map((s, i) => [s, { address: at(i + 1) }]));
  assert.equal(mainnetQuoteConfig({ quotes }).deployed, false);
  assert.equal(mainnetQuoteConfig({ stockCurve: at(9), quotes }).deployed, true);
  for (const bad of ['0x123', '', at(0)]) assert.throws(() => mainnetQuoteConfig({ stockCurve: bad }));
  assert.equal(MAINNET_BSTOCK_CONFIG.deployed, false);
});
