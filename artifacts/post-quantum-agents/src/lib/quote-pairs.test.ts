import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAddress } from 'ethers';
import { MAINNET_SLOT, QUOTE_PAIRS, RISK_BADGE, quotePair } from './onchain/quote-pairs.ts';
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
