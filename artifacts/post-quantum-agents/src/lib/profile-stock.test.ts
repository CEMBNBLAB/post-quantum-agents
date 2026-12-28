import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mainnetTarget, mergeProfile, pairLabel, quoteSymbolOf, stockPositions, tradeLink } from './profile-stock.ts';
import { STOCK_CURVE } from './onchain/stock-curve-deployment.ts';

const me = '0x00000000000000000000000000000000000a11cE';
const quotes = { bNVDA: '0x' + 'A'.repeat(40), bSPY: '0x' + 'B'.repeat(40), bAAPL: null };
const token = (address: string, creator: string, quoteToken: string) => ({ address, creator, quoteToken }) as never;

test('quote tokens map to their symbols, whatever the letter case', () => {
  assert.equal(quoteSymbolOf(quotes.bSPY.toLowerCase(), quotes), 'bSPY');
  assert.equal(quoteSymbolOf('0x' + 'c'.repeat(40), quotes), null);
  for (const [symbol, address] of Object.entries(STOCK_CURVE.quotes)) assert.equal(quoteSymbolOf(address!, STOCK_CURVE.quotes), symbol);
});

test('stock tokens link to their own board; BNB links are unchanged', () => {
  assert.equal(tradeLink('0xabc', 'bNVDA'), '/launchpad?quote=bNVDA&token=0xabc');
  assert.equal(tradeLink('0xabc'), '/launchpad?token=0xabc');
  assert.deepEqual([pairLabel(), pairLabel('bTSLA')], ['BNB', 'bTSLA']);
  assert.deepEqual([mainnetTarget('bNVDA'), mainnetTarget('bSPY'), mainnetTarget(), mainnetTarget('BNB'), mainnetTarget('toString')], ['NVDAB', 'SPYB', null, null, null]);
});

test('only tokens the address launched or holds are kept, and unread balances are counted', async () => {
  const tokens = [
    token('0x1', me.toLowerCase(), quotes.bNVDA), token('0x2', '0xother', quotes.bSPY), token('0x3', '0xother', quotes.bNVDA),
    token('0x4', '0xother', '0x' + 'c'.repeat(40)), token('0x5', '0xother', quotes.bNVDA), token('0x6', me, quotes.bSPY),
  ];
  const balances: Record<string, bigint> = { '0x1': 0n, '0x2': 7n, '0x3': 0n, '0x4': 9n };
  const out = await stockPositions(tokens, me, quotes, async (a) => {
    if (!(a in balances)) throw new Error('rpc');
    return balances[a]!;
  });
  assert.deepEqual(out.positions.map((p) => [p.token.address, p.quote, p.launched, p.balance]), [['0x1', 'bNVDA', true, 0n], ['0x2', 'bSPY', false, 7n], ['0x6', 'bSPY', true, 0n]]);
  assert.equal(out.missing, 2);
});

test('merging keeps the BNB positions first and survives a missing stock read', () => {
  const bnb = { positions: [{ token: token('0xb', me, ''), balance: 1n, rewards: null, launched: true }], curveFees: 5n, missing: 0 };
  assert.equal(mergeProfile(bnb, undefined), bnb);
  const merged = mergeProfile(bnb, { positions: [{ ...bnb.positions[0]!, quote: 'bNVDA' }], missing: 1 });
  assert.deepEqual([merged.positions.map((p) => p.quote), merged.curveFees, merged.missing], [[undefined, 'bNVDA'], 5n, 0]);
});
