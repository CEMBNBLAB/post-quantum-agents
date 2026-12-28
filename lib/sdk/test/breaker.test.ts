import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { encodeAbiParameters, keccak256, parseAbiParameters, stringToHex, toFunctionSelector } from 'viem';
import {
  SLHDSA_128S_PUBLIC_KEY_BYTES, SLHDSA_128S_SIGNATURE_BYTES, VIOLATION_CODES, VIOLATION_NAMES, decodeViolationCode, encodeSlhDsa128sPrecompileInput,
  cancelUnfreezeDigest, readBreakerStatus, requestUnfreezeDigest, sessionAgentDigest, slhMaxStrikesDigest, slhRotateKeyDigest, slhRecoverOwnerDigest, unfreezeDigest, verifySlhDsaSha2_128s, type Hex,
} from '../src/index.ts';

const keys = slh_dsa_sha2_128s.keygen(new Uint8Array(48).fill(3));
const message = new Uint8Array(32).fill(4);
const signature = slh_dsa_sha2_128s.sign(message, keys.secretKey);
const flip = (b: Uint8Array) => { const c = b.slice(); c[10]! ^= 1; return c; };
const account = `0x${'ab'.repeat(20)}` as Hex;
const hash = `0x${'cd'.repeat(32)}` as Hex;

test('SLH-DSA sizes, verification and precompile input', () => {
  assert.deepEqual([keys.publicKey.length, signature.length], [SLHDSA_128S_PUBLIC_KEY_BYTES, SLHDSA_128S_SIGNATURE_BYTES]);
  assert.equal(verifySlhDsaSha2_128s(keys.publicKey, message, signature), true);
  for (const [k, m, s] of [[flip(keys.publicKey), message, signature], [keys.publicKey, flip(message), signature], [keys.publicKey, message, flip(signature)], [keys.publicKey, message, signature.slice(1)]]) {
    assert.equal(verifySlhDsaSha2_128s(k!, m!, s!), false);
  }
  const input = encodeSlhDsa128sPrecompileInput(keys.publicKey, message, signature);
  assert.equal(input, `0x${Buffer.concat([keys.publicKey, message, signature]).toString('hex')}`);
  assert.equal(input.length, 2 + 7920 * 2);
  assert.throws(() => encodeSlhDsa128sPrecompileInput(keys.publicKey.slice(1), message, signature), /publicKey/);
  assert.throws(() => encodeSlhDsa128sPrecompileInput(keys.publicKey, message, signature.slice(1)), /signature/);
});

test('digests are the ABI encoding the contract hashes', () => {
  const d = (name: string) => keccak256(stringToHex(name));
  assert.equal(unfreezeDigest({ account, chainId: 97, recoveryNonce: 2, scheme: 0x72, deadline: 9 }),
    keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256,address,uint256,uint8,uint256'), [d('PQA_UNFREEZE_V1'), 97n, account, 2n, 0x72, 9n])));
  assert.equal(slhRecoverOwnerDigest({ account, chainId: 97, recoveryNonce: 0, newOwnerKeyHash: hash, deadline: 9 }),
    keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256,address,uint256,bytes32,uint256'), [d('PQA_SLH_RECOVER_OWNER_V1'), 97n, account, 0n, hash, 9n])));
  assert.equal(sessionAgentDigest({ account, chainId: 97, agentKeyHash: hash, agentNonce: 1, target: account, value: 5n, deadline: 9 }),
    keccak256(encodeAbiParameters(parseAbiParameters('bytes32,uint256,address,bytes32,uint256,address,uint256,uint256'), [d('PQA_SESSION_ACTION_V1'), 97n, account, hash, 1n, account, 5n, 9n])));
  const enc = (types: string, values: unknown[]) => keccak256(encodeAbiParameters(parseAbiParameters(`bytes32,uint256,address,${types}`), values as any));
  assert.equal(requestUnfreezeDigest({ account, chainId: 97, recoveryNonce: 1, requestNonce: 2, deadline: 9 }), enc('uint256,uint256,uint256', [d('PQA_REQUEST_UNFREEZE_V1'), 97n, account, 1n, 2n, 9n]));
  assert.equal(cancelUnfreezeDigest({ account, chainId: 97, recoveryNonce: 1, deadline: 9 }), enc('uint256,uint256', [d('PQA_CANCEL_UNFREEZE_V1'), 97n, account, 1n, 9n]));
  assert.equal(slhRotateKeyDigest({ account, chainId: 97, recoveryNonce: 1, newKey: hash, deadline: 9 }), enc('uint256,bytes32,uint256', [d('PQA_SLH_ROTATE_KEY_V1'), 97n, account, 1n, hash, 9n]));
  assert.equal(slhMaxStrikesDigest({ account, chainId: 97, recoveryNonce: 1, maxStrikes: 4, deadline: 9 }), enc('uint256,uint256,uint256', [d('PQA_SLH_MAX_STRIKES_V1'), 97n, account, 1n, 4n, 9n]));
  assert.throws(() => unfreezeDigest({ account: '0x12', chainId: 97, recoveryNonce: 0, scheme: 0x71, deadline: 1 }));
});

test('violation codes decode, and unknown ones do not', () => {
  for (const name of VIOLATION_NAMES) assert.equal(decodeViolationCode(VIOLATION_CODES[name]), name);
  assert.equal(VIOLATION_CODES.OVER_LIMIT, stringToHex('OVER_LIMIT', { size: 32 }));
  assert.equal(decodeViolationCode(`0x${'0'.repeat(64)}`), null);
});

test('the breaker status is read from a v6 wallet and is null for older ones', async () => {
  const uint = (n: bigint | number) => `0x${BigInt(n).toString(16).padStart(64, '0')}`;
  const client = (version: number) => {
    const answers: Record<string, string> = {
      VERSION: uint(version), slhDsaPublicKey: hash, maxStrikes: uint(3), strikeCount: uint(3), vaultFrozen: uint(1),
      lastViolationReason: VIOLATION_CODES.OVER_LIMIT, lastViolationAt: uint(100), recoveryNonce: uint(1), unfreezeRequestNonce: uint(2), pendingUnfreeze: uint(500),
    };
    const bySelector = new Map(Object.entries(answers).map(([name, value]) => [toFunctionSelector(`${name}()`) as string, value]));
    return { request: async ({ params }: any) => bySelector.get(params[0].data) ?? '0x' };
  };
  assert.deepEqual(await readBreakerStatus(client(6), account), { version: 6, initial: false, slhDsaPublicKey: hash, maxStrikes: 3n, strikeCount: 3n, frozen: true, lastViolation: 'OVER_LIMIT', lastViolationAt: 100n, recoveryNonce: 1n, unfreezeRequestNonce: 2n, unfreezeReadyAt: 500n });
  assert.equal(await readBreakerStatus(client(5), account), null);
  await assert.rejects(readBreakerStatus({ request: async () => '0x' }, account));
});
