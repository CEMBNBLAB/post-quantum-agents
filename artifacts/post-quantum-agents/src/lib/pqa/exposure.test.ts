import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkExposure, detectAddress, type Rpc } from './exposure.ts';

const EVM = '0x' + 'ab'.repeat(20);
const WALLET = 'vines1vzrYbzLMRdu58ou5XTby4qAqVRLmqo36NKPTg';

const evm = (code: string, count: string): Rpc => async (_url, method) => (method === 'eth_getCode' ? code : count);
const down: Rpc = async () => { throw new Error('offline'); };

test('detects address types', () => {
  assert.equal(detectAddress(EVM), 'evm');
  assert.equal(detectAddress(` ${WALLET} `), 'solana');
  assert.equal(detectAddress('0x1234'), null);
  assert.equal(detectAddress('hello'), null);
});

test('EVM outcomes', async () => {
  assert.equal((await checkExposure(EVM, evm('0x', '0x3'))).outcome, 'exposed');
  assert.equal((await checkExposure(EVM, evm('0x', '0x0'))).outcome, 'notSeen');
  assert.equal((await checkExposure(EVM, evm('0xef0100' + 'cd'.repeat(20), '0x0'))).outcome, 'exposed');
  assert.equal((await checkExposure(EVM, evm('0x6001', '0x1'))).outcome, 'contract');
  // An unreachable network must never be reported as safe.
  assert.equal((await checkExposure(EVM, down)).outcome, 'incomplete');
});

test('Solana outcomes', async () => {
  const owner = (value: string): Rpc => async () => ({ value: { owner: value } });
  assert.equal((await checkExposure(WALLET, down)).outcome, 'exposed');
  assert.equal((await checkExposure(WALLET, owner('11111111111111111111111111111111'))).outcome, 'exposed');
  assert.equal((await checkExposure(WALLET, owner('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'))).outcome, 'programOwned');
});
