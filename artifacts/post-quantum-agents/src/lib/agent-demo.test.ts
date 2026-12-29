import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEMO_POLICY, DEMO_START, DEMO_UNKNOWN, ETH, demoDeposit, demoDepositData, demoPay, demoPayToken, demoSelfCall, demoUnfreeze, formatTbnb, parseTbnb,
} from './agent-demo.ts';

test('the demo story: pay, strike for the limit, strike and freeze for a stranger', () => {
  const paid = demoPay(DEMO_START, DEMO_POLICY.shop, ETH / 20n);
  assert.equal(paid.outcome.kind, 'paid');
  const over = demoPay(paid.state, DEMO_POLICY.shop, ETH / 5n);
  assert.deepEqual(over.outcome, { kind: 'strike', reason: 'OVER_LIMIT', frozeNow: false });
  const stranger = demoPay(over.state, DEMO_UNKNOWN, ETH / 20n);
  assert.deepEqual(stranger.outcome, { kind: 'strike', reason: 'TARGET_NOT_ALLOWED', frozeNow: true });
  assert.equal(demoPay(stranger.state, DEMO_POLICY.shop, 1n).outcome.kind, 'refused');
  assert.equal(stranger.state.balance, ETH - ETH / 20n);
  const open = demoUnfreeze(stranger.state);
  assert.equal(demoPay(open, DEMO_POLICY.shop, 1n).outcome.kind, 'paid');
});

test('the daily cap is a breach of its own, and amounts parse exactly', () => {
  let state = DEMO_START;
  for (const value of [DEMO_POLICY.perPayment, DEMO_POLICY.perPayment]) state = demoPay(state, DEMO_POLICY.shop, value).state;
  assert.deepEqual(demoPay(state, DEMO_POLICY.shop, DEMO_POLICY.perPayment).outcome, { kind: 'strike', reason: 'OVER_PERIOD_LIMIT', frozeNow: false });
  assert.equal(parseTbnb('0,05'), ETH / 20n);
  assert.equal(parseTbnb('1e3'), null);
  assert.equal(parseTbnb('-1'), null);
  assert.equal(formatTbnb(ETH / 20n), '0.05');
  assert.equal(formatTbnb(2n * ETH), '2');
});

test('v7: a token payment and a deposit share the token caps, and the approval ends at zero', () => {
  const paid = demoPayToken(DEMO_START, DEMO_POLICY.shop, 10n * ETH);
  assert.equal(paid.outcome.kind, 'paid');
  const deposit = demoDeposit(paid.state, 8n * ETH);
  assert.equal(deposit.outcome.kind, 'deposited');
  assert.deepEqual([deposit.state.usdt, deposit.state.usdtSpent, deposit.state.deposited, deposit.state.allowance], [82n * ETH, 18n * ETH, 8n * ETH, 0n]);
  assert.deepEqual(demoDeposit(deposit.state, 8n * ETH).outcome, { kind: 'strike', reason: 'OVER_PERIOD_LIMIT', frozeNow: false });
  assert.deepEqual(demoPayToken(deposit.state, DEMO_UNKNOWN, ETH).outcome, { kind: 'strike', reason: 'TARGET_NOT_ALLOWED', frozeNow: false });
  assert.deepEqual(demoPayToken(DEMO_START, DEMO_POLICY.shop, 11n * ETH).outcome, { kind: 'strike', reason: 'OVER_LIMIT', frozeNow: false });
  assert.equal(demoDepositData(1n), `0xb6b55f25${'0'.repeat(63)}1`);
});

test('v7: a wallet self-call is a strike, and a frozen vault refuses every kind of action', () => {
  const first = demoSelfCall(DEMO_START);
  assert.deepEqual(first.outcome, { kind: 'strike', reason: 'CALL_NOT_ALLOWED', frozeNow: false });
  const frozen = demoSelfCall(first.state).state;
  assert.equal(frozen.frozen, true);
  for (const result of [demoPayToken(frozen, DEMO_POLICY.shop, ETH), demoDeposit(frozen, ETH), demoSelfCall(frozen)]) assert.equal(result.outcome.kind, 'refused');
  assert.equal(frozen.usdt, DEMO_START.usdt);
});
