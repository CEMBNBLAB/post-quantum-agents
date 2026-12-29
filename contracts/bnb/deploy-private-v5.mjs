// Deploys a 2-of-3 PQAgentPrivateCircle v5 vault on BSC testnet (chain 97) and runs the full real Zama FHE E2E test:
//   1. Fund with 300 test cUSDC
//   2. Set encrypted spending limit = 50 cUSDC (3-of-3 PQ approvals)
//   3. Normal under-limit payment (30 cUSDC <= 50) with 2 approvals -> moves 30, needsMore = false
//   4. Over-limit payment (80 cUSDC > 50) with 2 approvals -> moves 0, needsMore = true
//   5. Retry over-limit payment with 3 approvals -> moves 80, needsMore = false
//   6. 3-member sealed counter-offers (req 100; ceilings [90, 40, 30]):
//      - Confirm member 0 decrypts own ceiling (90), and member 1 CANNOT decrypt member 0's ceiling
//      - Settle in 1 round -> decrypted payout = 40 cUSDC (2nd highest ceiling)
//   7. Confirm final decrypted vault balance = 150 cUSDC
// Saves public results (never any private keys) to contracts/bnb/.testnet/v5-e2e-result.json.
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { ethers } from 'ethers';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { MemoryStorage, ZamaSDK } from '@zama-fhe/sdk';
import { bscTestnet } from '@zama-fhe/sdk/chains';
import { createConfig } from '@zama-fhe/sdk/ethers';
import { node } from '@zama-fhe/sdk/node';
import { compile } from './compile.mjs';

const RPC = process.env.BSC_TESTNET_RPC || 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const USDC = '0xF468c93b4F9c5Fc72698d0674B7C5c61ceD124DC';
const CUSDC = '0xbD875FBC6048461f703691793049Da082CeF9e78';

function loadKey() {
  if (process.env.DEPLOYER_KEY) return process.env.DEPLOYER_KEY;
  const state = JSON.parse(readFileSync(new URL('./.testnet/state.json', import.meta.url), 'utf8'));
  const key = state.deployerKey || state.privateKey || state.key;
  if (!key) throw new Error('No deployer key found in .testnet/state.json or DEPLOYER_KEY');
  return key;
}

const provider = new ethers.JsonRpcProvider(RPC, 97, { staticNetwork: true });
const wallet = new ethers.Wallet(loadKey(), provider);
const compiled = compile('PQAgentPrivateCircle');

const sdkFor = (signer) => new ZamaSDK(createConfig({
  chains: [{ ...bscTestnet, network: RPC }],
  signer,
  storage: new MemoryStorage(),
  permitStorage: new MemoryStorage(),
  relayers: { 97: node() },
}));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const asBool = (v) => (typeof v === 'boolean' ? v : BigInt(v) !== 0n);

async function decryptRetry(sdkInst, handle, contractAddress, retries = 10) {
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await sdkInst.decryption.decryptValues([{ encryptedValue: handle, contractAddress }]);
      if (res && res[handle] !== undefined) return res[handle];
    } catch (e) {
      lastErr = e;
    }
    await sleep(3000);
  }
  throw lastErr || new Error('Decryption failed for ' + handle);
}

