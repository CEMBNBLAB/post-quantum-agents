// A local EVM for contract tests: chain 97, real ML-DSA-65 (0x71) and SLH-DSA-SHA2-128s (0x72) precompiles
// and a clock the test moves.
import { createEVM } from '@ethereumjs/evm';
import { Mainnet, createCustomCommon } from '@ethereumjs/common';
import { Address, createAccount, createAddressFromString } from '@ethereumjs/util';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { ethers } from 'ethers';
import assert from 'node:assert/strict';

export const addr = (n) => ethers.getAddress('0x' + n.toString(16).padStart(40, '0'));
const hexAddr = (a) => createAddressFromString(a);

const mldsa = (opts) => {
  const data = opts.data;
  let valid = false;
  if (data.length === 1952 + 32 + 3309) {
    valid = ml_dsa65.verify(data.slice(1984), data.slice(1952, 1984), data.slice(0, 1952));
  }
  return { executionGasUsed: 100_000n, returnValue: ethers.getBytes(ethers.toBeHex(valid ? 1 : 0, 32)) };
};

const slhdsa = (opts) => {
  const data = opts.data;
  const valid = data.length === 32 + 32 + 7856 && slh_dsa_sha2_128s.verify(data.slice(64), data.slice(32, 64), data.slice(0, 32));
  return { executionGasUsed: 30_000n, returnValue: ethers.getBytes(ethers.toBeHex(valid ? 1 : 0, 32)) };
};

export async function chain({ chainId = 97, precompile = true } = {}) {
  const common = createCustomCommon({ chainId }, Mainnet, { hardfork: 'cancun' });
  const evm = await createEVM({ common, customPrecompiles: precompile ? [{ address: hexAddr(addr(0x71)), function: mldsa }, { address: hexAddr(addr(0x72)), function: slhdsa }] : [] });
  let now = 1_800_000_000n;
  let caller = addr(0xc0de);
  await evm.stateManager.putAccount(hexAddr(caller), createAccount({ balance: 10n ** 24n }));

  const run = async (to, data, value = 0n, from = caller) => {
    await evm.journal.cleanup();
    const result = await evm.runCall({
      caller: hexAddr(from), origin: hexAddr(from), to: to ? hexAddr(to) : undefined, data: ethers.getBytes(data), value, gasLimit: 30_000_000n,
      block: { header: { number: 1n, timestamp: now, coinbase: hexAddr(addr(0)), difficulty: 0n, prevRandao: new Uint8Array(32), gasLimit: 30_000_000n, baseFeePerGas: 0n, getBlobGasPrice: () => 1n } },
    });
    return { ...result.execResult, created: result.createdAddress };
  };

  let peeking = Promise.resolve();
  let logs = [];
  let peekingNow = false;

  return {
    /** The events of the last call made through a contract (not of a `peek`). */
    get logs() { return logs; },
    get now() { return Number(now); },
    warp: (seconds) => { now += BigInt(seconds); },
    balance: async (a) => (await evm.stateManager.getAccount(hexAddr(a)))?.balance ?? 0n,
    at: (address, abi) => contract(address, abi),
    setStorage: (a, slot, value) => evm.stateManager.putStorage(hexAddr(a), ethers.getBytes(ethers.toBeHex(slot, 32)), ethers.getBytes(ethers.toBeHex(value, 32))),
    setCode: (a, code) => evm.stateManager.putCode(hexAddr(a), ethers.getBytes(code)),
    send: async (to, value) => assert.equal((await run(to, '0x', value)).exceptionError, undefined),
    async deploy({ abi, bytecode }, args = [], value = 0n) {
      const data = ethers.concat([bytecode, new ethers.Interface(abi).encodeDeploy(args)]);
      const out = await run(null, data, value);
      assert.equal(out.exceptionError, undefined, 'deployment failed');
      return contract(out.created.toString(), abi);
    },
  };

  function contract(address, abi, sender) {
    const iface = new ethers.Interface(abi);
    const call = async (name, args = [], value = 0n) => {
      const out = await run(address, iface.encodeFunctionData(name, args), value, sender ?? caller);
      if (out.exceptionError) {
        const revert = ethers.hexlify(out.returnValue);
        if (revert === '0x') throw new Error(`${name} failed: ${out.exceptionError.error}`);
        const error = new Error(iface.parseError(revert)?.name ?? `${out.exceptionError.error} ${revert}`);
        error.revert = iface.parseError(revert)?.name;
        throw error;
      }
      if (!peekingNow) logs = (out.logs ?? []).map(([from, topics, data]) => ({ address: ethers.hexlify(from), topics: topics.map((t) => ethers.hexlify(t)), data: ethers.hexlify(data) }));
      const result = iface.decodeFunctionResult(name, out.returnValue);
      return result.length === 1 ? result[0] : result;
    };
    /** What a call would return (an eth_call): the state is put back afterwards. */
    // One at a time: the EVM's checkpoints cannot be interleaved.
    const peek = (name, args = []) => (peeking = peeking.catch(() => {}).then(() => isolated(name, args)));
    const isolated = async (name, args) => {
      await evm.journal.cleanup();
      await evm.stateManager.checkpoint();
      peekingNow = true;
      try {
        return await call(name, args);
      } finally {
        peekingNow = false;
        await evm.stateManager.revert();
      }
    };
    return { address: ethers.getAddress(address), iface, call, peek, from: (who) => contract(address, abi, who) };
  }
}

/** Asserts that a call reverts with this custom error. */
export const reverts = (promise, name) => assert.rejects(promise, (e) => {
  assert.equal(e.revert, name, `expected ${name}, got ${e.message}`);
  return true;
});

export const keys = () => {
  const k = ml_dsa65.keygen();
  return { ...k, hash: ethers.keccak256(k.publicKey) };
};
export const sign = (k, digest) => ml_dsa65.sign(ethers.getBytes(digest), k.secretKey);
