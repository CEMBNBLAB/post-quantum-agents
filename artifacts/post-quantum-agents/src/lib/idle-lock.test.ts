import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createIdleLock, IDLE_LOCK_MS } from './idle-lock.ts';

test('locks after 15 idle minutes, activity postpones it, and late input does not rescue it', () => {
  let now = 0;
  let locks = 0;
  const idle = createIdleLock(() => locks++, undefined, () => now);
  assert.equal(IDLE_LOCK_MS, 900_000);
  now = 899_999;
  assert.equal(idle.check(), false);
  idle.touch();
  now += 899_999;
  assert.equal(idle.check(), false);
  now += 1;
  assert.equal(idle.check(), true);
  assert.equal(locks, 1);
  idle.touch();
  assert.equal(locks, 2);
  now += 1;
  assert.equal(idle.check(), false);
});
