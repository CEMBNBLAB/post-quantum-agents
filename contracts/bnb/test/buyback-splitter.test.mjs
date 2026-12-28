import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { compile } from '../compile.mjs';
import { addr, chain, reverts } from './evm.mjs';

const splitterC = compile('PQABuybackSplitter');
const mock = (name) => compile('test/BuybackMocks', name);
const [pqaC, routerC, foreignC, receiverC] = ['MockPqa', 'MockBuybackRouter', 'MockForeignToken', 'ReentrantReceiver'].map(mock);
const E = ethers.parseEther;
const DEAD = '0x000000000000000000000000000000000000dEaD';
const [alice, bob, dev, pool, keeper, weth] = [addr(0xa11ce), addr(0xb0b), addr(0xde), addr(0x900), addr(0xcee), addr(0xeeee)];
const HOUR = 3600;
const DAY = 24 * HOUR;
// One call at a time: the local EVM cannot interleave them.
const readAll = async (contract, names) => {
  const values = [];
  for (const name of names) values.push(await contract.call(name));
  return values;
};
const tag = (text) => ethers.encodeBytes32String(text);

async function setup({ treasury = dev, delay = 0 } = {}) {
  const net = await chain();
  const pqa = await net.deploy(pqaC);
  const router = await net.deploy(routerC, [weth, pqa.address]);
  await pqa.call('mint', [router.address, E('1000000')]);
  const splitter = await net.deploy(splitterC, [pqa.address, router.address, treasury, pool, keeper, delay]);
  for (const who of [alice, bob, keeper]) await net.send(who, E('10'));
  const owner = await splitter.call('owner');
  const events = (name) => net.logs.filter((l) => l.address.toLowerCase() === splitter.address.toLowerCase()).map((l) => splitter.iface.parseLog(l)).filter((e) => e?.name === name);
  const run = (min = 1n, who = keeper) => splitter.from(who).call('executeBuybackAndDistribute', [min, net.now + 600]);
  const schedule = async (kind, args) => {
    await splitter.call(`schedule${kind}`, args);
    return events('TimelockQueued')[0].args.opId;
  };
  const apply = async (kind, args) => {
    const opId = await schedule(kind, args);
    net.warp(DAY);
    await splitter.call(`execute${kind}`, [opId, ...args]);
    return opId;
  };
  const burned = () => pqa.call('balanceOf', [DEAD]);
  return { net, pqa, router, splitter, owner, events, run, schedule, apply, burned };
}

test('the constructor refuses bad addresses and delays, and fills the defaults', async () => {
  const { net, pqa, router, splitter, owner } = await setup();
  const good = [pqa.address, router.address, dev, pool, keeper, 0];
  for (const [i, bad] of [[0, ethers.ZeroAddress], [0, alice], [1, ethers.ZeroAddress], [1, alice], [2, ethers.ZeroAddress], [3, ethers.ZeroAddress], [5, HOUR - 1], [5, 7 * DAY + 1]]) {
    await assert.rejects(net.deploy(splitterC, good.with(i, bad)), `argument ${i} = ${bad}`);
  }
  for (const delay of [HOUR, 7 * DAY]) assert.equal(await (await net.deploy(splitterC, good.with(5, delay))).call('timelockDelay'), BigInt(delay));
  await net.deploy(splitterC, good.with(4, ethers.ZeroAddress));
  assert.deepEqual(
    await readAll(splitter, ['buybackBps', 'devBps', 'relayerBps', 'timelockDelay', 'adminEpoch', 'wbnb', 'pqaToken', 'paused']),
    [5000n, 3000n, 2000n, BigInt(DAY), 1n, weth, pqa.address, false],
  );
  assert.notEqual(owner, ethers.ZeroAddress);
});

