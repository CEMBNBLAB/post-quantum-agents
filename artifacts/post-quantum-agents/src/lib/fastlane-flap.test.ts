import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FLAP_PORTAL, encodeFlapLaunchBuy } from './fastlane-flap.ts';

describe('Flap launch buy client encoder', () => {
  it('encodes swapExactInput with the Flap selector', () => {
    const data = encodeFlapLaunchBuy({
      token: '0xA85Ff926c152383C344e5eD0Cf6b961da4437777',
      inputAmountWei: '1000000000000000',
      minOutputAmountWei: '1',
    });
    assert.equal(data.slice(0, 10), '0xef7ec2e7');
    assert.equal(FLAP_PORTAL, '0x000042108465206185A077Edc3F3fd2b49060000');
  });
});
