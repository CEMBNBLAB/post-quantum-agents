import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BURNS, fromWei, groupDigits, ledgerView, parseBurns, parseFlywheel } from './burns.ts';

const report = {
  chainId: 56, source: 'live', totalBurned: { raw: '2947383296948033323957579' }, totalSupply: { raw: '1000000000000000000000000000' },
  ledgerMatchesDeadBalance: true, updatedAt: '2026-12-29T23:00:00.000Z', burns: BURNS,
};

test('the built-in ledger alone gives the burn totals', () => {
  const v = ledgerView();
  assert.deepEqual([v.source, v.burned, v.net, v.totalSupply, v.percent, v.matches], ['ledger-fallback', '2947383.30', '997052616.70', '1000000000.00', '0.2947', null]);
  assert.deepEqual(v.burns.map((b) => [b.index, b.amount, b.amountExact, b.block, b.date]), [
    [1, '1068230.72', '1068230.7181264437', 141849723, '2026-12-27'],
    [2, '1192792.12', '1192792.1185449236', 141971986, '2026-12-28'],
    [3, '686360.46', '686360.4602766659', 142257832, '2026-12-29'],
  ]);
  for (const b of v.burns) assert.match(b.tx, /^0x[0-9a-f]{64}$/);
});

test('an API answer is read with the same rounding', () => {
  const v = parseBurns(report);
  assert.deepEqual([v.source, v.burned, v.percent, v.matches, v.updatedAt], ['live', '2947383.30', '0.2947', true, report.updatedAt]);
});

test('a broken answer is refused, and broken ledger rows fall back to the built-in ledger', () => {
  for (const bad of [null, {}, { ...report, chainId: 97 }, { ...report, source: 'guess' }, { ...report, totalBurned: { raw: '-1' } }, { ...report, totalSupply: { raw: '1' } }]) {
    assert.throws(() => parseBurns(bad));
  }
  assert.deepEqual(parseBurns({ ...report, burns: [{ tx: 'javascript:alert(1)' }] }).burns, BURNS);
});

test('digits are grouped for English and Turkish without floats', () => {
  assert.equal(groupDigits('2261022.84', 'en'), '2,261,022.84');
  assert.equal(groupDigits('997738977.16', 'tr'), '997.738.977,16');
  assert.equal(groupDigits('123456789012345678.90', 'en'), '123,456,789,012,345,678.90');
});

const splitter = `0x${'5a'.repeat(20)}`;
const live = {
  status: 'live', splitterAddress: splitter, split: { buybackBps: 5000, devBps: 3000, relayerBps: 2000, minBuybackBps: 2500 },
  onChainStats: { epochs: '3', totalBnbProcessed: '9000000000000000000', totalBuybackBnb: '4500000000000000000', totalPqaBurned: '12345000000000000000000' },
};

test('a missing or malformed flywheel is shown as staged', () => {
  assert.equal(ledgerView().flywheel.status, 'staged-ready');
  assert.equal(parseBurns(report).flywheel.status, 'staged-ready');
  for (const bad of [null, {}, 'live', { status: 'live' }, { ...live, splitterAddress: 'javascript:alert(1)' }, { ...live, splitterAddress: `0x${'0'.repeat(40)}` }, { ...live, status: 'staged-ready' }]) {
    const f = parseFlywheel(bad);
    assert.deepEqual([f.status, f.splitterAddress, f.onChainStats.epochs], ['staged-ready', null, '0']);
  }
});

test('a live flywheel keeps its address and counters, and refuses impossible values', () => {
  const f = parseBurns({ ...report, flywheel: live }).flywheel;
  assert.deepEqual([f.status, f.splitterAddress, f.onChainStats], ['live', splitter, live.onChainStats]);
  assert.equal(f.revenueSources.length, 4);
  assert.deepEqual(parseFlywheel({ ...live, split: { buybackBps: 2500, devBps: 5000, relayerBps: 2500 } }).split.buybackBps, 2500);
  assert.equal(parseFlywheel({ ...live, split: { buybackBps: 1000, devBps: 7000, relayerBps: 2000 } }).split.buybackBps, 5000);
  assert.equal(parseFlywheel({ ...live, onChainStats: { ...live.onChainStats, epochs: '-1' } }).onChainStats.totalPqaBurned, '0');
  assert.deepEqual([fromWei('0', 4), fromWei('4500000000000000000', 4), fromWei('12345000000000000000000', 2)], ['0.0000', '4.5000', '12345.00']);
});