test('revenue is counted per source, with an event', async () => {
  const { net, splitter, events } = await setup();
  await splitter.from(alice).call('depositRevenue', [tag('LAUNCHPAD')], E('1'));
  assert.deepEqual(events('RevenueReceived')[0].args.toArray(), [alice, tag('LAUNCHPAD'), E('1')]);
  await splitter.from(bob).call('depositRevenue', [ethers.ZeroHash], E('2'));
  await net.send(splitter.address, E('3'));
  assert.equal(events('RevenueReceived').length, 1);
  await reverts(splitter.call('depositRevenue', [tag('PQ_NFT')]), 'ZeroAmount');
  assert.equal(await splitter.call('revenueBySource', [tag('LAUNCHPAD')]), E('1'));
  assert.equal(await splitter.call('revenueBySource', [tag('DIRECT')]), E('5'));
  assert.equal(await splitter.call('SOURCE_DIRECT'), tag('DIRECT'));
  assert.equal(await splitter.call('totalBnbReceived'), E('6'));
});

test('a buyback splits 50/30/20 with no dust and burns what it buys', async () => {
  const { net, splitter, events, run, burned } = await setup();
  const value = E('1') + 7n;
  await net.send(splitter.address, value);
  const buyback = value * 5000n / 10_000n;
  const toDev = value * 3000n / 10_000n;
  const toPool = value - buyback - toDev;
  await run(buyback * 1000n);
  assert.deepEqual(events('BuybackBurned')[0].args.toArray(), [1n, value, buyback, buyback * 1000n, toDev, toPool, keeper]);
  assert.deepEqual([await net.balance(dev), await net.balance(pool), await net.balance(splitter.address)], [toDev, toPool, 0n]);
  assert.equal(await burned(), buyback * 1000n);
  assert.deepEqual(await readAll(splitter, ['totalBuybackBnb', 'totalPqaBurned', 'totalDevBnb', 'totalRelayerBnb', 'buybackEpoch']), [buyback, buyback * 1000n, toDev, toPool, 1n]);
  // The owner may run it too.
  await net.send(splitter.address, E('1'));
  await run(1n, await splitter.call('owner'));
  assert.equal(await splitter.call('buybackEpoch'), 2n);
});

test('a fee-on-transfer token is counted by what reaches the burn address', async () => {
  const { net, pqa, router, splitter, run, burned } = await setup();
  await pqa.call('setFee', [500n]);
  await net.send(splitter.address, E('2'));
  // The router refuses first: only 950 of the 1000 arrive.
  await assert.rejects(run(E('1000')));
  await router.call('setLenient', [true]);
  await reverts(run(E('1000')), 'Slippage');
  await run(E('950'));
  assert.equal(await burned(), E('950'));
  assert.equal(await splitter.call('totalPqaBurned'), E('950'));
});

test('a buyback needs a minimum, a live deadline, a balance, the right caller and no pause', async () => {
  const { net, splitter, run } = await setup();
  await reverts(run(), 'ZeroAmount');
  await net.send(splitter.address, E('1'));
  await reverts(run(0n), 'ZeroAmount');
  await reverts(splitter.from(keeper).call('executeBuybackAndDistribute', [1n, net.now - 1]), 'Expired');
  await reverts(run(1n, alice), 'NotKeeperOrOwner');
  for (const name of ['pause', 'unpause']) await reverts(splitter.from(keeper).call(name), 'NotOwner');
  await splitter.call('pause');
  await reverts(run(), 'IsPaused');
  await splitter.call('unpause');
  await run();
});

test('a recipient that refuses BNB reverts the whole buyback', async () => {
  const net = await chain();
  const treasury = await net.deploy(receiverC);
  const pqa = await net.deploy(pqaC);
  const router = await net.deploy(routerC, [weth, pqa.address]);
  await pqa.call('mint', [router.address, E('1000000')]);
  const splitter = await net.deploy(splitterC, [pqa.address, router.address, treasury.address, pool, keeper, 0]);
  await net.send(keeper, E('1'));
  await treasury.call('setRefuse', [true]);
  await net.send(splitter.address, E('1'));
  await reverts(splitter.from(keeper).call('executeBuybackAndDistribute', [1n, net.now]), 'TransferFailed');
  assert.deepEqual([await net.balance(splitter.address), await pqa.call('balanceOf', [DEAD])], [E('1'), 0n]);
});

