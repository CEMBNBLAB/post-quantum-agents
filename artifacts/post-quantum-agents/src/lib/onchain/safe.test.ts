import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { signSafeAction, actionDigest, parseSafe } from './safe.ts';

const record = { v: 1 as const, seed: '11'.repeat(32), limit: '1', periodLimit: '2', delay: 3600, guardianKeyHash: '', funding: '1', address: '0x' + 'a1'.repeat(20) };

test('a safe wallet signature covers the account, nonce, target and value', () => {
  const signed = signSafeAction(record, { nonce: 4, now: 1000 }, '0x' + 'b2'.repeat(20), 5n);
  assert.ok(signed.valid);
  assert.equal(signed.signature.length, 3309);
  for (const [account, nonce, value] of [[record.address, 5, 5n], [record.address, 4, 6n], ['0x' + 'c3'.repeat(20), 4, 5n]] as const) {
    assert.ok(!ml_dsa65.verify(signed.signature, actionDigest(account, nonce, signed.target, value, '0x', signed.deadline), signed.publicKey));
  }
});

test('stored records are validated', () => {
  assert.equal(parseSafe(JSON.stringify(record)).seed, record.seed);
  assert.throws(() => parseSafe('{"v":1,"seed":"xyz"}'));
});
