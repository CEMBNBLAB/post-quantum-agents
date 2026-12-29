// PQAgentAccount v7: session agents pay BEP-20 tokens and call allowlisted contract functions. Every action is
// signed with @qpagents/sdk (sources, not dist/) and run by the real contract on the local EVM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import solc from 'solc';
import * as sdk from '../../../lib/sdk/src/index.ts';
import { createRelayer } from '../../../artifacts/api-server/src/lib/relay.ts';
import { ACCOUNT_CODE } from '../../../artifacts/api-server/src/lib/account-code.ts';
import { RUNTIME_V6 } from '../../../artifacts/post-quantum-agents/src/lib/onchain/contract-v6.ts';
import { compile } from '../compile.mjs';
import { addr, chain, reverts } from './evm.mjs';

const compiled = compile('PQAgentAccount');
const mocks = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'Mocks.sol': { content: readFileSync(new URL('./Mocks.sol', import.meta.url), 'utf8') } },
  settings: { evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
}))).contracts['Mocks.sol'];
const mock = (name) => ({ abi: mocks[name].abi, bytecode: `0x${mocks[name].evm.bytecode.object}` });
const DAY = 86400;
const shop = addr(0xb0b);
const stranger = addr(0xbad);

async function setup({ token: tokenName = 'MockBep20', recipient = ethers.ZeroAddress } = {}) {
  const net = await chain();
  const owner = sdk.generateMlDsa65KeyPair(new Uint8Array(32).fill(1));
  const agent = sdk.generateMlDsa65KeyPair(new Uint8Array(32).fill(2));
  const account = await net.deploy(compiled, [sdk.publicKeyHash(owner.publicKey), 100n, recipient, 1000n, DAY, ethers.ZeroHash, 3600], 1000n);
  const address = account.address;
  const token = await net.deploy(mock(tokenName));
  const target = await net.deploy(mock('MockCallTarget'));
  await target.call('setToken', [token.address]);
  const hash = sdk.publicKeyHash(agent.publicKey);
  const run = async (action) => {
    const parsed = account.iface.parseTransaction({ data: action.data });
    return account.call(parsed.fragment.format('sighash'), [...parsed.args]);
  };
  const mine = async () => ({ account: address, keys: owner, now: net.now, nonce: await account.call('nonce') });
  const own = async (sign, args) => run(sign({ ...(await mine()), ...args }));
  const grant = (targets = [shop]) => own(sdk.signGrantAgentSession, { agentKeyHash: hash, allowedTargets: targets, perTxLimit: 50n, dailyLimit: 200n, expiresAt: net.now + 7 * DAY });
  const allowToken = async ({ walletLimit = 100n, walletPeriod = 500n, perTxLimit = 40n, dailyLimit = 90n } = {}) => {
    await own(sdk.signSetTokenLimits, { token: token.address, limit: walletLimit, periodLimit: walletPeriod });
    // Funded after the first limit: a first limit on a token already held waits for the delay.
    if ((await balanceOf(address)) === 0n) await token.call('mint', [address, 1000n]);
    await own(sdk.signSetAgentTokenPolicy, { agentKeyHash: hash, token: token.address, perTxLimit, dailyLimit });
  };
  const selector = (name) => target.iface.getFunction(name).selector;
  const allowCall = (name, extra = {}, to = target.address) => own(sdk.signSetAgentCallPolicy, { agentKeyHash: hash, target: to, selector: selector(name), ...extra });
  const nonceOf = async () => (await account.call('agentSession', [hash]))[5];
  const pay = async (to, amount, extra = {}) => sdk.signAgentTokenPayment({ account: address, keys: agent, now: net.now, agentNonce: await nonceOf(), token: token.address, to, amount, ...extra });
  const callAction = async (data, extra = {}) => sdk.signAgentContractCall({ account: address, keys: agent, now: net.now, agentNonce: await nonceOf(), target: target.address, data, ...extra });
  const encode = (name, args = []) => target.iface.encodeFunctionData(name, args);
  const strikes = () => account.call('strikeCount');
  const balanceOf = (who) => token.call('balanceOf', [who]);
  const allowance = () => token.call('allowance', [address, target.address]);
  const last = async () => ethers.decodeBytes32String(await account.call('lastViolationReason'));
  return { net, owner, agent, account, address, token, target, hash, run, own, grant, allowToken, allowCall, selector, pay, callAction, encode, strikes, balanceOf, allowance, nonceOf, last };
}

