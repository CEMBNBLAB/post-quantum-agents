// Read-only check against BSC Chapel testnet: no key, no gas, nothing is deployed or sent.
// It compiles PQAgentAccount, injects it at a throwaway address with an eth_call state override,
// and checks that the real 0x71 precompile accepts signatures made by this project's library.
//
//   cd contracts/bnb && npm install && npm run verify
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import solc from 'solc';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { createAgent, encodeAction, signAction, toHex } from '../../artifacts/post-quantum-agents/src/lib/pqa/index.ts';

const RPC = process.env.BSC_TESTNET_RPC ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const rpc = async (method, params) => {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(20000),
  });
  return res.json();
};

const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'PQAgentAccount.sol': { content: readFileSync(new URL('./PQAgentAccount.sol', import.meta.url), 'utf8') } },
  settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['evm.deployedBytecode.object', 'evm.methodIdentifiers'] } } },
})));
const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
assert.equal(errors.length, 0, errors.map((e) => e.formattedMessage).join('\n'));
const contract = out.contracts['PQAgentAccount.sol'].PQAgentAccount;
console.log('ok - contract compiles');

const account = '0x' + 'a9'.repeat(20);
const recipient = '0x' + 'b7'.repeat(20);
const limit = 10n ** 18n;
const agent = { ...createAgent({ name: 'check', chain: 'bnb', limit, allowedRecipient: recipient }), account };
const signed = signAction(agent, { recipient, amount: 0n, ttlSeconds: 3600 });

const word = (v) => BigInt(v).toString(16).padStart(64, '0');
const bytes = (hex) => word(hex.length / 2) + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');

// 1. The precompile on its own.
const direct = await rpc('eth_call', [{ to: '0x0000000000000000000000000000000000000071', data: '0x' + toHex(agent.publicKey) + toHex(encodeAction(signed.action)) + toHex(signed.signature) }, 'latest']);
assert.equal(BigInt(direct.result), 1n, JSON.stringify(direct));
console.log('ok - 0x71 accepts a signature from the library');

// 2. The whole contract. Storage slots: 0 publicKeyHash, 1 limit, 2 nonce, 3 allowed mapping.
const allowedSlot = '0x' + toHex(keccak_256(Buffer.from(word(recipient) + word(3), 'hex')));
const override = {
  [account]: {
    code: '0x' + contract.evm.deployedBytecode.object,
    stateDiff: {
      ['0x' + word(0)]: '0x' + toHex(keccak_256(agent.publicKey)),
      ['0x' + word(1)]: '0x' + word(limit),
      [allowedSlot]: '0x' + word(1),
    },
  },
};
const selector = contract.evm.methodIdentifiers['execute(bytes,bytes,address,uint256,bytes,uint256)'];
const execute = (signature) => {
  const pk = bytes(toHex(agent.publicKey));
  const sig = bytes(toHex(signature));
  const head = 6 * 32;
  const data = '0x' + selector
    + word(head) + word(head + pk.length / 2) + word(recipient) + word(0)
    + word(head + pk.length / 2 + sig.length / 2) + word(signed.action.deadline)
    + pk + sig + word(0);
  return rpc('eth_call', [{ to: account, data }, 'latest', override]);
};

const good = await execute(signed.signature);
assert.equal(good.result, '0x', JSON.stringify(good));
console.log('ok - execute() succeeds with a valid post-quantum signature');

const tampered = Uint8Array.from(signed.signature);
tampered[100] ^= 1;
const bad = await execute(tampered);
const badSignature = '0x' + toHex(keccak_256(Buffer.from('BadSignature()'))).slice(0, 8);
assert.equal(bad.error?.data, badSignature, JSON.stringify(bad));
console.log('ok - execute() rejects a tampered signature');
