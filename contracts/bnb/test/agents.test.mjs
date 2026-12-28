// The relayer, the bot SDK and the registry against the real contract on the local EVM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import { createRelayer } from '../../../artifacts/api-server/src/lib/relay.ts';
import { checkRegistration } from '../../../artifacts/api-server/src/lib/registry.ts';
import { NO_AGENT, signRegistration } from '../../../lib/hub-protocol/src/registry.ts';
import { agentKeyHash, paymentViolation, sealAgentBundle, sessionDigest, signAgentPayment, simulatePayment } from '../../../artifacts/post-quantum-agents/src/lib/onchain/session.ts';
import { safeKeys, signSafeAction } from '../../../artifacts/post-quantum-agents/src/lib/onchain/safe.ts';
import { loadAgent } from '../../../artifacts/post-quantum-agents/public/pqa-agent.mjs';
import { addr, chain } from './evm.mjs';

const compiled = compile('PQAgentAccount');
const HASH = ethers.keccak256(compiled.runtime);
const shop = addr(0xb0b);
const ownerSeed = '22'.repeat(32);
const botSeed = '33'.repeat(32);
const botHash = agentKeyHash(botSeed);
const b64 = (bytes) => Buffer.from(bytes).toString('base64');

async function setup(limits = {}) {
  const net = await chain();
  const account = await net.deploy(compiled, [ethers.keccak256(safeKeys(ownerSeed).publicKey), 10n ** 18n, ethers.ZeroAddress, 10n ** 19n, 86400, ethers.ZeroHash, 3600], 10n ** 18n);
  const sent = [];
  const rpc = {
    codeHash: async (a) => (a.toLowerCase() === account.address.toLowerCase() ? HASH : ethers.keccak256('0x')),
    read: (_a, name, args = []) => account.call(name, args),
    simulate: async () => null,
    violation: async (_a, args) => {
      const [executed, why] = await account.peek('executeAsAgentChecked', args);
      return executed ? null : ethers.decodeBytes32String(why);
    },
    estimateGas: async () => 400_000n,
    gasPrice: async () => 1_000_000_000n,
    send: async (_a, name, args) => { await account.call(name, args); sent.push(name); return '0x' + 'ab'.repeat(32); },
  };
  const relay = createRelayer({ chain: rpc, accounts: { v6: HASH }, now: () => net.now * 1000, ...limits });
  const record = { v: 1, seed: ownerSeed, limit: '0', periodLimit: '0', delay: 3600, guardianKeyHash: '', funding: '0', address: account.address };
  const owner = async (data) => {
    const s = signSafeAction(record, { nonce: Number(await account.call('nonce')), now: net.now }, account.address, 0n, data);
    return { account: account.address, action: 'execute', target: account.address, value: '0', data, publicKey: b64(s.publicKey), signature: b64(s.signature), deadline: s.deadline };
  };
  const add = async () => relay(await owner(account.iface.encodeFunctionData('addSessionAgentList', [botHash, [shop], 10n ** 17n, 10n ** 18n, net.now + 86400])));
  const revoke = async () => relay(await owner(account.iface.encodeFunctionData('revokeSessionAgent', [botHash])));
  const payment = async (value = 1n) => {
    const nonce = Number((await account.call('agentSession', [botHash]))[5]);
    const s = signAgentPayment(account.address, botSeed, nonce, net.now, shop, value);
    return { account: account.address, action: 'agent', target: shop, value: value.toString(), publicKey: b64(s.publicKey), signature: b64(s.signature), deadline: s.deadline };
  };
  return { net, account, rpc, relay, add, revoke, payment, sent };
}

const refused = (promise, code, reason) => assert.rejects(promise, (e) => {
  assert.equal(e.code, code, e.message);
  if (reason) assert.equal(e.reason, reason);
  return true;
});

test('browser and contract agree on what an agent signs', async () => {
  const { account } = await setup();
  assert.equal(ethers.hexlify(sessionDigest(account.address, botHash, 4, shop, 5n, 99)), await account.call('agentDigest', [botHash, shop, 5n, 4, 99]));
});