/** Runs a signed action that must be recorded as this breach and move nothing. */
async function struck(s, action, reason) {
  const before = [await s.strikes(), await s.balanceOf(s.address), await s.net.balance(s.address), await s.nonceOf()];
  await s.run(action);
  assert.deepEqual([await s.last(), await s.strikes(), await s.balanceOf(s.address), await s.net.balance(s.address), await s.nonceOf()],
    [reason, before[0] + 1n, before[1], before[2], before[3] + 1n]);
}

test('v7 reports its version and fits the size limit', async () => {
  const s = await setup();
  assert.equal(await s.account.call('VERSION'), 7n);
  assert.ok((compiled.runtime.length - 2) / 2 <= 24_576);
  assert.equal(sdk.PQ_AGENT_ACCOUNT_V7_BYTECODE, compiled.bytecode);
  assert.equal(sdk.PQ_AGENT_ACCOUNT_V7_RUNTIME_HASH, ethers.keccak256(compiled.runtime));
  assert.equal(ACCOUNT_CODE.v7, ethers.keccak256(compiled.runtime));
  assert.equal(ACCOUNT_CODE.v6, ethers.keccak256(RUNTIME_V6));
  assert.equal(sdk.PQ_AGENT_ACCOUNT_V6_RUNTIME_HASH, ACCOUNT_CODE.v6);
});

test('the SDK digests are the contract’s', async () => {
  const s = await setup();
  const base = { account: s.address, chainId: 97, agentKeyHash: s.hash, agentNonce: 3, deadline: 99 };
  assert.equal(sdk.agentTokenDigest({ ...base, token: s.token.address, to: shop, amount: 7n }),
    await s.account.call('agentTokenDigest', [s.hash, s.token.address, shop, 7n, 3, 99]));
  const data = s.encode('deposit', [9n]);
  assert.equal(sdk.agentCallDigest({ ...base, target: s.target.address, value: 5n, data, approvalAmount: 9n }),
    await s.account.call('agentCallDigest', [s.hash, s.target.address, 5n, data, 9n, 3, 99]));
});

for (const tokenName of ['MockBep20', 'MockSilentToken']) {
  test(`an agent pays a token within its caps (${tokenName})`, async () => {
    const s = await setup({ token: tokenName });
    await s.grant();
    await s.allowToken();
    const action = await s.pay(shop, 40n);
    await s.run(action);
    const paid = s.net.logs.map((l) => s.account.iface.parseLog(l)).find((e) => e?.name === 'AgentTokenPaid');
    assert.equal(await s.balanceOf(shop), 40n);
    assert.deepEqual([paid.args[0], paid.args[3], paid.args[4]], [s.hash, shop, 40n]);
    await reverts(s.run(action), 'BadSignature');
    await s.run(await s.pay(shop, 40n));
    await struck(s, await s.pay(shop, 11n), 'OVER_PERIOD_LIMIT');
    assert.deepEqual([...(await s.account.call('agentTokenPolicy', [s.hash, s.token.address]))], [40n, 90n, 80n]);
    assert.equal(await s.account.call('tokenPeriodSpent', [s.token.address]), 80n);
    s.net.warp(DAY + 1);
    await s.run(await s.pay(shop, 10n));
    assert.equal(await s.balanceOf(shop), 90n);
  });
}

test('token breaches are recorded as strikes and pay nothing', async () => {
  const s = await setup();
  await s.own(sdk.signSetMaxStrikes, { maxStrikes: 20 });
  await s.grant();
  await struck(s, await s.pay(shop, 1n), 'TOKEN_NOT_ALLOWED'); // no policy
  await s.own(sdk.signSetAgentTokenPolicy, { agentKeyHash: s.hash, token: s.token.address, perTxLimit: 40n, dailyLimit: 90n });
  await struck(s, await s.pay(shop, 1n), 'TOKEN_NOT_ALLOWED'); // the wallet itself has no limit for the token
  await s.allowToken({ walletLimit: 30n });
  await struck(s, await s.pay(stranger, 1n), 'TARGET_NOT_ALLOWED');
  await struck(s, await s.pay(ethers.ZeroAddress, 1n), 'TARGET_NOT_ALLOWED');
  await struck(s, await s.pay(shop, 0n), 'OVER_LIMIT');
  await struck(s, await s.pay(shop, 31n), 'OVER_LIMIT'); // above the wallet's per-payment limit
  await s.own(sdk.signSetAgentTokenPolicy, { agentKeyHash: s.hash, token: s.token.address, perTxLimit: 0n, dailyLimit: 0n });
  await struck(s, await s.pay(shop, 1n), 'TOKEN_NOT_ALLOWED'); // removed
});

