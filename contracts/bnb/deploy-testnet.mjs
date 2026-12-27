// Deploys PQAgentAccount to BSC Chapel testnet and runs one ML-DSA-65 signed transfer on-chain.
// Testnet only. Throwaway keys are created in ./.testnet (git-ignored); no wallet of yours is used.
//
//   npm run deploy:testnet      first run prints an address to fund with tBNB, run again afterwards
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import solc from 'solc';
import { ethers } from 'ethers';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { signAction, toHex } from '../../artifacts/post-quantum-agents/src/lib/pqa/index.ts';

const RPC = process.env.BSC_TESTNET_RPC ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const FUND = ethers.parseEther('0.001'); // moved into the agent account
const SEND = ethers.parseEther('0.0005'); // what the agent then transfers
const LIMIT = ethers.parseEther('0.001');
const MIN_BALANCE = ethers.parseEther('0.002');

const provider = new ethers.JsonRpcProvider(RPC, 97, { staticNetwork: true });
if (BigInt(await provider.send('eth_chainId', [])) !== 97n) throw new Error('Not BSC testnet');

const dir = new URL('./.testnet/', import.meta.url);
const stateFile = new URL('state.json', dir);
mkdirSync(dir, { recursive: true, mode: 0o700 });
let state;
if (existsSync(stateFile)) state = JSON.parse(readFileSync(stateFile, 'utf8'));
const save = () => { writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 }); chmodSync(stateFile, 0o600); };
if (!state) {
  const keys = ml_dsa65.keygen();
  state = {
    deployerKey: ethers.Wallet.createRandom().privateKey,
    agentPublicKey: toHex(keys.publicKey),
    agentSecretKey: toHex(keys.secretKey),
    recipient: ethers.Wallet.createRandom().address,
  };
  save();
}

const wallet = new ethers.Wallet(state.deployerKey, provider);
const balance = await provider.getBalance(wallet.address);
console.log('Deployer (testnet only):', wallet.address);
console.log('Balance:', ethers.formatEther(balance), 'tBNB');

const out = JSON.parse(solc.compile(JSON.stringify({
  language: 'Solidity',
  sources: { 'PQAgentAccount.sol': { content: readFileSync(new URL('./PQAgentAccount.sol', import.meta.url), 'utf8') } },
  settings: { optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
})));
const { abi, evm } = out.contracts['PQAgentAccount.sol'].PQAgentAccount;
const publicKey = ethers.getBytes('0x' + state.agentPublicKey);
const factory = new ethers.ContractFactory(abi, evm.bytecode.object, wallet);
// No period cap and no guardian for the sample agent.
const args = [ethers.hexlify(keccak_256(publicKey)), LIMIT, state.recipient, 0, 0, ethers.ZeroHash, 0];

if (!state.address && !state.deployTx) {
  if (balance < MIN_BALANCE) {
    const { data } = await factory.getDeployTransaction(...args);
    const gas = await provider.send('eth_estimateGas', [{ from: wallet.address, data }]);
    console.log('Estimated deployment gas:', Number(gas));
    console.log(`\nSend at least ${ethers.formatEther(MIN_BALANCE)} tBNB to the deployer address, then run this again.`);
    process.exit(0);
  }
  const contract = await factory.deploy(...args, { value: FUND });
  state.deployTx = contract.deploymentTransaction().hash;
  save();
}
if (!state.address) {
  const receipt = await provider.waitForTransaction(state.deployTx, 1, 120000);
  if (receipt.status !== 1) throw new Error('Deployment failed: ' + state.deployTx);
  state.address = receipt.contractAddress;
  save();
}
console.log('Agent account:', `https://testnet.bscscan.com/address/${state.address}`);
console.log('Deploy tx:    ', `https://testnet.bscscan.com/tx/${state.deployTx}`);

if (!state.executeTx) {
  const account = new ethers.Contract(state.address, abi, wallet);
  const agent = {
    chain: 'bnb', account: state.address, publicKey, secretKey: ethers.getBytes('0x' + state.agentSecretKey),
    limit: LIMIT, allowedRecipient: state.recipient, nonce: Number(await account.nonce()),
  };
  const { action, signature } = signAction(agent, { recipient: state.recipient, amount: SEND, ttlSeconds: 900 });
  const tx = await account.execute(publicKey, signature, action.recipient, action.amount, '0x', action.deadline);
  state.executeTx = tx.hash;
  save();
}
const receipt = await provider.waitForTransaction(state.executeTx, 1, 120000);
if (receipt.status !== 1) throw new Error('Execute failed: ' + state.executeTx);
console.log('Signed action:', `https://testnet.bscscan.com/tx/${state.executeTx}`);
console.log('Gas used:', Number(receipt.gasUsed));
