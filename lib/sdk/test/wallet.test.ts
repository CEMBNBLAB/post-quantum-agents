import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, parseAbiParameters, stringToBytes } from 'viem';
import * as sdk from '../src/index.ts';

const account = '0x1111111111111111111111111111111111111111';
const shop = '0x2222222222222222222222222222222222222222';
const owner = sdk.generateMlDsa65KeyPair(new Uint8Array(32).fill(1));
const agent = sdk.generateMlDsa65KeyPair(new Uint8Array(32).fill(2));

test('the bytecode is the one the web app deploys', () => {
  const web = readFileSync(new URL('../../../artifacts/post-quantum-agents/src/lib/onchain/contract.ts', import.meta.url), 'utf8');
  assert.equal(sdk.PQ_AGENT_ACCOUNT_V6_BYTECODE, web.match(/export const BYTECODE = '(0x[0-9a-f]+)'/)![1]);
});

test('keys: a seed gives the same key, and the hash is keccak256 of the public key', () => {
  assert.deepEqual(sdk.generateMlDsa65KeyPair(owner.seed).publicKey, owner.publicKey);
  assert.equal(owner.publicKey.length, 1952);
  assert.equal(sdk.publicKeyHash(owner.publicKey), keccak256(owner.publicKey));
  assert.notDeepEqual(sdk.generateMlDsa65KeyPair().seed, sdk.generateMlDsa65KeyPair().seed);
  const cold = sdk.generateSlhDsa128sKeyPair(new Uint8Array(48).fill(3));
  assert.equal(cold.publicKey.length, 32);
  const digest = new Uint8Array(32).fill(9);
  assert.ok(slh_dsa_sha2_128s.verify(sdk.signSlhDsaSha2_128s(cold.secretKey, digest), digest, cold.publicKey));
  assert.ok(ml_dsa65.verify(sdk.signMlDsa65(owner.secretKey, digest), digest, owner.publicKey));
  assert.throws(() => sdk.generateMlDsa65KeyPair('0x01'), RangeError);
});

test('digests match standard ABI encoding', () => {
  const of = (domain: string, types: string, values: unknown[]) =>
    keccak256(encodeAbiParameters(parseAbiParameters(`bytes32, ${types}`), [keccak256(stringToBytes(domain)), ...values]));
  assert.equal(sdk.actionDigest({ account, chainId: 97, target: shop, value: 5n, data: '0x1234', nonce: 3, deadline: 100 }),
    of('PQA_AGENT_ACTION_V1', 'uint256, address, uint256, address, uint256, bytes32, uint256', [97n, account, 3n, shop, 5n, keccak256('0x1234'), 100n]));
  assert.equal(sdk.tokenDigest({ account, chainId: 97, token: shop, to: account, amount: 7n, nonce: 1, deadline: 100 }),
    of('PQA_TOKEN_TRANSFER_V1', 'uint256, address, uint256, address, address, uint256, uint256', [97n, account, 1n, shop, account, 7n, 100n]));
  const pending = `0x${'ab'.repeat(32)}` as const;
  assert.equal(sdk.cancelRotateDigest({ account, chainId: 97, guardianNonce: 2, pendingKeyHash: pending, deadline: 100 }),
    of('PQA_CANCEL_ROTATE_V1', 'uint256, address, uint256, bytes32, uint256', [97n, account, 2n, pending, 100n]));
});

test('calldata matches viem, with dynamic fields', () => {
  const abi = parseAbi([
    'function addSessionAgentList(bytes32,address[],uint256,uint256,uint64)',
    'function execute(bytes,bytes,address,uint256,bytes,uint256)',
  ]);
  const hash = sdk.publicKeyHash(agent.publicKey);
  assert.equal(sdk.encodeAddSessionAgentList({ agentKeyHash: hash, allowedTargets: [shop, account], perTxLimit: 1n, dailyLimit: 2n, expiresAt: 3 }),
    encodeFunctionData({ abi, functionName: 'addSessionAgentList', args: [hash, [shop, account], 1n, 2n, 3n] }));
  assert.equal(sdk.encodeExecute({ publicKey: '0x01', signature: `0x${'ff'.repeat(33)}`, target: shop, value: 1n, data: '0x', deadline: 9 }),
    encodeFunctionData({ abi, functionName: 'execute', args: ['0x01', `0x${'ff'.repeat(33)}`, shop, 1n, '0x', 9n] }));
});

