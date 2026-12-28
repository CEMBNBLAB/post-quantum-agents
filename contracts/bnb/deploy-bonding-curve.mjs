// Deploys PQTaxTokenFactory and PQBondingCurve to BSC testnet (chain 97 only) with one demo tax token whose
// creator attestation is a real ML-DSA-65 signature checked at 0x71, and writes the addresses for the web app.
//   npm run deploy:curve
//   npm run deploy:curve -- --smoke   a small throwaway curve: graduate a tax token, migrate to PancakeSwap
//                                     testnet, then trade there and claim creator fees and dividends
// FEE_RECIPIENT sets the platform treasury (for example a Mua vault); it defaults to the deployer and cannot
// be changed after deployment.
import { writeFileSync, readFileSync } from 'node:fs';
import { ethers } from 'ethers';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { compile } from './compile.mjs';

const ROUTER = '0xD99D1c33F9fC3444f8101754aBC46c52416550D1'; // PancakeSwap V2, BSC testnet
const smoke = process.argv.includes('--smoke');
const [virtualBnb, target] = (smoke ? ['0.005', '0.01'] : ['1.5', '3']).map(ethers.parseEther);

const provider = new ethers.JsonRpcProvider(process.env.BSC_TESTNET_RPC ?? 'https://data-seed-prebsc-1-s1.bnbchain.org:8545');
if ((await provider.getNetwork()).chainId !== 97n) throw new Error('BSC testnet (97) only.');
const state = JSON.parse(readFileSync(new URL('./.testnet/state.json', import.meta.url)));
const wallet = new ethers.NonceManager(new ethers.Wallet(state.deployerKey, provider));
const balance = await provider.getBalance(await wallet.getAddress());
if (balance < ethers.parseEther('0.04')) throw new Error(`Deployer has only ${ethers.formatEther(balance)} tBNB.`);

const creator = await wallet.getAddress();
const treasury = process.env.FEE_RECIPIENT ? ethers.getAddress(process.env.FEE_RECIPIENT) : creator;
const deploy = async (name, ...args) => {
  const { abi, bytecode } = compile(name);
  const contract = await new ethers.ContractFactory(abi, bytecode, wallet).deploy(...args);
  await contract.waitForDeployment();
  return contract;
};
const factory = await deploy('PQTaxTokenFactory');
const curve = await deploy('PQBondingCurve', virtualBnb, target, 100, treasury, ROUTER, await factory.getAddress());
const address = await curve.getAddress();

// A throwaway attestation key: only its hash and signature go on chain.
const keys = ml_dsa65.keygen();
const meta = (description, color) => `data:application/json,${encodeURIComponent(JSON.stringify({ description, color }))}`;
const args = smoke
  ? ['Smoke Test', 'SMOKE', meta('Throwaway migration check.', 'teal')]
  : ['Quantum Selvedge', 'QSLV', meta('Demo tax and rewards token on BSC Testnet. It has no value and is not an offer.', 'madder')];
const config = {
  buyTaxBps: 300, sellTaxBps: 300, creatorFeeRecipient: creator, creatorBps: 4000, dividendBps: 4000, burnBps: 1000, lpBps: 1000,
  minimumShareBalance: ethers.parseEther('10000'), antiFarmerDuration: 0,
};
const signature = ml_dsa65.sign(ethers.getBytes(await curve.taxCreationDigest(creator, ...args, config)), keys.secretKey);
const created = await curve.createTaxToken(...args, config, ethers.keccak256(keys.publicKey), keys.publicKey, signature, { value: ethers.parseEther(smoke ? '0.002' : '0.02') });
const receipt = await created.wait();
const token = (await curve.getTokens(0, 1))[0].token;
const erc20 = new ethers.Contract(token, [...compile('PQTaxDividendToken').abi], wallet);
const tracker = new ethers.Contract(await erc20.dividendTracker(), compile('PQDividendTracker').abi, wallet);
const send = async (tx) => (await tx).wait();
const assert = (ok, what) => { if (!ok) throw new Error(`Failed: ${what}`); console.log('ok -', what); };

if (smoke) {
  await send(curve.buy(token, 0, { value: ethers.parseEther('0.02') }));
  const other = ethers.Wallet.createRandom().address;
  assert(await erc20.transfer.staticCall(other, 1n).then(() => false, () => true), 'wallet transfers are locked before migration');
  await send(curve.migrateLiquidity(token));
  assert((await curve.getTokenInfo(token)).migrated && await erc20.unlocked(), 'migrated to PancakeSwap and unlocked');
  const pair = await erc20.dexPair();
  assert(await tracker.isExcluded(pair), 'the pair is excluded from dividends');

  const router = new ethers.Contract(ROUTER, [
    'function WETH() view returns (address)',
    'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint256,uint256,address[],address,uint256)',
    'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint256,address[],address,uint256) payable',
  ], wallet);
  const wbnb = await router.WETH();
  const deadline = () => Math.floor(Date.now() / 1000) + 600;
  await send(erc20.approve(ROUTER, ethers.MaxUint256));
  await send(router.swapExactETHForTokensSupportingFeeOnTransferTokens(0, [wbnb, token], creator, deadline(), { value: ethers.parseEther('0.001') }));
  assert((await erc20.pendingProtocolTokens()) > 0n, 'a PancakeSwap buy is taxed');
  const accrued = await curve.accruedFees();
  const lp = new ethers.Contract(pair, ['function totalSupply() view returns (uint256)'], provider);
  const supply = await lp.totalSupply();
  const sellIt = (amount) => router.swapExactTokensForETHSupportingFeeOnTransferTokens(amount, 0, [token, wbnb], creator, deadline());
  await send(sellIt(ethers.parseEther('30000000')));
  const swapped = await send(sellIt(ethers.parseEther('1000000'))); // the collected tax is swapped inside this sell
  assert((await curve.accruedFees()) > accrued, 'the protocol cut reached the curve');
  assert((await erc20.claimableCreatorFees(creator)) > 0n, 'creator fees are claimable on the token');
  assert((await lp.totalSupply()) > supply, 'auto-LP added liquidity');
  assert((await tracker.claimableDividendOf(creator)) > 0n, 'BNB dividends are claimable');
  await send(tracker.claimDividend());
  await send(erc20.claimCreatorFees());
  await send(curve.claimCreatorFees());
  await send(curve.claimFees());
  console.log({ curve: address, factory: await factory.getAddress(), token, pair, sellWithSwapGas: swapped.gasUsed.toString() });
} else {
  const part = (await erc20.balanceOf(creator)) / 4n;
  await send(erc20.approve(address, part));
  await send(curve.sell(token, part, 0));
  const out = { address, factory: await factory.getAddress(), demoToken: token, deployBlock: receipt.blockNumber };
  writeFileSync(new URL('../../artifacts/post-quantum-agents/src/lib/onchain/bonding-curve-deployment.ts', import.meta.url),
    `// Generated by contracts/bnb/deploy-bonding-curve.mjs. BSC testnet.\nexport const BONDING_CURVE = ${JSON.stringify(out, null, 2)} as const;\n`);
  console.log(out, 'feeRecipient', treasury, 'pqVerified', (await curve.getTokenInfo(token)).pqVerified);
}
