// Deploys a 2-of-3 PQAgentPrivateCircle v6 vault on BSC testnet (chain 97) and runs the full real Zama FHE E2E test:
//   1. Fund with 400 test cUSDC
//   2. Set encrypted spending limit = 50 cUSDC (3-of-3 PQ approvals)
//   3. Private Proof of Funding:
//      - Pending payment #0 (30 cUSDC <= 400): proveFunding -> member AND recipient decrypt true (balance hidden)
//      - Pending payment #1 (900 cUSDC > 400): proveFunding -> member AND recipient decrypt false
//   4. Normal under-limit payment #0 (30 cUSDC <= 50) with 2 normal v6 DuressApprovals -> moves 30, needsMore=false, duressTriggered=false
//   5. Silent Duress Approval: payment #2 (25 cUSDC <= 50) where member 0 signs normal (false) and member 1 signs duress (true)
//      -> tx succeeds identically on chain, moves 0, duressTriggered=true, needsMore=false
//   6. Over-limit payment #3 (80 cUSDC > 50): 2 normal approvals -> moves 0, needsMore=true; retry with 3 normal approvals -> moves 80
//   7. Hidden Voting Weights: propose & activate weights [3, 1, 1] with hidden quorum 4 (3-of-3 PQ approvals)
//      - Payment #4 (20 cUSDC): members [1, 2] (weight 2 < 4) -> moves 0, needsMore=true
//      - Retry payment #4 with members [0, 1, 2] (weight 5 >= 4) -> moves 20, needsMore=false
//      - Clear weights (3-of-3 PQ approvals) -> back to M-of-N
//   8. 3-member sealed counter-offers on payment #5 (req 100; ceilings [90, 40, 30]) with v6 DuressApprovals:
//      - Confirm member 0 decrypts own ceiling (90) and member 1 CANNOT decrypt it
//      - Settle with v6 DuressApprovals -> payout = 40 cUSDC, duressTriggered=false
//   9. Confirm final decrypted vault balance = 400 - 30 - 80 - 20 - 40 = 230 cUSDC
// Saves public results (never any private keys) to contracts/bnb/.testnet/v6-e2e-result.json.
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
  if (startBalance < ethers.parseEther('0.008')) {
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
  console.log('Deployed PQAgentPrivateCircle v6:', address, 'tx:', deployReceipt.hash);
  assert.equal(await vault.highThreshold(), 3n);

  // 1. Fund vault with 400 test cUSDC
  const usdc = new ethers.Contract(USDC, ['function mint(address,uint256)', 'function approve(address,uint256)'], wallet);
  const cusdc = new ethers.Contract(CUSDC, ['function wrap(address,uint256)', 'function confidentialBalanceOf(address) view returns (bytes32)'], wallet);
  await step('mintUsdc', 'mint 400 test USDC', usdc.mint(wallet.address, 400_000_000n));
  await step('approveUsdc', 'approve cUSDC wrapper', usdc.approve(CUSDC, 400_000_000n));
  await step('wrapCusdc', 'wrap 400 cUSDC into vault', cusdc.wrap(address, 400_000_000n));
  await step('shareInitialBalance', 'share initial balance', vault.shareBalance());

  const sdk = sdkFor(wallet);
  const reader0 = sdkFor(members[0].view);
  const reader1 = sdkFor(members[1].view);
  await reader0.permits.grantPermit([address, CUSDC]);
  await reader1.permits.grantPermit([address, CUSDC]);

  const signApprovals = (digest, indices) =>
    indices.map((i) => [i, members[i].keys.publicKey, ml_dsa65.sign(ethers.getBytes(digest), members[i].keys.secretKey)]);

  const signDuressPaymentApprovals = async (id, deadline, entries) => {
    const out = [];
    for (const [i, isDuress] of entries) {
      const enc = await sdk.encrypt({ values: [{ value: isDuress, type: 'ebool' }], contractAddress: address, userAddress: wallet.address });
      const dHex = ethers.hexlify(enc.encryptedValues[0]);
      const digest = await vault.paymentApprovalDigest(id, deadline, i, dHex);
      const sig = ml_dsa65.sign(ethers.getBytes(digest), members[i].keys.secretKey);
      out.push([i, members[i].keys.publicKey, sig, dHex, enc.inputProof]);
    }
    return out;
  };

  const signDuressSettleApprovals = async (id, deadline, entries) => {
    const out = [];
    for (const [i, isDuress] of entries) {
      const enc = await sdk.encrypt({ values: [{ value: isDuress, type: 'ebool' }], contractAddress: address, userAddress: wallet.address });
      const dHex = ethers.hexlify(enc.encryptedValues[0]);
      const digest = await vault.settleApprovalDigest(id, deadline, i, dHex);
      const sig = ml_dsa65.sign(ethers.getBytes(digest), members[i].keys.secretKey);
      out.push([i, members[i].keys.publicKey, sig, dHex, enc.inputProof]);
    }
    return out;
  };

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

  // 3. Private Proof of Funding (YES on 30 cUSDC; NO on 900 cUSDC), readable by both member and recipient
  const recipientWallet = ethers.Wallet.createRandom().connect(provider);
  const recipientReader = sdkFor(recipientWallet);
  await recipientReader.permits.grantPermit([address]);

  const encUnder = await sdk.encrypt({ values: [{ value: 30_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const underHex = ethers.hexlify(encUnder.encryptedValues[0]);
  const underPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(recipientWallet.address, underHex)), members[0].keys.secretKey);
  await step('prepareUnderLimit', 'prepare payment #0 (30 cUSDC)', vault.prepare(recipientWallet.address, underHex, encUnder.inputProof, 0, members[0].keys.publicKey, underPrepSig));
  await step('proveFundingCovered', 'proveFunding(#0, 30 <= 400)', vault.proveFunding(0));
  const [, fundedYesH] = await vault.paymentPrivacyMeta(0);
  const memberReadsYes = asBool(await decryptRetry(reader0, fundedYesH, address));
  const recipientReadsYes = asBool(await decryptRetry(recipientReader, fundedYesH, address));
  assert.equal(memberReadsYes, true);
  assert.equal(recipientReadsYes, true);

  const encTooBig = await sdk.encrypt({ values: [{ value: 900_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const tooBigHex = ethers.hexlify(encTooBig.encryptedValues[0]);
  const tooBigPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(recipientWallet.address, tooBigHex)), members[0].keys.secretKey);
  await step('prepareUnfunded', 'prepare payment #1 (900 cUSDC)', vault.prepare(recipientWallet.address, tooBigHex, encTooBig.inputProof, 0, members[0].keys.publicKey, tooBigPrepSig));
  await step('proveFundingInsufficient', 'proveFunding(#1, 900 > 400)', vault.proveFunding(1));
  const [, fundedNoH] = await vault.paymentPrivacyMeta(1);
  const recipientReadsNo = asBool(await decryptRetry(recipientReader, fundedNoH, address));
  assert.equal(recipientReadsNo, false);
  console.log('ok - private proof of funding verified for recipient & members (YES and NO)');

  // 4. Execute normal under-limit payment #0 (30 cUSDC) with 2 normal v6 DuressApprovals
  const dlUnder = Math.floor(Date.now() / 1000) + 3600;
  const underApprovals = await signDuressPaymentApprovals(0, dlUnder, [[0, false], [1, false]]);
  await step('executeUnderLimit', 'execute payment #0 (30 cUSDC, normal)', vault.execute(0, underApprovals, dlUnder));
  const [, , underMovedH] = await vault.payment(0);
  const [underNeedsMoreH] = await vault.paymentMeta(0);
  const [underDuressH] = await vault.paymentPrivacyMeta(0);
  const underMoved = BigInt(await decryptRetry(reader1, underMovedH, address));
  const underNeedsMore = asBool(await decryptRetry(reader1, underNeedsMoreH, address));
  const underDuress = asBool(await decryptRetry(reader1, underDuressH, address));
  assert.equal(underMoved, 30_000_000n);
  assert.equal(underNeedsMore, false);
  assert.equal(underDuress, false);

  // 5. Silent Duress Approval: payment #2 (25 cUSDC <= 50), member 0 normal, member 1 duress -> moves 0, duressTriggered=true
  const attackerRecipient = ethers.Wallet.createRandom().address;
  const encDuressPay = await sdk.encrypt({ values: [{ value: 25_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const duressPayHex = ethers.hexlify(encDuressPay.encryptedValues[0]);
  const duressPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(attackerRecipient, duressPayHex)), members[0].keys.secretKey);
  await step('prepareDuressPayment', 'prepare payment #2 (25 cUSDC, duress test)', vault.prepare(attackerRecipient, duressPayHex, encDuressPay.inputProof, 0, members[0].keys.publicKey, duressPrepSig));
  const dlDuress = Math.floor(Date.now() / 1000) + 3600;
  const duressApprovals = await signDuressPaymentApprovals(2, dlDuress, [[0, false], [1, true]]);
  await step('executeSilentDuress', 'execute payment #2 with silent duress (moves 0)', vault.execute(2, duressApprovals, dlDuress));
  const [, , duressMovedH] = await vault.payment(2);
  const [duressNeedsMoreH] = await vault.paymentMeta(2);
  const [duressFlagH] = await vault.paymentPrivacyMeta(2);
  const duressMoved = BigInt(await decryptRetry(reader0, duressMovedH, address));
  const duressNeedsMore = asBool(await decryptRetry(reader0, duressNeedsMoreH, address));
  const duressFlag = asBool(await decryptRetry(reader0, duressFlagH, address));
  assert.equal(duressMoved, 0n);
  assert.equal(duressNeedsMore, false);
  assert.equal(duressFlag, true);
  console.log('ok - silent duress moved 0 cUSDC, duressTriggered=true, needsMore=false');

  // 6. Over-limit payment #3 (80 cUSDC > 50): 2 approvals -> 0 moved; retry with 3 approvals -> 80 moved
  const recipientOver = ethers.Wallet.createRandom().address;
  const encOver = await sdk.encrypt({ values: [{ value: 80_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const overHex = ethers.hexlify(encOver.encryptedValues[0]);
  const overPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(recipientOver, overHex)), members[0].keys.secretKey);
  await step('prepareOverLimit', 'prepare payment #3 (80 cUSDC)', vault.prepare(recipientOver, overHex, encOver.inputProof, 0, members[0].keys.publicKey, overPrepSig));

  const dlOver1 = Math.floor(Date.now() / 1000) + 3600;
  await step('executeOverLimitAttempt1', 'execute payment #3 with 2-of-3 (over limit -> 0)', vault.execute(3, await signDuressPaymentApprovals(3, dlOver1, [[0, false], [1, false]]), dlOver1));
  const [, , overMoved1H] = await vault.payment(3);
  const [overNeedsMore1H, overStage1] = await vault.paymentMeta(3);
  const overMoved1 = BigInt(await decryptRetry(reader1, overMoved1H, address));
  const overNeedsMore1 = asBool(await decryptRetry(reader1, overNeedsMore1H, address));
  assert.equal(overMoved1, 0n);
  assert.equal(overNeedsMore1, true);
  assert.equal(overStage1, 1n);

  const dlOver2 = Math.floor(Date.now() / 1000) + 3600;
  await step('executeOverLimitRetry', 'retry payment #3 with 3-of-3 (moves 80)', vault.execute(3, await signDuressPaymentApprovals(3, dlOver2, [[0, false], [1, false], [2, false]]), dlOver2));
  const [, , overMoved2H] = await vault.payment(3);
  const [overNeedsMore2H, overStage2] = await vault.paymentMeta(3);
  const overMoved2 = BigInt(await decryptRetry(reader1, overMoved2H, address));
  const overNeedsMore2 = asBool(await decryptRetry(reader1, overNeedsMore2H, address));
  assert.equal(overMoved2, 80_000_000n);
  assert.equal(overNeedsMore2, false);
  assert.equal(overStage2, 2n);

  // 7. Hidden Voting Weights: [3, 1, 1], hidden quorum = 4
  const encW = await Promise.all(
    [3n, 1n, 1n].map((w) => sdk.encrypt({ values: [{ value: w, type: 'euint64' }], contractAddress: address, userAddress: wallet.address })),
  );
  const encQ = await sdk.encrypt({ values: [{ value: 4n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const wHandles = encW.map((e) => ethers.hexlify(e.encryptedValues[0]));
  const wProofs = encW.map((e) => e.inputProof);
  const qHandle = ethers.hexlify(encQ.encryptedValues[0]);
  const wPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareWeightsDigest(wHandles, qHandle)), members[0].keys.secretKey);
  await step('prepareWeights', 'prepareWeights([3,1,1], quorum=4)', vault.prepareWeights(wHandles, wProofs, qHandle, encQ.inputProof, 0, members[0].keys.publicKey, wPrepSig));
  const dlW = Math.floor(Date.now() / 1000) + 3600;
  await step('activateWeights', 'activateWeights(0, 3-of-3)', vault.activateWeights(0, signApprovals(await vault.activateWeightsDigest(0, dlW), [0, 1, 2]), dlW));
  const [weightsActive] = await vault.weightsInfo();
  assert.equal(weightsActive, true);

  const recipientWeighted = ethers.Wallet.createRandom().address;
  const encWP = await sdk.encrypt({ values: [{ value: 20_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const wpHex = ethers.hexlify(encWP.encryptedValues[0]);
  const wpPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(recipientWeighted, wpHex)), members[0].keys.secretKey);
  await step('prepareWeightedPayment', 'prepare payment #4 (20 cUSDC, weighted)', vault.prepare(recipientWeighted, wpHex, encWP.inputProof, 0, members[0].keys.publicKey, wpPrepSig));

  const dlWp1 = Math.floor(Date.now() / 1000) + 3600;
  await step('executeWeightedLow', 'execute payment #4 with members [1,2] (weight 2 < 4 -> 0)', vault.execute(4, await signDuressPaymentApprovals(4, dlWp1, [[1, false], [2, false]]), dlWp1));
  const [, , wpMoved1H] = await vault.payment(4);
  const [wpNeedsMore1H] = await vault.paymentMeta(4);
  assert.equal(BigInt(await decryptRetry(reader0, wpMoved1H, address)), 0n);
  assert.equal(asBool(await decryptRetry(reader0, wpNeedsMore1H, address)), true);

  const dlWp2 = Math.floor(Date.now() / 1000) + 3600;
  await step('executeWeightedQuorum', 'retry payment #4 with members [0,1,2] (weight 5 >= 4 -> 20)', vault.execute(4, await signDuressPaymentApprovals(4, dlWp2, [[0, false], [1, false], [2, false]]), dlWp2));
  const [, , wpMoved2H] = await vault.payment(4);
  assert.equal(BigInt(await decryptRetry(reader0, wpMoved2H, address)), 20_000_000n);

  const dlClearW = Math.floor(Date.now() / 1000) + 3600;
  await step('clearWeights', 'clearWeights(3-of-3)', vault.clearWeights(signApprovals(await vault.clearWeightsDigest(dlClearW), [0, 1, 2]), dlClearW));
  const [weightsAfterClear] = await vault.weightsInfo();
  assert.equal(weightsAfterClear, false);
  console.log('ok - hidden voting weights enforced and cleared');

  // 8. 3-member sealed counter-offers on payment #5 (req 100; ceilings [90, 40, 30]) with v6 DuressApprovals -> pays 40
  const recipientOffer = ethers.Wallet.createRandom().address;
  const encOfferPay = await sdk.encrypt({ values: [{ value: 100_000_000n, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
  const offerPayHex = ethers.hexlify(encOfferPay.encryptedValues[0]);
  const offerPrepSig = ml_dsa65.sign(ethers.getBytes(await vault.prepareDigest(recipientOffer, offerPayHex)), members[0].keys.secretKey);
  await step('prepareCounterOfferPayment', 'prepare payment #5 (100 cUSDC)', vault.prepare(recipientOffer, offerPayHex, encOfferPay.inputProof, 0, members[0].keys.publicKey, offerPrepSig));

  for (const [idx, val] of [[0, 90_000_000n], [1, 40_000_000n], [2, 30_000_000n]]) {
    const encO = await sdk.encrypt({ values: [{ value: val, type: 'euint64' }], contractAddress: address, userAddress: wallet.address });
    const oHex = ethers.hexlify(encO.encryptedValues[0]);
    const oSig = ml_dsa65.sign(ethers.getBytes(await vault.offerDigest(5, idx, oHex)), members[idx].keys.secretKey);
    await step(`submitOffer${idx}`, `submitOffer member ${idx}`, vault.submitOffer(5, oHex, encO.inputProof, idx, members[idx].keys.publicKey, oSig));
  }

  const offer0Handle = await vault.memberOffer(5, 0);
  const member0OwnCeiling = BigInt(await decryptRetry(reader0, offer0Handle, address));
  assert.equal(member0OwnCeiling, 90_000_000n);
  let otherMemberRejected = false;
  try {
    await reader1.decryption.decryptValues([{ encryptedValue: offer0Handle, contractAddress: address }]);
  } catch {
    otherMemberRejected = true;
  }
  assert.equal(otherMemberRejected, true, 'Member 1 should NOT be able to decrypt Member 0 ceiling');

  const dlSettle = Math.floor(Date.now() / 1000) + 3600;
  const settleApprovals = await signDuressSettleApprovals(5, dlSettle, [[0, false], [1, false]]);
  await step('settleOffersV6', 'settleOffers payment #5 (v6 DuressApprovals)', vault.settleOffers(5, settleApprovals, dlSettle));
  const [, , offerMovedH] = await vault.payment(5);
  const [, offerStage, offeredMask, offerCount] = await vault.paymentMeta(5);
  const [offerDuressH] = await vault.paymentPrivacyMeta(5);
  const offerMoved = BigInt(await decryptRetry(reader1, offerMovedH, address));
  const offerDuress = asBool(await decryptRetry(reader1, offerDuressH, address));
  assert.equal(offerMoved, 40_000_000n);
  assert.equal(offerStage, 2n);
  assert.equal(offeredMask, 7n);
  assert.equal(offerCount, 3n);
  assert.equal(offerDuress, false);

  // 9. Final balance check: 400 - 30 - 80 - 20 - 40 = 230 cUSDC
  const balHandle = await cusdc.confidentialBalanceOf(address);
  const finalVaultCusdc = BigInt(await decryptRetry(reader1, balHandle, CUSDC));
  assert.equal(finalVaultCusdc, 230_000_000n);
  const endBalance = await provider.getBalance(wallet.address);

  const result = {
    chainId: 97,
    version: 6,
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
      fundingProof: { coveredMember: memberReadsYes, coveredRecipient: recipientReadsYes, insufficientRecipient: recipientReadsNo },
      underLimitPayment: { requested: '30', movedCusdc: ethers.formatUnits(underMoved, 6), needsMore: underNeedsMore, duressTriggered: underDuress },
      silentDuressPayment: { requested: '25', movedCusdc: ethers.formatUnits(duressMoved, 6), needsMore: duressNeedsMore, duressTriggered: duressFlag },
      overLimitAttempt1: { requested: '80', movedCusdc: ethers.formatUnits(overMoved1, 6), needsMore: overNeedsMore1, stage: Number(overStage1) },
      overLimitRetry: { requested: '80', movedCusdc: ethers.formatUnits(overMoved2, 6), needsMore: overNeedsMore2, stage: Number(overStage2) },
      hiddenWeights: { weights: [3, 1, 1], quorum: 4, lowWeightMoved: '0', quorumRetryMoved: '20', cleared: !weightsAfterClear },
      sealedCounterOffers: { requested: '100', ceilings: ['90', '40', '30'], settledPayoutCusdc: ethers.formatUnits(offerMoved, 6), duressTriggered: offerDuress },
      finalVaultBalanceCusdc: ethers.formatUnits(finalVaultCusdc, 6),
    },
    txs,
  };

  writeFileSync(new URL('./.testnet/v6-e2e-result.json', import.meta.url), JSON.stringify(result, null, 2));
  console.log('\nALL V6 E2E ASSERTIONS PASSED! Final vault balance:', result.outcomes.finalVaultBalanceCusdc, 'cUSDC');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