test('the relayer carries agent payments, and the kill switch even when other quotas are used up', async () => {
  const { net, relay, add, revoke, payment, sent } = await setup({ perAgentPerDay: 2, perDay: 3 });
  await refused(relay(await payment()), 'rejected', 'UnknownAgent');
  await add();
  await relay(await payment(5n));
  await relay(await payment(5n));
  assert.equal(await net.balance(shop), 10n);
  await refused(relay(await payment()), 'daily_limit'); // the agent's own allowance
  await revoke(); // the global allowance is spent, the kill switch is not
  await refused(relay(await payment()), 'daily_limit');
  assert.deepEqual(sent, ['execute', 'executeAsAgentChecked', 'executeAsAgentChecked', 'execute']);
});

test('the web app asks the checked path on v6 and counts only the wallet’s own event as paid', async () => {
  const { net, account, add } = await setup();
  await add();
  const provider = {
    call: async (tx) => {
      const parsed = account.iface.parseTransaction({ data: tx.data });
      const out = await account.peek(parsed.name, [...parsed.args]);
      return account.iface.encodeFunctionResult(parsed.name, parsed.fragment.outputs.length === 1 ? [out] : [...out]);
    },
    getTransactionReceipt: async () => ({ status: 1, logs: net.logs }),
  };
  const sign = async (value) => signAgentPayment(account.address, botSeed, Number((await account.call('agentSession', [botHash]))[5]), net.now, shop, value);
  assert.equal(await simulatePayment(provider, account.address, await sign(1n), 6), null);
  assert.equal(await simulatePayment(provider, account.address, await sign(10n ** 18n), 6), 'OVER_LIMIT');
  const pay = async (value) => {
    const p = await sign(value);
    await account.call('executeAsAgentChecked', [p.publicKey, p.signature, p.target, p.value, p.deadline]);
    return p;
  };
  const good = await pay(5n);
  assert.equal(await paymentViolation(provider, account.address, '0x', botHash, good), null);
  await assert.rejects(paymentViolation(provider, account.address, '0x', botHash, { target: shop, value: 6n }), /PAYMENT_NOT_FOUND/);
  await assert.rejects(paymentViolation(provider, shop, '0x', botHash, good), /PAYMENT_NOT_FOUND/); // another contract's events
  assert.equal(await paymentViolation(provider, account.address, '0x', botHash, await pay(10n ** 18n)), 'OVER_LIMIT');
});