test('the wallet’s token period cap binds an agent', async () => {
  const s = await setup();
  await s.grant();
  await s.allowToken({ walletPeriod: 50n });
  await s.run(await s.pay(shop, 40n));
  await struck(s, await s.pay(shop, 11n), 'OVER_PERIOD_LIMIT');
});

test('three token breaches freeze the vault, and a wrong signature never counts', async () => {
  const s = await setup();
  await s.grant();
  await s.allowToken();
  const forged = sdk.signAgentTokenPayment({ account: s.address, keys: s.agent, now: s.net.now, agentNonce: 99, token: s.token.address, to: stranger, amount: 1n });
  await reverts(s.run(forged), 'BadSignature');
  assert.equal(await s.strikes(), 0n);
  for (let i = 0; i < 3; i++) await s.run(await s.pay(stranger, 1n));
  assert.equal(await s.account.call('vaultFrozen'), true);
  await reverts(s.run(await s.pay(shop, 1n)), 'VaultFrozen');
  await reverts(s.run(await s.callAction(s.encode('ping'))), 'VaultFrozen');
});

test('an agent calls an allowed function with BNB value', async () => {
  const s = await setup();
  await s.grant();
  await s.allowCall('ping', { maxValue: 30n });
  await s.run(await s.callAction(s.encode('ping'), { value: 30n }));
  assert.deepEqual([await s.target.call('pings'), await s.net.balance(s.target.address)], [1n, 30n]);
  assert.equal(await s.account.call('periodSpent'), 30n);
  assert.equal((await s.account.call('agentSession', [s.hash]))[4], 30n);
  await struck(s, await s.callAction(s.encode('ping'), { value: 31n }), 'OVER_LIMIT');
});

test('a token approval is exact and always set back to zero, also after a partial pull', async () => {
  const s = await setup();
  await s.grant();
  await s.allowToken();
  await s.allowCall('deposit', { approvalToken: s.token.address, maxApproval: 25n });
  await s.run(await s.callAction(s.encode('deposit', [25n]), { approvalAmount: 25n }));
  assert.deepEqual([await s.balanceOf(s.target.address), await s.target.call('seenAllowance'), await s.allowance()], [25n, 25n, 0n]);
  await s.allowCall('pull', { approvalToken: s.token.address, maxApproval: 25n });
  await s.run(await s.callAction(s.encode('pull', [s.token.address, 5n]), { approvalAmount: 25n }));
  assert.deepEqual([await s.balanceOf(s.target.address), await s.allowance()], [30n, 0n]);
  // The whole approval counted against the caps, not only what was pulled.
  assert.equal((await s.account.call('agentTokenPolicy', [s.hash, s.token.address]))[2], 50n);
  assert.equal(await s.account.call('tokenPeriodSpent', [s.token.address]), 50n);
});

test('call abuse is recorded: self-call, wrong or short selector, code-less target, value and approval over the limit', async () => {
  const s = await setup();
  await s.own(sdk.signSetMaxStrikes, { maxStrikes: 20 });
  await s.grant();
  await s.allowToken();
  await s.allowCall('deposit', { approvalToken: s.token.address, maxApproval: 25n });
  await s.allowCall('ping', { maxValue: 1000n });
  const self = s.account.iface.encodeFunctionData('setMaxStrikes', [0n]);
  await struck(s, await s.callAction(self, { target: s.address }), 'CALL_NOT_ALLOWED');
  await struck(s, await s.callAction(s.encode('fail')), 'CALL_NOT_ALLOWED');
  await struck(s, await s.callAction('0x5c36b1'), 'CALL_NOT_ALLOWED');
  await struck(s, await s.callAction(s.encode('ping'), { target: stranger }), 'CALL_NOT_ALLOWED');
  await struck(s, await s.callAction(s.encode('ping'), { value: 51n }), 'OVER_LIMIT'); // above the agent's own limit
  await struck(s, await s.callAction(s.encode('ping'), { approvalAmount: 1n }), 'APPROVAL_NOT_ALLOWED');
  await struck(s, await s.callAction(s.encode('deposit', [26n]), { approvalAmount: 26n }), 'OVER_LIMIT');
  await s.own(sdk.signSetAgentTokenPolicy, { agentKeyHash: s.hash, token: s.token.address, perTxLimit: 0n, dailyLimit: 0n });
  await struck(s, await s.callAction(s.encode('deposit', [1n]), { approvalAmount: 1n }), 'APPROVAL_NOT_ALLOWED');
  assert.equal(await s.account.call('maxStrikes'), 20n);
  assert.equal(await s.allowance(), 0n);
});

