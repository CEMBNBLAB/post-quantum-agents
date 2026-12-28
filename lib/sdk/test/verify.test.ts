import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { encodeMlDsa65PrecompileInput, isPrecompileSuccess, verifyMlDsa65, type Hex } from '../src/index.ts';

const keys = ml_dsa65.keygen(new Uint8Array(32).fill(7));
const message = new Uint8Array(32).fill(9);
const signature = ml_dsa65.sign(message, keys.secretKey);
const hex = (b: Uint8Array) => `0x${Buffer.from(b).toString('hex')}` as Hex;
const flip = (b: Uint8Array) => { const c = b.slice(); c[10]! ^= 1; return c; };

test('accepts a valid signature, as bytes or hex', () => {
  assert.equal(verifyMlDsa65(keys.publicKey, message, signature), true);
  assert.equal(verifyMlDsa65(hex(keys.publicKey), hex(message), hex(signature)), true);
});

test('rejects a changed key, message or signature', () => {
  assert.equal(verifyMlDsa65(flip(keys.publicKey), message, signature), false);
  assert.equal(verifyMlDsa65(keys.publicKey, flip(message), signature), false);
  assert.equal(verifyMlDsa65(keys.publicKey, message, flip(signature)), false);
});

test('rejects every wrong length and bad hex without throwing', () => {
  for (const d of [-1, 1]) {
    const resize = (b: Uint8Array) => (d < 0 ? b.slice(0, -1) : Uint8Array.of(...b, 0));
    assert.equal(verifyMlDsa65(resize(keys.publicKey), message, signature), false);
    assert.equal(verifyMlDsa65(keys.publicKey, resize(message), signature), false);
    assert.equal(verifyMlDsa65(keys.publicKey, message, resize(signature)), false);
    assert.throws(() => encodeMlDsa65PrecompileInput(resize(keys.publicKey), message, signature), /publicKey/);
    assert.throws(() => encodeMlDsa65PrecompileInput(keys.publicKey, resize(message), signature), /message32/);
    assert.throws(() => encodeMlDsa65PrecompileInput(keys.publicKey, message, resize(signature)), /signature/);
  }
  assert.equal(verifyMlDsa65(keys.publicKey, `0x${'zz'.repeat(32)}`, signature), false);
});

test('precompile input is publicKey || message || signature', () => {
  const input = encodeMlDsa65PrecompileInput(keys.publicKey, message, signature);
  assert.equal(input.length, 2 + 5293 * 2);
  assert.equal(input, `0x${[keys.publicKey, message, signature].map((b) => Buffer.from(b).toString('hex')).join('')}`);
});

test('only a 32-byte 1 is success', () => {
  assert.equal(isPrecompileSuccess(`0x${'0'.repeat(63)}1`), true);
  for (const bad of ['0x', '0x1', `0x${'0'.repeat(64)}`, `0x${'0'.repeat(63)}2`, `0x${'0'.repeat(65)}1`, null]) assert.equal(isPrecompileSuccess(bad), false);
});

test('hex is accepted in either case, with 0x or 0X', () => {
  const upper = (b: Uint8Array) => `0X${Buffer.from(b).toString('hex').toUpperCase()}` as Hex;
  assert.equal(verifyMlDsa65(upper(keys.publicKey), upper(message), upper(signature)), true);
});
