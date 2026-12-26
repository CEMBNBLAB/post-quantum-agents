// Read-only check of PQAgentCircle against BSC testnet: no key, no gas. The contract is injected with an
// eth_call state override and the real 0x71 precompile judges signatures made by the shared signing code.
//   npm run verify:circle
import assert from 'node:assert/strict';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { ethers } from 'ethers';
import { keyHash, paymentDigest, signPayment, signRotation } from '../../lib/hub-protocol/src/circle.ts';
import { ABI, RUNTIME } from '../../artifacts/post-quantum-agents/src/lib/onchain/circle-contract.ts';

const provider = new ethers.JsonRpcProvider(process.env.BSC_TESTNET_RPC ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545', 97, { staticNetwork: true });
const vault = '0x' + 'c1'.repeat(20);
const iface = new ethers.Interface(ABI);
const members = [1, 2, 3].map(() => ml_dsa65.keygen());
const payment = { vault, nonce: 0, to: '0x' + 'b7'.repeat(20), value: '0', deadline: Math.floor(Date.now() / 1000) + 3600 };
const word = (n) => ethers.toBeHex(n, 32);
// Storage: slot 0 keys (array), 1 threshold, 2 nonce.
const base = BigInt(ethers.keccak256(word(0)));
const state = { [word(0)]: word(3), [word(1)]: word(2) };
members.forEach((m, i) => { state[word(base + BigInt(i))] = keyHash(m.publicKey); });
const override = { [vault]: { code: RUNTIME, stateDiff: state } };
const call = (data) => provider.send('eth_call', [{ to: vault, data }, 'latest', override]);
const approval = (i, signer = i) => [i, members[i].publicKey, signPayment(members[signer].secretKey, payment)];
const execute = (approvals) => call(iface.encodeFunctionData('execute', [approvals, payment.to, payment.value, payment.deadline]));
const rejects = async (approvals, name) => {
  await assert.rejects(execute(approvals), (e) => JSON.stringify(e).includes(iface.getError(name).selector), name);
  console.log('ok - rejects with', name);
};

const digest = iface.decodeFunctionResult('paymentDigest', await call(iface.encodeFunctionData('paymentDigest', [payment.to, payment.value, 0, payment.deadline])))[0];
assert.equal(digest, ethers.hexlify(paymentDigest(payment)));
console.log('ok - browser and contract digests match');
assert.equal(await execute([approval(0), approval(2)]), '0x');
console.log('ok - two of three members can pay');
await rejects([approval(0)], 'NotEnoughApprovals');
await rejects([approval(0), approval(0)], 'BadMember');
await rejects([approval(0), approval(1, 2)], 'BadSignature');

// Key replacement: the same threshold, and only for a genuinely new key.
const newKey = ml_dsa65.keygen().publicKey;
const rotation = { vault, nonce: 0, member: 1, newPublicKey: newKey, deadline: payment.deadline };
const vote = (i, signer = i) => [i, members[i].publicKey, signRotation(members[signer].secretKey, rotation)];
const rotate = (approvals, member = 1, hash = keyHash(newKey)) =>
  call(iface.encodeFunctionData('rotate', [approvals, member, hash, rotation.deadline]));
const refuses = async (promise, name) => {
  await assert.rejects(promise, (e) => JSON.stringify(e).includes(iface.getError(name).selector), name);
  console.log('ok - rotation rejects with', name);
};
assert.equal(await rotate([vote(0), vote(2)]), '0x');
console.log('ok - two of three members can replace the third key');
await refuses(rotate([vote(0)]), 'NotEnoughApprovals');
await refuses(rotate([vote(0), vote(2, 1)]), 'BadSignature');
await refuses(rotate([vote(0), vote(2)], 0), 'BadSignature');
await refuses(rotate([vote(0), vote(2)], 1, keyHash(members[0].publicKey)), 'BadMembers');