test('the owner cannot allow raw ERC-20 selectors, itself, a code-less target or an unbounded approval', async () => {
  const s = await setup();
  await s.grant();
  const set = (extra) => s.own(sdk.signSetAgentCallPolicy, { agentKeyHash: s.hash, target: s.target.address, selector: s.selector('ping'), ...extra });
  for (const selector of ['0xa9059cbb', '0x095ea7b3', '0x23b872dd', '0x39509351', '0xd505accf', '0x00000000']) await reverts(set({ selector }), 'BadPolicy');
  await reverts(set({ target: s.address }), 'BadPolicy');
  await reverts(set({ target: stranger }), 'BadPolicy');
  await reverts(set({ maxApproval: 1n }), 'BadPolicy');
  await reverts(set({ approvalToken: s.token.address }), 'BadPolicy');
  await reverts(set({ approvalToken: stranger, maxApproval: 1n }), 'NotAToken');
  await reverts(set({ approvalToken: s.token.address, maxApproval: 1n << 192n }), 'BadPolicy');
  const token = (extra) => s.own(sdk.signSetAgentTokenPolicy, { agentKeyHash: s.hash, token: s.token.address, perTxLimit: 2n, dailyLimit: 5n, ...extra });
  await reverts(token({ token: s.address }), 'NotAToken');
  await reverts(token({ token: stranger }), 'NotAToken');
  await reverts(token({ dailyLimit: 1n }), 'BadPolicy');
  await reverts(token({ agentKeyHash: ethers.id('nobody') }), 'UnknownAgent');
  await reverts(s.account.call('setAgentTokenPolicy', [s.hash, s.token.address, 1n, 1n]), 'OnlySelf');
  await reverts(s.account.call('setAgentCallPolicy', [s.hash, s.target.address, s.selector('ping'), true, 0n, ethers.ZeroAddress, 0n]), 'OnlySelf');
});

test('a wallet with fixed recipients calls only contracts that are recipients', async () => {
  const s = await setup({ recipient: shop });
  await s.grant();
  await s.allowCall('ping', { maxValue: 10n });
  await struck(s, await s.callAction(s.encode('ping'), { value: 10n }), 'TARGET_NOT_ALLOWED');
});

test('a reverting target changes nothing and records nothing; reentrancy is blocked', async () => {
  const s = await setup();
  await s.grant();
  await s.allowToken();
  await s.allowCall('fail', { approvalToken: s.token.address, maxApproval: 25n });
  await reverts(s.run(await s.callAction(s.encode('fail'), { approvalAmount: 5n })), 'CallFailed');
  assert.deepEqual([await s.strikes(), await s.nonceOf(), await s.allowance()], [0n, 0n, 0n]);

  const attacker = await s.net.deploy(mock('MockReentrantCallTarget'));
  await s.allowCall('ping', {}, attacker.address);
  const inner = await s.pay(shop, 1n, { agentNonce: 1n });
  await attacker.call('arm', [s.address, inner.data]);
  await s.run(await s.callAction(s.encode('ping'), { target: attacker.address }));
  assert.equal(await attacker.call('refusal'), ethers.id('Reentrancy()').slice(0, 10));
  assert.equal(await s.balanceOf(shop), 0n);
});

test('revoked and expired agents are refused without a strike, and re-registering starts with no policies', async () => {
  const s = await setup();
  await s.grant();
  await s.allowToken();
  await s.allowCall('ping');
  await s.own(sdk.signRevokeAgentSession, { agentKeyHash: s.hash });
  await reverts(s.run(await s.pay(shop, 1n)), 'UnknownAgent');
  await reverts(s.run(await s.callAction(s.encode('ping'))), 'UnknownAgent');
  await s.grant();
  assert.equal((await s.account.call('agentTokenPolicy', [s.hash, s.token.address]))[0], 0n);
  assert.equal((await s.account.call('agentCallPolicy', [s.hash, s.target.address, s.selector('ping')]))[0], false);
  await struck(s, await s.callAction(s.encode('ping')), 'CALL_NOT_ALLOWED');
  await s.allowToken();
  s.net.warp(8 * DAY);
  await reverts(s.run(await s.pay(shop, 1n)), 'AgentExpired');
  await reverts(s.run(await s.callAction(s.encode('ping'))), 'AgentExpired');
  assert.equal(await s.strikes(), 1n);
});

