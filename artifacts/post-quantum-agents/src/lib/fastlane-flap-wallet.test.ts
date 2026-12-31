
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { FLAP_DEMO_VAULT, FLAP_EXAMPLE_TOKEN, FLAP_PORTAL, encodeFlapLaunchBuy } from './fastlane-flap.ts';
import { assertJudgeDemoPayload, readWalletOwnerKeys, signOwnFlapBuy } from './fastlane-flap-wallet.ts';
import { bytesToHex, hexToBytes } from './fastlane.ts';

describe('Flap own-vault signing', () => {
  it('reads the /wallet key and signs the buy with that owner key', () => {
    const seed = '11'.repeat(32);
    const keys = readWalletOwnerKeys((name) => name === 'safe' ? JSON.stringify({ v: 1, seed, address: FLAP_DEMO_VAULT }) : null);
    assert.equal(keys.length, 1);
    assert.equal(keys[0].publicKeyHex, bytesToHex(ml_dsa65.keygen(hexToBytes('0x' + seed)).publicKey));
    const data = encodeFlapLaunchBuy({ token: FLAP_EXAMPLE_TOKEN, inputAmountWei: '500000000000000', minOutputAmountWei: '1' });
    const payload = signOwnFlapBuy({ owner: keys[0], vaultAddress: FLAP_DEMO_VAULT, portal: FLAP_PORTAL, valueWei: '500000000000000', data, nonce: 1n, deadline: 1900000000 });
    assert.equal(ml_dsa65.verify(hexToBytes(payload.pqSignatureHex), hexToBytes(payload.intentDigest), hexToBytes(keys[0].publicKeyHex)), true);
    const expected = { portal: FLAP_PORTAL, vault: FLAP_DEMO_VAULT, token: FLAP_EXAMPLE_TOKEN };
    assert.doesNotThrow(() => assertJudgeDemoPayload(payload, expected));
    assert.throws(() => assertJudgeDemoPayload({ ...payload, target: FLAP_DEMO_VAULT }, expected));
    assert.deepEqual(readWalletOwnerKeys(() => null), []);
    assert.deepEqual(readWalletOwnerKeys(() => '{broken'), []);
  });
});
