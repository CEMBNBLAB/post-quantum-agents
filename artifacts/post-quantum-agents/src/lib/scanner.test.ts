import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AbiCoder } from 'ethers';
import { SCAN_NETWORKS, scanAddress, type Published } from './scanner.ts';
import type { Rpc } from './pqa/exposure.ts';

const ADDRESS = '0x' + 'ab'.repeat(20);
const OWNERS = ['0x' + '11'.repeat(20), '0x' + '22'.repeat(20)];
const coder = AbiCoder.defaultAbiCoder();
const none = async () => null;

/** A chain where `contracts` (by network) have code and `sent` addresses have sent transactions. */
const fake = ({ code = {} as Record<string, string>, sent = [] as string[], calls = {} as Record<string, string>, down = '' } = {}): Rpc =>
  async (url, method, params) => {
    if (url === down) throw new Error('offline');
    const target = (typeof params[0] === 'string' ? params[0] : (params[0] as { to: string }).to).toLowerCase();
    if (method === 'eth_getCode') return target === ADDRESS ? code[url] ?? '0x' : '0x';
    if (method === 'eth_getTransactionCount') return sent.map((s) => s.toLowerCase()).includes(target) ? '0x2' : '0x0';
    const result = calls[(params[0] as { data: string }).data];
    if (!result) throw new Error('revert');
    return result;
  };

const [mainnet, testnet] = SCAN_NETWORKS.map((n) => n.rpc);

test('a wallet scores 60 until its key is public, then 20', async () => {
  assert.equal((await scanAddress(ADDRESS, none, fake())).score, 60);
  assert.equal((await scanAddress(ADDRESS, none, fake({ sent: [ADDRESS] }))).score, 20);
  // A network that did not answer is never reported as safe.
  assert.equal((await scanAddress(ADDRESS, none, fake({ down: testnet }))).score, null);
});

test('a verified PQ Safe Wallet is recognised on testnet', async () => {
  const published: Published = { kind: 'account', version: 3, name: 'PQAgentAccount v3' };
  const { id } = await import('ethers');
  const scan = await scanAddress(ADDRESS, async () => published, fake({ code: { [testnet]: '0x6001' }, calls: { [id('anyRecipient()').slice(0, 10)]: coder.encode(['bool'], [true]) } }));
  assert.equal(scan.score, 90);
  assert.equal(scan.verified?.safeWallet, true);
});

test('an unknown contract gets no score; a multisig is judged by its owners', async () => {
  assert.equal((await scanAddress(ADDRESS, none, fake({ code: { [mainnet]: '0x6001' } }))).score, null);
  const calls = { '0xa0e67e2b': coder.encode(['address[]'], [OWNERS]), '0xe75235b8': coder.encode(['uint256'], [2]) };
  const one = await scanAddress(ADDRESS, none, fake({ code: { [mainnet]: '0x6001' }, calls, sent: [OWNERS[0]] }));
  assert.equal(one.score, 60);
  assert.equal(one.multisig?.threshold, 2);
  assert.equal((await scanAddress(ADDRESS, none, fake({ code: { [mainnet]: '0x6001' }, calls, sent: OWNERS }))).score, 20);
});