test('the SDK reads v7 and v6 wallets and both policies', async () => {
  const s = await setup();
  await s.grant();
  await s.allowToken();
  await s.allowCall('deposit', { approvalToken: s.token.address, maxApproval: 25n, maxValue: 2n });
  const rpc = (code) => ({
    request: async ({ method, params }) => {
      if (method === 'eth_getCode') return code;
      if (method === 'eth_chainId') return '0x61';
      if (method === 'eth_getBlockByNumber') return { timestamp: ethers.toQuantity(s.net.now) };
      if (method === 'eth_getBalance') return ethers.toQuantity(await s.net.balance(s.address));
      const parsed = s.account.iface.parseTransaction({ data: params[0].data });
      const out = await s.account.peek(parsed.fragment.format('sighash'), [...parsed.args]);
      return s.account.iface.encodeFunctionResult(parsed.fragment, parsed.fragment.outputs.length === 1 ? [out] : [...out]);
    },
  });
  assert.equal((await sdk.readWalletState(rpc(compiled.runtime), s.address)).version, 7);
  assert.equal((await sdk.readWalletState(rpc(RUNTIME_V6), s.address)).version, 6);
  assert.deepEqual(await sdk.readAgentTokenPolicy(rpc(compiled.runtime), s.address, s.hash, s.token.address), { perTxLimit: 40n, dailyLimit: 90n, spent: 0n });
  const call = await sdk.readAgentCallPolicy(rpc(compiled.runtime), s.address, s.hash, s.target.address, s.selector('deposit'));
  assert.deepEqual([call.allowed, call.maxValue, ethers.getAddress(call.approvalToken), call.maxApproval], [true, 2n, s.token.address, 25n]);
});

function relayerFor(s, codeHash) {
  const sent = [];
  const relay = createRelayer({
    accounts: ACCOUNT_CODE,
    now: () => s.net.now * 1000,
    chain: {
      codeHash: async () => codeHash,
      read: (_a, name, args = []) => s.account.peek(name, args),
      simulate: async (_a, name, args) => s.account.peek(name, args).then(() => null, (e) => e.revert ?? 'reverted'),
      violation: async (_a, args, method) => {
        const [executed, why] = await s.account.peek(method, args);
        return executed ? null : ethers.decodeBytes32String(why);
      },
      estimateGas: async () => 400_000n,
      gasPrice: async () => 1_000_000_000n,
      send: async (_a, name, args) => { await s.account.call(name, args); sent.push(name); return `0x${'ab'.repeat(32)}`; },
    },
  });
  return { relay, sent };
}

test('the relayer carries token payments and calls for v7, and refuses them for v6', async () => {
  const s = await setup();
  await s.grant();
  await s.allowToken();
  await s.allowCall('ping', { maxValue: 3n });
  const v7 = relayerFor(s, ACCOUNT_CODE.v7);
  assert.equal((await v7.relay((await s.pay(shop, 5n)).relayPayload)).violation, undefined);
  assert.equal((await v7.relay((await s.callAction(s.encode('ping'), { value: 3n })).relayPayload)).violation, undefined);
  assert.equal((await v7.relay((await s.pay(stranger, 5n)).relayPayload)).violation, 'TARGET_NOT_ALLOWED');
  assert.equal((await v7.relay((await s.callAction(s.encode('ping'), { value: 4n })).relayPayload)).violation, 'OVER_LIMIT');
  assert.deepEqual(v7.sent, ['executeTokenAsAgentChecked', 'executeCallAsAgentChecked', 'executeTokenAsAgentChecked', 'executeCallAsAgentChecked']);
  const short = (await s.callAction('0x123456')).relayPayload;
  await assert.rejects(v7.relay(short), (e) => e.code === 'invalid_input' && e.reason === 'data');
  await assert.rejects(v7.relay((await s.callAction(`0x${'00'.repeat(2049)}`)).relayPayload), (e) => e.reason === 'data');

  const v6 = relayerFor(s, ACCOUNT_CODE.v6);
  for (const action of [await s.pay(shop, 1n), await s.callAction(s.encode('ping'))]) {
    await assert.rejects(v6.relay(action.relayPayload), (e) => e.code === 'not_a_pq_account');
  }
  const bnb = sdk.signAgentPayment({ account: s.address, keys: s.agent, now: s.net.now, agentNonce: await s.nonceOf(), target: shop, value: 1n });
  assert.ok((await v6.relay(bnb.relayPayload)).txHash);
});