test('a recipient cannot re-enter, even when it is the keeper', async () => {
  const net = await chain();
  const attacker = await net.deploy(receiverC);
  const pqa = await net.deploy(pqaC);
  const router = await net.deploy(routerC, [weth, pqa.address]);
  await pqa.call('mint', [router.address, E('1000000')]);
  const splitter = await net.deploy(splitterC, [pqa.address, router.address, attacker.address, pool, attacker.address, 0]);
  const run = splitter.iface.encodeFunctionData('executeBuybackAndDistribute', [1n, net.now + 600]);
  for (const [name, payload] of [['executeBuybackAndDistribute', run], ['burnStrandedPqa', splitter.iface.encodeFunctionData('burnStrandedPqa')]]) {
    await attacker.call('arm', [splitter.address, payload]);
    await net.send(splitter.address, E('1'));
    await attacker.call('forward', [splitter.address, run]);
    assert.equal(await attacker.call('lastError'), splitter.iface.getError('Reentrancy').selector, name);
  }
  assert.equal(await splitter.call('buybackEpoch'), 2n);
});

test('stranded $PQA can only be burned, by anyone', async () => {
  const { pqa, splitter, events, burned } = await setup();
  await reverts(splitter.call('burnStrandedPqa'), 'ZeroAmount');
  await pqa.call('mint', [splitter.address, E('10')]);
  await pqa.call('setFee', [1000n]);
  await splitter.from(alice).call('burnStrandedPqa');
  assert.deepEqual(events('StrandedPqaBurned')[0].args.toArray(), [E('9'), alice]);
  assert.deepEqual([await burned(), await splitter.call('totalPqaBurned'), await pqa.call('balanceOf', [splitter.address])], [E('9'), E('9'), 0n]);
});

test('$PQA can never be rescued; other tokens only through the timelock', async () => {
  const { net, pqa, splitter, apply } = await setup();
  await reverts(splitter.call('scheduleRescueToken', [pqa.address, alice, 1n]), 'CannotRescuePqa');
  await reverts(splitter.call('executeRescueToken', [ethers.ZeroHash, pqa.address, alice, 1n]), 'CannotRescuePqa');
  const other = await net.deploy(foreignC);
  await other.call('mint', [splitter.address, 100n]);
  for (const bad of [[alice, alice, 1n], [other.address, ethers.ZeroAddress, 1n], [other.address, alice, 0n]]) await reverts(splitter.call('scheduleRescueToken', bad), 'BadConfig');
  await apply('RescueToken', [other.address, alice, 100n]);
  assert.equal(await other.call('balanceOf', [alice]), 100n);
});

test('the split keeps a 25% buyback floor and waits out the timelock', async () => {
  const { net, splitter, schedule, run } = await setup();
  for (const bad of [[2499n, 5501n, 2000n], [5000n, 3000n, 1999n], [5000n, 3000n, 2001n]]) await reverts(splitter.call('scheduleSplit', bad), 'BadConfig');
  await reverts(splitter.from(alice).call('scheduleSplit', [2500n, 5000n, 2500n]), 'NotOwner');
  const args = [2500n, 5000n, 2500n];
  const opId = await schedule('Split', args);
  await reverts(splitter.call('executeSplit', [opId, ...args]), 'TimelockNotReady');
  net.warp(DAY - 1);
  await reverts(splitter.call('executeSplit', [opId, ...args]), 'TimelockNotReady');
  net.warp(1);
  await reverts(splitter.call('executeSplit', [opId, 3000n, 5000n, 2000n]), 'OperationMismatch');
  await reverts(splitter.call('executeKeeper', [opId, alice]), 'OperationMismatch');
  await reverts(splitter.from(alice).call('executeSplit', [opId, ...args]), 'NotOwner');
  await splitter.call('executeSplit', [opId, ...args]);
  await reverts(splitter.call('executeSplit', [opId, ...args]), 'OperationExecuted');
  await net.send(splitter.address, E('1'));
  await run();
  assert.deepEqual([await net.balance(dev), await net.balance(pool)], [E('0.5'), E('0.25')]);
});

