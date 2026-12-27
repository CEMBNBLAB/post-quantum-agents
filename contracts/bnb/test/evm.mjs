// A local EVM for contract tests: chain 97, a real ML-DSA-65 precompile at 0x71 and a clock the test moves.
import { createEVM } from '@ethereumjs/evm';
import { Mainnet, createCustomCommon } from '@ethereumjs/common';
import { Address, createAccount, createAddressFromString } from '@ethereumjs/util';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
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

export async function chain() {
  const common = createCustomCommon({ chainId: 97 }, Mainnet, { hardfork: 'cancun' });
  const evm = await createEVM({ common, customPrecompiles: [{ address: hexAddr(addr(0x71)), function: mldsa }] });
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

  return {
    get now() { return Number(now); },
    warp: (seconds) => { now += BigInt(seconds); },
    balance: async (a) => (await evm.stateManager.getAccount(hexAddr(a)))?.balance ?? 0n,
    setCode: (a, code) => evm.stateManager.putCode(hexAddr(a), ethers.getBytes(code)),
    send: async (to, value) => assert.equal((await run(to, '0x', value)).exceptionError, undefined),
    async deploy({ abi, bytecode }, args = [], value = 0n) {
      const data = ethers.concat([bytecode, new ethers.Interface(abi).encodeDeploy(args)]);
      const out = await run(null, data, value);
      assert.equal(out.exceptionError, undefined, 'deployment failed');
      return contract(out.created.toString(), abi);
    },
  };

  function contract(address, abi) {
    const iface = new ethers.Interface(abi);
    const call = async (name, args = [], value = 0n) => {
      const out = await run(address, iface.encodeFunctionData(name, args), value);
      if (out.exceptionError) {
        const revert = ethers.hexlify(out.returnValue);
        if (revert === '0x') throw new Error(`${name} failed: ${out.exceptionError.error}`);
        const error = new Error(iface.parseError(revert)?.name ?? `${out.exceptionError.error} ${revert}`);
        error.revert = iface.parseError(revert)?.name;
        throw error;
      }
      const result = iface.decodeFunctionResult(name, out.returnValue);
      return result.length === 1 ? result[0] : result;
    };
    return { address: ethers.getAddress(address), iface, call };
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
