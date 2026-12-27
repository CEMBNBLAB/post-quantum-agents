// End-to-end run of PQAgentPrivateCircle on BSC testnet with the real Zama relayer.
// Uses the throwaway deployer in ./.testnet. It sends real testnet transactions.
//   npm run verify:private
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { ZamaSDK, MemoryStorage } from '@zama-fhe/sdk';
import { createConfig } from '@zama-fhe/sdk/ethers';
import { node } from '@zama-fhe/sdk/node';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { compile } from './compile.mjs';

const RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const USDC = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
const CUSDC = '0xbD875FBC6048461f703691793049Da082CeF9e78';
const provider = new ethers.JsonRpcProvider(RPC, 97, { staticNetwork: true });
const state = JSON.parse(readFileSync(new URL('./.testnet/state.json', import.meta.url)));
const wallet = new ethers.Wallet(state.deployerKey, provider);
const step = async (name, tx) => { const r = await (await tx).wait(); console.log('ok -', name, `(gas ${r.gasUsed})`, r.hash); return r; };
const sdkFor = (signer) => new ZamaSDK(createConfig({ chains: [{ ...bscTestnet, network: RPC }], signer, storage: new MemoryStorage(), permitStorage: new MemoryStorage(), relayers: { 97: node() } }));

const members = [1, 2].map(() => ({ keys: ml_dsa65.keygen(), view: ethers.Wallet.createRandom().connect(provider) }));
const { abi, bytecode } = compile('PQAgentPrivateCircle');
const vault = await new ethers.ContractFactory(abi, bytecode, wallet).deploy(members.map((m) => ethers.keccak256(m.keys.publicKey)), members.map((m) => m.view.address), 2, CUSDC);
await step('vault deployed', vault.deploymentTransaction());
const address = await vault.getAddress();

const usdc = new ethers.Contract(USDC, ['function mint(address,uint256)', 'function approve(address,uint256)'], wallet);
const cusdc = new ethers.Contract(CUSDC, ['function wrap(address,uint256)', 'function confidentialBalanceOf(address) view returns (bytes32)'], wallet);
await step('test USDC minted', usdc.mint(wallet.address, 100_000_000n));
await step('approved', usdc.approve(CUSDC, 100_000_000n));
await step('vault funded with 100 cUSDC', cusdc.wrap(address, 100_000_000n));
await step('balance shared with members', vault.shareBalance());

const sdk = sdkFor(wallet);
const to = ethers.Wallet.createRandom().address;
const enc = await sdk.encrypt({ values: [{ value: 25_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
const handle = ethers.hexlify(enc.encryptedValues[0]);
// Only a member can create a payment slot; anyone may relay it.
await assert.rejects(vault.prepare.staticCall(to, handle, enc.inputProof, 0, members[0].keys.publicKey, ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(to, handle)), ml_dsa65.keygen().secretKey)));
console.log('ok - a stranger cannot create a payment slot');
const allow = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(to, handle)), members[0].keys.secretKey);
await step('encrypted payment prepared', vault.prepare(to, handle, enc.inputProof, 0, members[0].keys.publicKey, allow));

const reader = sdkFor(members[1].view);
await reader.permits.grantPermit([address, CUSDC]);
const read = async (handle, contractAddress) => (await reader.decryption.decryptValues([{ encryptedValue: handle, contractAddress }]))[handle];
const [, amount] = await vault.payment(0);
assert.equal(await read(amount, address), 25_000_000n);
console.log('ok - a member decrypts the amount before signing: 25 cUSDC');

const deadline = Math.floor(Date.now() / 1000) + 3600;
const digest = ethers.getBytes(await vault.paymentDigest(0, deadline));
const approvals = members.map((m, i) => [i, m.keys.publicKey, ml_dsa65.sign(digest, m.keys.secretKey)]);
await step('paid with two ML-DSA signatures', vault.execute(0, approvals, deadline));

const [, , moved] = await vault.payment(0);
assert.equal(await read(moved, address), 25_000_000n);
assert.equal(await read(await cusdc.confidentialBalanceOf(address), CUSDC), 75_000_000n);
console.log('ok - members read: moved 25, balance 75. Vault', address);
process.exit(0);