test('queued operations can be cancelled and expire after seven days', async () => {
  const { net, splitter, schedule } = await setup();
  const [first, second, late] = [await schedule('Keeper', [alice]), await schedule('Keeper', [alice]), await schedule('Keeper', [bob])];
  assert.notEqual(first, second);
  await reverts(splitter.from(alice).call('cancelTimelockOp', [first]), 'NotOwner');
  await splitter.call('cancelTimelockOp', [first]);
  await reverts(splitter.call('cancelTimelockOp', [first]), 'OperationCanceled');
  await reverts(splitter.call('cancelTimelockOp', [ethers.id('none')]), 'UnknownOperation');
  net.warp(8 * DAY);
  await reverts(splitter.call('executeKeeper', [first, alice]), 'OperationCanceled');
  await splitter.call('executeKeeper', [second, alice]);
  net.warp(1);
  await reverts(splitter.call('executeKeeper', [late, bob]), 'TimelockExpired');
  assert.equal(await splitter.call('keeper'), alice);
});

test('recipients, router, keeper and delay change through the timelock', async () => {
  const { net, pqa, router, splitter, apply, schedule } = await setup();
  for (const name of ['scheduleDevTreasury', 'scheduleRelayerPool']) {
    for (const bad of [ethers.ZeroAddress, splitter.address]) await reverts(splitter.call(name, [bad]), 'BadConfig');
  }
  await apply('DevTreasury', [alice]);
  await apply('RelayerPool', [bob]);
  await apply('Keeper', [ethers.ZeroAddress]);
  const wrongWeth = await net.deploy(routerC, [alice, pqa.address]);
  for (const bad of [alice, wrongWeth.address]) await reverts(splitter.call('scheduleRouter', [bad]), 'BadConfig');
  const next = await net.deploy(routerC, [weth, pqa.address]);
  await apply('Router', [next.address]);
  for (const bad of [HOUR - 1, 7 * DAY + 1]) await reverts(splitter.call('scheduleTimelockDelay', [bad]), 'BadConfig');
  await apply('TimelockDelay', [HOUR]);
  assert.deepEqual(await readAll(splitter, ['devTreasury', 'relayerPool', 'keeper', 'router', 'timelockDelay']), [alice, bob, ethers.ZeroAddress, next.address, BigInt(HOUR)]);
  assert.notEqual(next.address, router.address);
  const opId = await schedule('Keeper', [keeper]);
  net.warp(HOUR);
  await splitter.call('executeKeeper', [opId, keeper]);
});

test('ownership moves in two steps and voids what was queued before', async () => {
  const { net, splitter, owner, schedule } = await setup();
  await reverts(splitter.from(alice).call('transferOwnership', [alice]), 'NotOwner');
  for (const bad of [ethers.ZeroAddress, owner]) await reverts(splitter.call('transferOwnership', [bad]), 'BadConfig');
  await reverts(splitter.call('cancelOwnershipTransfer'), 'NoPendingTransfer');
  await splitter.call('transferOwnership', [alice]);
  await splitter.call('cancelOwnershipTransfer');
  await reverts(splitter.from(alice).call('acceptOwnership'), 'NotPendingOwner');
  const opId = await schedule('DevTreasury', [bob]);
  await splitter.call('transferOwnership', [alice]);
  await reverts(splitter.from(bob).call('acceptOwnership'), 'NotPendingOwner');
  await splitter.from(alice).call('acceptOwnership');
  assert.deepEqual([await splitter.call('owner'), await splitter.call('pendingOwner'), await splitter.call('adminEpoch')], [alice, ethers.ZeroAddress, 2n]);
  net.warp(DAY);
  await reverts(splitter.from(alice).call('executeDevTreasury', [opId, bob]), 'StaleOperation');
  await reverts(splitter.call('pause'), 'NotOwner');
  await splitter.from(alice).call('pause');
});

test('the selectors the API reads match the contract, and the runtime fits', (t) => {
  const iface = new ethers.Interface(splitterC.abi);
  for (const [name, selector] of [['buybackEpoch', '0xa686f400'], ['totalBnbReceived', '0xc1f5138a'], ['totalBuybackBnb', '0x2cb8a2fa'], ['totalPqaBurned', '0x6a47fcfd']]) {
    assert.equal(iface.getFunction(name).selector, selector, name);
  }
  const size = (splitterC.runtime.length - 2) / 2;
  t.diagnostic(`PQABuybackSplitter runtime: ${size} bytes`);
  assert.ok(size < 24_576);
});
