import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPublicClient, custom } from 'viem';
import {
  BNB_NETWORKS, bscTestnet, getBnbNetwork, MLDSA65_PRECOMPILE, MLDSA65_VERIFY_GAS, probePqPrecompile, probeVector,
  SLHDSA_128S_PRECOMPILE, verifyMlDsa65, type Hex,
} from '../src/index.ts';

const ONE = `0x${'0'.repeat(63)}1`;
const ZERO = `0x${'0'.repeat(64)}`;

test('network table', () => {
  assert.deepEqual(BNB_NETWORKS.map((n) => [n.id, n.pq.status]), [[97, 'active'], [56, 'pending'], [5611, 'unavailable'], [204, 'unavailable']]);
  assert.equal(getBnbNetwork(1), undefined);
  assert.equal(MLDSA65_PRECOMPILE.slice(-2), '71');
  assert.equal(SLHDSA_128S_PRECOMPILE.slice(-2), '72');
  assert.equal(MLDSA65_VERIFY_GAS, 9000);
});

test('the probe vector is deterministic and genuinely valid', () => {
  const { good, bad } = probeVector();
  const parts = (d: Hex) => [`0x${d.slice(2, 2 + 1952 * 2)}`, `0x${d.slice(3906, 3970)}`, `0x${d.slice(3970)}`] as [Hex, Hex, Hex];
  assert.equal(verifyMlDsa65(...parts(good)), true);
  assert.equal(verifyMlDsa65(...parts(bad)), false);
});

/** A node on `chainId` whose 0x71 gives this answer. */
const node = (chainId: number, answer: (data: string) => string) => ({
  async request({ method, params }: { method: string; params?: any }) {
    if (method === 'eth_chainId') return `0x${chainId.toString(16)}`;
    assert.equal(params[0].to, MLDSA65_PRECOMPILE);
    return answer(params[0].data);
  },
});
const real = (data: string) => (data === probeVector().good ? ONE : ZERO);

test('the probe reports support only for a precompile that accepts good and rejects bad', async () => {
  assert.deepEqual(await probePqPrecompile(node(97, real), 97), { supported: true, chainId: 97 });
  const reason = async (client: Parameters<typeof probePqPrecompile>[0], id = 97) => {
    const r = await probePqPrecompile(client, id);
    return r.supported ? 'supported' : r.reason;
  };
  assert.equal(await reason(node(56, () => '0x'), 56), 'no_precompile');
  assert.equal(await reason(node(97, () => ZERO)), 'no_precompile');
  assert.equal(await reason(node(97, () => ONE)), 'accepts_bad_signature');
  assert.equal(await reason(node(56, real)), 'wrong_chain');
  assert.equal(await reason({ request: async () => { throw new Error('down'); } }), 'rpc_error');
});

test('a viem client works as it is', async () => {
  const client = createPublicClient({ chain: bscTestnet, transport: custom(node(97, real)) });
  assert.equal((await probePqPrecompile(client, 97)).supported, true);
});
