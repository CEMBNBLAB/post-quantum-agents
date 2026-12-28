// Source verification of the deployed PQLaunchpad on BscScan testnet. Sends nothing unless asked.
//   npm run verify:launchpad                 compare the chain's code with this source, write the upload file
//   BSCSCAN_API_KEY=... npm run verify:launchpad -- --submit
// Submitting publishes the source on the explorer. The key is read from the environment only. BscScan's API is
// now Etherscan API V2, where chain 97 needs a paid plan; without one, upload the written file by hand at
// https://testnet.bscscan.com/verifyContract (Solidity Standard-Json-Input).
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ethers } from 'ethers';
import solc from 'solc';
import { compile } from './compile.mjs';
import { LAUNCHPAD } from '../../artifacts/post-quantum-agents/src/lib/onchain/launchpad-deployment.ts';

const ADDRESS = LAUNCHPAD.address;
const API = 'https://api.etherscan.io/v2/api?chainid=97';

const provider = new ethers.JsonRpcProvider(process.env.BSC_TESTNET_RPC ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545', 97, { staticNetwork: true });
if ((await provider.getCode(ADDRESS)) !== compile('PQLaunchpad').runtime) {
  console.error(`The code at ${ADDRESS} does not match PQLaunchpad.sol. Nothing to verify.`);
  process.exit(1);
}
console.log('ok - deployed bytecode matches this source (solc 0.8.28, optimizer 200, cancun)');

// The same settings as compile.mjs.
const input = JSON.stringify({
  language: 'Solidity',
  sources: { 'PQLaunchpad.sol': { content: readFileSync(new URL('PQLaunchpad.sol', import.meta.url), 'utf8') } },
  settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'cancun', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object'] } } },
});
const compiler = `v${solc.version().replace('.Emscripten.clang', '')}`;
const file = join(tmpdir(), 'PQLaunchpad.standard-input.json');
writeFileSync(file, input);
console.log(`upload file: ${file}\ncompiler: ${compiler}\ncontract: PQLaunchpad.sol:PQLaunchpad (no constructor arguments, MIT)`);

if (!process.argv.includes('--submit')) process.exit(0);
const key = process.env.BSCSCAN_API_KEY ?? process.env.ETHERSCAN_API_KEY;
if (!key) {
  console.error('Set BSCSCAN_API_KEY (or ETHERSCAN_API_KEY) to submit.');
  process.exit(1);
}
const api = async (params) => (await fetch(API, { method: 'POST', body: new URLSearchParams({ apikey: key, module: 'contract', ...params }) })).json();

const sent = await api({
  action: 'verifysourcecode', contractaddress: ADDRESS, codeformat: 'solidity-standard-json-input', sourceCode: input,
  contractname: 'PQLaunchpad.sol:PQLaunchpad', compilerversion: compiler, licenseType: '3',
});
if (sent.status !== '1') {
  if (/already verified/i.test(sent.result)) process.exit(0);
  console.error(`Not accepted: ${sent.result}`);
  process.exit(1);
}
for (let i = 0; i < 20; i++) {
  await new Promise((resolve) => setTimeout(resolve, 5000));
  const state = await api({ action: 'checkverifystatus', guid: sent.result });
  if (/pending/i.test(state.result)) continue;
  console.log(state.result);
  process.exit(state.status === '1' || /already verified/i.test(state.result) ? 0 : 1);
}
console.error('Still pending. Check the explorer later.');
process.exit(1);
