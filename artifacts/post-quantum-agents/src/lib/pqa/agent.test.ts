import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CHAINS, type ChainId } from './chains.ts';
import { createAgent, formatAmount, parseAmount, randomAddress, signAction, simulateAttack, verifyAction } from './agent.ts';

const NOW = 1_800_000_000;

for (const chain of Object.keys(CHAINS) as ChainId[]) {
  test(`${chain}: valid action passes, attacks fail`, () => {
    const recipient = randomAddress(chain);
    const agent = createAgent({ name: 'a', chain, limit: parseAmount('1', chain), allowedRecipient: recipient });
    assert.equal(agent.publicKey.length, CHAINS[chain].publicKeyBytes);

    const signed = signAction(agent, { recipient, amount: parseAmount('0.5', chain), now: NOW });
    assert.equal(signed.signature.length, CHAINS[chain].signatureBytes);
    assert.equal(verifyAction(agent, signed, NOW).accepted, true);

    const failing = (attack: Parameters<typeof simulateAttack>[1], subject = agent) =>
      verifyAction(subject, simulateAttack(subject, attack, signed, NOW), NOW).checks.filter((c) => !c.ok).map((c) => c.id);

    assert.deepEqual(failing('tamperAmount'), ['signature']);
    assert.deepEqual(failing('swapRecipient'), ['signature', 'recipient']);
    assert.deepEqual(failing('forgedKey'), ['signature']);
    assert.deepEqual(failing('expired'), ['deadline']);
    assert.deepEqual(failing('overLimit'), ['limit']);
    assert.deepEqual(failing('replay', { ...agent, nonce: 1 }), ['nonce']);
  });
}

test('amounts round-trip and reject bad input', () => {
  assert.equal(formatAmount(parseAmount('1,5', 'solana'), 'solana'), '1.5');
  assert.equal(formatAmount(0n, 'bnb'), '0');
  assert.throws(() => parseAmount('-1', 'bnb'));
  assert.throws(() => parseAmount('0.0000000001', 'solana'));
});
