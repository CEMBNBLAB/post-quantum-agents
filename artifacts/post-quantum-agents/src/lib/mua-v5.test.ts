import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import {
  activateLimitDigest,
  clearLimitDigest,
  offerDigest,
  prepareLimitDigest,
  settleOffersDigest,
  signDigest,
  verifyDigest,
} from '../../../../lib/hub-protocol/src/circle.ts';
import { RUNTIME } from './onchain/private-contract.ts';
import { RUNTIME_V5_INITIAL } from './onchain/private-contract-v5-initial.ts';
import { RUNTIME_V4 } from './onchain/private-contract-v4.ts';
import { RUNTIME_V3 } from './onchain/private-contract-v3.ts';

const VAULT = '0xb4186FD117F63780e8AF7A04815519F1841301A5';
const HANDLE = '0x0000000000000000000000000000000000000000000000000000000000000500';

describe('Mua Private Vault v5 protocol & bytecode identification', () => {
  it('produces distinct 32-byte digests for all v5 actions and verifies ML-DSA-65 signatures', () => {
    const { publicKey, secretKey } = ml_dsa65.keygen();
    const digests = [
      prepareLimitDigest(VAULT, HANDLE),
      activateLimitDigest({ vault: VAULT, nonce: 1, proposalId: 0, handle: HANDLE, deadline: 1_800_000_000 }),
      clearLimitDigest({ vault: VAULT, nonce: 1, deadline: 1_800_000_000 }),
      offerDigest({ vault: VAULT, ref: 0, member: 1, handle: HANDLE }),
      settleOffersDigest({ vault: VAULT, nonce: 1, ref: 0, offeredMask: 0b111, deadline: 1_800_000_000 }),
    ];

    const seen = new Set<string>();
    for (const d of digests) {
      assert.equal(d.length, 32);
      const hex = Buffer.from(d).toString('hex');
      assert.equal(seen.has(hex), false, 'digests must be domain-separated');
      seen.add(hex);
      const sig = signDigest(secretKey, d);
      assert.equal(verifyDigest(publicKey, sig, d), true);
      const bad = new Uint8Array(d);
      bad[0] ^= 0xff;
      assert.equal(verifyDigest(publicKey, sig, bad), false);
    }
  });

  it('keeps distinct runtimes for v5, v4, and v3 and registers all versions in published.ts', () => {
    assert.notEqual(RUNTIME, RUNTIME_V5_INITIAL);
    assert.notEqual(RUNTIME, RUNTIME_V4);
    assert.notEqual(RUNTIME, RUNTIME_V3);
    assert.notEqual(RUNTIME_V4, RUNTIME_V3);
    const publishedSrc = readFileSync(new URL('./onchain/published.ts', import.meta.url), 'utf8');
    assert.match(publishedSrc, /PQAgentPrivateCircle v5/);
    assert.match(publishedSrc, /PQAgentPrivateCircle v4/);
    assert.match(publishedSrc, /private-contract-v4/);
    assert.match(publishedSrc, /private-contract-v5-initial/);
  });
});