async function main() {
  const net = await provider.getNetwork();
  assert.equal(net.chainId, 97n, 'Refusing to run outside BSC testnet (chain 97)');

  const startBalance = await provider.getBalance(wallet.address);
  const feeData = await provider.getFeeData();
  console.log('Deployer:', wallet.address);
  console.log('Starting tBNB:', ethers.formatEther(startBalance), 'gasPrice (gwei):', feeData.gasPrice ? ethers.formatUnits(feeData.gasPrice, 'gwei') : 'n/a');
  if (startBalance < ethers.parseEther('0.005')) {
    throw new Error('Insufficient tBNB balance: ' + ethers.formatEther(startBalance));
  }

  const txs = {};
  const step = async (key, label, txPromise) => {
    const tx = await txPromise;
    const receipt = await tx.wait();
    txs[key] = { hash: receipt.hash, gasUsed: receipt.gasUsed.toString(), blockNumber: receipt.blockNumber };
    console.log(`ok - ${label} (gas ${receipt.gasUsed}): ${receipt.hash}`);
    return receipt;
  };

  // Create a 2-of-3 circle (M = 2, highThreshold = 3)
  const members = [0, 1, 2].map(() => ({
    keys: ml_dsa65.keygen(),
    view: ethers.Wallet.createRandom().connect(provider),
  }));
  const keyHashes = members.map((m) => ethers.keccak256(m.keys.publicKey));
  const viewAddrs = members.map((m) => m.view.address);

  const factory = new ethers.ContractFactory(compiled.abi, compiled.bytecode, wallet);
  const deployTxReq = await factory.getDeployTransaction(keyHashes, viewAddrs, 2, CUSDC);
  const estGas = await provider.estimateGas({ ...deployTxReq, from: wallet.address });
  console.log('Estimated deploy gas:', estGas.toString());

  const vault = await factory.deploy(keyHashes, viewAddrs, 2, CUSDC);
  const deployReceipt = await vault.deploymentTransaction().wait();
  const address = await vault.getAddress();
  txs.deploy = { hash: deployReceipt.hash, gasUsed: deployReceipt.gasUsed.toString(), blockNumber: deployReceipt.blockNumber };
  console.log('Deployed PQAgentPrivateCircle v5:', address, 'tx:', deployReceipt.hash);
  assert.equal(await vault.highThreshold(), 3n);

  // 1. Fund vault with 300 test cUSDC
  const usdc = new ethers.Contract(USDC, ['function mint(address,uint256)', 'function approve(address,uint256)'], wallet);
  const cusdc = new ethers.Contract(CUSDC, ['function wrap(address,uint256)', 'function confidentialBalanceOf(address) view returns (bytes32)'], wallet);
  await step('mintUsdc', 'mint 300 test USDC', usdc.mint(wallet.address, 300_000_000n));
  await step('approveUsdc', 'approve cUSDC wrapper', usdc.approve(CUSDC, 300_000_000n));
  await step('wrapCusdc', 'wrap 300 cUSDC into vault', cusdc.wrap(address, 300_000_000n));
  await step('shareInitialBalance', 'share initial balance', vault.shareBalance());

  const sdk = sdkFor(wallet);
  const reader0 = sdkFor(members[0].view);
  const reader1 = sdkFor(members[1].view);
  await reader0.permits.grantPermit([address, CUSDC]);
  await reader1.permits.grantPermit([address, CUSDC]);
  const signApprovals = (digest, indices) => indices.map((i) => [i, members[i].keys.publicKey, ml_dsa65.sign(ethers.getBytes(digest), members[i].keys.secretKey)]);

  // 2. Set encrypted spending limit = 50 cUSDC (3-of-3 PQ approvals)
  const encLim = await sdk.encrypt({ values: [{ value: 50_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const limHex = ethers.hexlify(encLim.encryptedValues[0]);
  const limPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareLimitDigest(limHex)), members[0].keys.secretKey);
  await step('prepareLimit', 'prepareLimit(50 cUSDC)', vault.prepareLimit(limHex, encLim.inputProof, 0, members[0].keys.publicKey, limPrepSig));
  const dlLim = Math.floor(Date.now() / 1000) + 3600;
  await step('activateLimit', 'activateLimit(0, 3-of-3)', vault.activateLimit(0, signApprovals(await vault.activateLimitDigest(0, dlLim), [0, 1, 2]), dlLim));
  const [limitActive, limitHandle] = await vault.limitInfo();
  assert.equal(limitActive, true);
  const decryptedLimit = BigInt(await decryptRetry(reader1, limitHandle, address));
  assert.equal(decryptedLimit, 50_000_000n);
  console.log('ok - member decrypted active spending limit:', decryptedLimit.toString());

  // 3. Normal under-limit payment (30 cUSDC <= 50) with 2 approvals
  const recipientUnder = ethers.Wallet.createRandom().address;
  const encUnder = await sdk.encrypt({ values: [{ value: 30_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const underHex = ethers.hexlify(encUnder.encryptedValues[0]);
  const underPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(recipientUnder, underHex)), members[0].keys.secretKey);
  await step('prepareUnderLimit', 'prepare payment #0 (30 cUSDC)', vault.prepare(recipientUnder, underHex, encUnder.inputProof, 0, members[0].keys.publicKey, underPrepSig));
  const dlUnder = Math.floor(Date.now() / 1000) + 3600;
  await step('executeUnderLimit', 'execute payment #0 with 2-of-3 (under limit)', vault.execute(0, signApprovals(await vault.paymentDigest(0, dlUnder), [0, 1]), dlUnder));
  const [, , underMovedH] = await vault.payment(0);
  const [underNeedsMoreH] = await vault.paymentMeta(0);
  const underMoved = BigInt(await decryptRetry(reader1, underMovedH, address));
  const underNeedsMore = asBool(await decryptRetry(reader1, underNeedsMoreH, address));
  assert.equal(underMoved, 30_000_000n);
  assert.equal(underNeedsMore, false);
  console.log('ok - under-limit payment moved 30 cUSDC, needsMore=false');

  // 4. Over-limit payment (80 cUSDC > 50) with 2 approvals -> moves 0 & sets needsMore=true; retry with 3 approvals -> moves 80
  const recipientOver = ethers.Wallet.createRandom().address;
  const encOver = await sdk.encrypt({ values: [{ value: 80_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const overHex = ethers.hexlify(encOver.encryptedValues[0]);
  const overPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(recipientOver, overHex)), members[0].keys.secretKey);
  await step('prepareOverLimit', 'prepare payment #1 (80 cUSDC)', vault.prepare(recipientOver, overHex, encOver.inputProof, 0, members[0].keys.publicKey, overPrepSig));

  const dlOver1 = Math.floor(Date.now() / 1000) + 3600;
  await step('executeOverLimitAttempt1', 'execute payment #1 with 2-of-3 (over limit -> 0 moved)', vault.execute(1, signApprovals(await vault.paymentDigest(1, dlOver1), [0, 1]), dlOver1));
  const [, , overMoved1H] = await vault.payment(1);
  const [overNeedsMore1H, overStage1] = await vault.paymentMeta(1);
  const overMoved1 = BigInt(await decryptRetry(reader1, overMoved1H, address));
  const overNeedsMore1 = asBool(await decryptRetry(reader1, overNeedsMore1H, address));
  assert.equal(overMoved1, 0n);
  assert.equal(overNeedsMore1, true);
  assert.equal(overStage1, 1n);
  console.log('ok - over-limit attempt 1 moved 0, needsMore=true, stage=1');

  const dlOver2 = Math.floor(Date.now() / 1000) + 3600;
  await step('executeOverLimitRetry', 'retry payment #1 with 3-of-3 (moves 80 cUSDC)', vault.execute(1, signApprovals(await vault.paymentDigest(1, dlOver2), [0, 1, 2]), dlOver2));
  const [, , overMoved2H] = await vault.payment(1);
  const [overNeedsMore2H, overStage2] = await vault.paymentMeta(1);
  const overMoved2 = BigInt(await decryptRetry(reader1, overMoved2H, address));
  const overNeedsMore2 = asBool(await decryptRetry(reader1, overNeedsMore2H, address));
  assert.equal(overMoved2, 80_000_000n);
  assert.equal(overNeedsMore2, false);
  assert.equal(overStage2, 2n);
  console.log('ok - over-limit retry moved 80 cUSDC, needsMore=false, stage=2');

  // 5. 3-member sealed counter-offers (req 100; ceilings [90, 40, 30] -> 2nd highest = 40 <= 50 -> pays 40)
  const recipientOffer = ethers.Wallet.createRandom().address;
  const encOfferPay = await sdk.encrypt({ values: [{ value: 100_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const offerPayHex = ethers.hexlify(encOfferPay.encryptedValues[0]);
  const offerPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(recipientOffer, offerPayHex)), members[0].keys.secretKey);
  await step('prepareCounterOfferPayment', 'prepare payment #2 (100 cUSDC)', vault.prepare(recipientOffer, offerPayHex, encOfferPay.inputProof, 0, members[0].keys.publicKey, offerPrepSig));

  for (const [idx, val] of [[0, 90_000_000n], [1, 40_000_000n], [2, 30_000_000n]]) {
    const encO = await sdk.encrypt({ values: [{ value: val, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
    const oHex = ethers.hexlify(encO.encryptedValues[0]);
    const oSig = ml_dsa65.sign(ethers.getBytes(await vault.offerDigest(2, idx, oHex)), members[idx].keys.secretKey);
    await step(`submitOffer${idx}`, `submitOffer member ${idx}`, vault.submitOffer(2, oHex, encO.inputProof, idx, members[idx].keys.publicKey, oSig));
  }

  // Privacy check: member 0 decrypts own ceiling (90); member 1 MUST fail to decrypt member 0's ceiling
  const offer0Handle = await vault.memberOffer(2, 0);
  const member0OwnCeiling = BigInt(await decryptRetry(reader0, offer0Handle, address));
  assert.equal(member0OwnCeiling, 90_000_000n);
  let otherMemberRejected = false;
  let otherMemberError = '';
  try {
    await reader1.decryption.decryptValues([{ encryptedValue: offer0Handle, contractAddress: address }]);
  } catch (e) {
    otherMemberRejected = true;
    otherMemberError = String(e?.message || e).slice(0, 200);
  }
  assert.equal(otherMemberRejected, true, 'Member 1 should NOT be able to decrypt Member 0 ceiling');
  console.log('ok - privacy verified: member 0 read 90, member 1 rejected:', otherMemberError);

  const dlSettle = Math.floor(Date.now() / 1000) + 3600;
  await step('settleOffers', 'settleOffers payment #2 (1 round)', vault.settleOffers(2, signApprovals(await vault.settleOffersDigest(2, dlSettle), [0, 1]), dlSettle));
  const [, , offerMovedH] = await vault.payment(2);
  const [, offerStage, offeredMask, offerCount] = await vault.paymentMeta(2);
  const offerMoved = BigInt(await decryptRetry(reader1, offerMovedH, address));
  assert.equal(offerMoved, 40_000_000n);
  assert.equal(offerStage, 2n);
  assert.equal(offeredMask, 7n);
  assert.equal(offerCount, 3n);
  console.log('ok - sealed counter-offers settled at 40 cUSDC');

  // 6. Final balance check: 300 - 30 - 80 - 40 = 150 cUSDC
  const balHandle = await cusdc.confidentialBalanceOf(address);
  const finalVaultCusdc = BigInt(await decryptRetry(reader1, balHandle, CUSDC));
  assert.equal(finalVaultCusdc, 150_000_000n);
  const endBalance = await provider.getBalance(wallet.address);

  const result = {
    chainId: 97,
    timestamp: new Date().toISOString(),
    deployer: wallet.address,
    vaultAddress: address,
    token: CUSDC,
    threshold: 2,
    highThreshold: 3,
    memberKeyHashes: keyHashes,
    memberViewAddresses: viewAddrs,
    startTbnb: ethers.formatEther(startBalance),
    endTbnb: ethers.formatEther(endBalance),
    spentTbnb: ethers.formatEther(startBalance - endBalance),
    outcomes: {
      spendingLimitActive: limitActive,
      decryptedLimitCusdc: ethers.formatUnits(decryptedLimit, 6),
      underLimitPayment: { requested: '30', approvals: 2, movedCusdc: ethers.formatUnits(underMoved, 6), needsMore: underNeedsMore },
      overLimitAttempt1: { requested: '80', approvals: 2, movedCusdc: ethers.formatUnits(overMoved1, 6), needsMore: overNeedsMore1, stage: Number(overStage1) },
      overLimitRetry: { requested: '80', approvals: 3, movedCusdc: ethers.formatUnits(overMoved2, 6), needsMore: overNeedsMore2, stage: Number(overStage2) },
      sealedCounterOffers: {
        requested: '100',
        ceilingsSubmitted: ['90', '40', '30'],
        member0OwnDecrypted: ethers.formatUnits(member0OwnCeiling, 6),
        otherMemberCannotDecryptCeiling: otherMemberRejected,
        otherMemberRejectionReason: otherMemberError,
        settledPayoutCusdc: ethers.formatUnits(offerMoved, 6),
        stage: Number(offerStage),
        offeredMask: Number(offeredMask),
      },
      finalVaultBalanceCusdc: ethers.formatUnits(finalVaultCusdc, 6),
    },
    txs,
  };

  writeFileSync(new URL('./.testnet/v5-e2e-result.json', import.meta.url), JSON.stringify(result, null, 2) + '\n');
  console.log('ALL E2E CHECKS PASSED! Remaining tBNB:', result.endTbnb);
  process.exit(0);
}

main().catch((err) => { console.error(err); process.exit(1); });