test('signed actions verify, and their relay payloads carry no secret', () => {
  const action = sdk.signAgentPayment({ account, keys: agent, agentNonce: 0, target: shop, value: 10n, now: 1000 });
  assert.equal(action.deadline, 1900);
  assert.ok(sdk.verifyMlDsa65(agent.publicKey, action.digest, Uint8Array.from(Buffer.from(action.relayPayload.signature, 'base64'))));
  assert.deepEqual(Object.keys(action.relayPayload).sort(), ['account', 'action', 'deadline', 'publicKey', 'signature', 'target', 'value']);
  const text = JSON.stringify(action.relayPayload);
  // An ML-DSA secret key starts with the public seed rho, so check the private part K that follows it.
  for (const secret of [agent.secretKey.subarray(32, 64), agent.seed]) {
    assert.ok(!Buffer.from(action.relayPayload.publicKey, 'base64').includes(Buffer.from(secret)));
    assert.ok(!Buffer.from(action.relayPayload.signature, 'base64').includes(Buffer.from(secret)));
    assert.ok(!text.includes(Buffer.from(secret).toString('hex')));
  }
  assert.throws(() => sdk.signGrantAgentSession({ account, keys: owner, nonce: 0, agentKeyHash: sdk.ZERO_BYTES32, allowedTargets: [], perTxLimit: 1n, dailyLimit: 1n, expiresAt: 1 }), RangeError);
});

test('wallet creation appends the constructor arguments and checks the policy', () => {
  const made = sdk.prepareWalletCreation({ ownerPublicKey: owner.publicKey, limit: 10n, periodLimit: 20n, funding: 5n });
  assert.ok(made.data.startsWith(sdk.PQ_AGENT_ACCOUNT_V6_BYTECODE));
  assert.equal(made.data.length, sdk.PQ_AGENT_ACCOUNT_V6_BYTECODE.length + 7 * 64);
  assert.equal(made.value, 5n);
  assert.throws(() => sdk.prepareWalletCreation({ ownerPublicKey: owner.publicKey, limit: 1n, chainId: 1 }), RangeError);
});

test('the client sends the key as a bearer token and refuses secrets before any request', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const client = sdk.createAgentWalletClient({
    baseUrl: 'https://example.test/api/', apiKey: 'pqa_test_abc',
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return Response.json(String(url).endsWith('/relay') ? { error: 'daily_limit' } : { events: [] }, { status: String(url).endsWith('/relay') ? 429 : 200, headers: { 'retry-after': '7' } });
    },
  });
  const action = sdk.signAgentPayment({ account, keys: agent, agentNonce: 0, target: shop, value: 10n });
  for (const extra of [{ secretKey: 'x' }, { seed: 'x' }, { nested: { privateKey: 'x' } }]) {
    await assert.rejects(client.relay({ ...action.relayPayload, ...extra } as never), TypeError);
  }
  assert.equal(calls.length, 0);
  await assert.rejects(client.relay(action), (e: unknown) => e instanceof sdk.AgentApiError && e.status === 429 && e.code === 'daily_limit' && e.retryAfter === 7);
  assert.deepEqual(await client.listEvents({ limit: 5 }), []);
  assert.equal(calls[1]!.url, 'https://example.test/api/v1/events?limit=5');
  assert.equal((calls[0]!.init.headers as Record<string, string>)['authorization'], 'Bearer pqa_test_abc');
  assert.deepEqual(JSON.parse(String(calls[0]!.init.body)), action.relayPayload);
});

test('self-relay hands the gas payer a plain transaction', async () => {
  const sent: unknown[] = [];
  const payer = { sendTransaction: async (tx: unknown) => { sent.push(tx); return 'hash'; } };
  const made = sdk.prepareWalletCreation({ ownerPublicKey: owner.publicKey, limit: 1n });
  assert.equal(await sdk.sendWithGasPayer(payer, made), 'hash');
  assert.deepEqual(sent[0], { data: made.data, value: 0n });
});