test('the bot SDK opens a bundle and pays through the relayer', async (t) => {
  const { net, account, relay, add, revoke } = await setup();
  await add();
  const bundle = await sealAgentBundle({ v: 1, kind: 'treasury', name: 'Payout', seed: botSeed, targets: [shop] }, account.address, 'https://relay.test/api', 'bundle passphrase', 1000);
  assert.ok(!JSON.stringify(bundle).includes(botSeed));
  await assert.rejects(loadAgent(JSON.stringify(bundle), 'wrong passphrase'));

  // What the relayer's last transaction emitted; a lying relayer's hash points at a transaction with no events.
  let lie = false;
  let count = 0;
  let mined = [];
  const receiptLogs = () => mined.map((l, i) => ({ ...l, blockNumber: '0x1', blockHash: ethers.ZeroHash, transactionHash: ethers.ZeroHash, transactionIndex: '0x0', logIndex: ethers.toQuantity(i), removed: false }));

  // The SDK's RPC and relayer requests, answered by the local chain.
  const answer = async (method, params) => {
    if (method === 'eth_chainId') return '0x61';
    if (method === 'eth_blockNumber') return '0x1';
    if (method === 'eth_getBlockByNumber') return { number: '0x1', hash: ethers.ZeroHash, parentHash: ethers.ZeroHash, timestamp: ethers.toQuantity(net.now), nonce: '0x0000000000000000', difficulty: '0x0', gasLimit: '0x1', gasUsed: '0x0', miner: shop, extraData: '0x', transactions: [] };
    if (method === 'eth_call') {
      const parsed = account.iface.parseTransaction({ data: params[0].data });
      const out = await account.peek(parsed.name, [...parsed.args]);
      return account.iface.encodeFunctionResult(parsed.name, [...out]);
    }
    if (method === 'eth_getTransactionReceipt') return { status: '0x1', blockNumber: '0x1', blockHash: ethers.ZeroHash, transactionHash: params[0], transactionIndex: '0x0', from: shop, to: account.address, cumulativeGasUsed: '0x1', gasUsed: '0x1', logs: receiptLogs(), logsBloom: '0x' + '0'.repeat(512), type: '0x0', effectiveGasPrice: '0x1', contractAddress: null };
    throw new Error(method);
  };
  // A real HTTP server stands in for both the RPC node and the API.
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text);
    const reply = (json) => response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(json));
    if (request.url === '/api/relay') {
      if (lie) { mined = []; return reply({ configured: true, txHash: '0x' + 'cd'.repeat(32), explorerUrl: 'https://explorer/lie' }); }
      await relay(body);
      // A hash of its own each time: the SDK's provider caches answers for a moment.
      const txHash = ethers.id(`tx${++count}`);
      mined = net.logs;
      return reply({ configured: true, txHash, explorerUrl: 'https://explorer/' + txHash });
    }
    const one = async (r) => ({ jsonrpc: '2.0', id: r.id, result: await answer(r.method, r.params) });
    reply(Array.isArray(body) ? await Promise.all(body.map(one)) : await one(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://127.0.0.1:${server.address().port}`;

  const agent = await loadAgent(JSON.stringify(bundle), 'bundle passphrase', { rpc: url, relayer: url + '/api' });
  assert.match(await agent.pay(shop, '0.01'), /^https:\/\/explorer\//);
  assert.equal(await net.balance(shop), ethers.parseEther('0.01'));
  // Over the per-payment limit: the transaction succeeds, but the bot reports a strike, not a payment.
  await assert.rejects(agent.pay(shop, '0.2'), (e) => e.violation === 'OVER_LIMIT' && /recorded as a strike/.test(e.message));
  assert.deepEqual([await net.balance(shop), await account.call('strikeCount')], [ethers.parseEther('0.01'), 1n]);
  lie = true;
  await assert.rejects(agent.pay(shop, '0.01'), /did not make this payment/);
  lie = false;
  await revoke();
  await assert.rejects(agent.pay(shop, '0.01'), /revoked/);
});

test('only the owner can list a wallet or a live agent', async () => {
  const { net, account, rpc, add, revoke } = await setup();
  await add();
  const owner = safeKeys(ownerSeed);
  const check = (change = {}, key = owner, sent = {}) => {
    const r = { account: account.address.toLowerCase(), agentKeyHash: botHash, kind: 'treasury', name: 'Payout bot', issuedAt: net.now, ...change };
    return checkRegistration(rpc, { v6: HASH }, { ...r, ...sent }, key.publicKey, signRegistration(key.secretKey, r), net.now);
  };
  assert.equal(await check(), null);
  assert.equal(await check({ agentKeyHash: NO_AGENT, kind: 'wallet' }), null);
  assert.equal(await check({}, owner, { name: 'Another name' }), 'bad_signature');
  assert.equal(await check({}, safeKeys(botSeed)), 'not_the_owner'); // the agent cannot list itself
  assert.equal(await check({ account: shop.toLowerCase() }), 'not_a_pq_account');
  assert.equal(await check({ issuedAt: net.now - 601 }), 'stale_signature');
  assert.equal(await check({ name: 'evil\u202ename' }), 'invalid_name');
  assert.equal(await check({ agentKeyHash: NO_AGENT }), 'invalid_input');
  await revoke();
  assert.equal(await check(), 'no_such_agent');
});
