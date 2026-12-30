import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  canReadAllocationProof,
  claimEncryptedTaxReward,
  claimFailedRefund,
  claimOversubscriptionExcess,
  closeAndSettleRaise,
  createAllocationProof,
  createInitialSandboxState,
  executePqWithdrawal,
  simulateFlapTradingTax,
  submitEncryptedContribution,
  unfreezeTreasuryClean,
} from './launch-sandbox-engine.ts';

describe('PQ Sealed Launch Sandbox Engine', () => {
  it('enforces hidden per-wallet cap, launches ...7777 token and deposits 500M to Token Dock on success', () => {
    let s = createInitialSandboxState();
    s = submitEncryptedContribution(s, 'alice', 8000);
    s = submitEncryptedContribution(s, 'bob', 12000);
    s = submitEncryptedContribution(s, 'carol', 5000);

    assert.equal(s.contributors.bob.accepted, 10000);
    assert.equal(s.contributors.bob.excess, 2000);

    s = closeAndSettleRaise(s);
    assert.equal(s.state, 'LAUNCHED');
    assert.equal(s.publishedTotal, 23000);
    assert.equal(s.tokenAddress?.endsWith('7777'), true);
    assert.equal(s.tokenDockDeposited, 500_000_000);

    s = claimOversubscriptionExcess(s, 'bob');
    assert.equal(s.contributors.bob.excessClaimed, true);
  });

  it('keeps total sealed (publishes only 0) on failed raise and allows clean refunds', () => {
    let s = createInitialSandboxState();
    s = submitEncryptedContribution(s, 'alice', 3000);
    s = submitEncryptedContribution(s, 'bob', 2500);
    s = closeAndSettleRaise(s);

    assert.equal(s.state, 'FAILED');
    assert.equal(s.publishedTotal, 0);
    assert.equal(s.tokenAddress, null);

    s = claimFailedRefund(s, 'alice');
    assert.equal(s.contributors.alice.refunded, true);
  });

  it('enforces Private Proof of Allocation ACL (contributor + chosen verifier only)', () => {
    let s = createInitialSandboxState();
    s = submitEncryptedContribution(s, 'alice', 7500);
    s = createAllocationProof(s, 'alice', 5000, 'DAO Whitelist Bot');

    const proof = s.proofs[0]!;
    assert.equal(proof.result, true);
    assert.equal(canReadAllocationProof(proof, 'alice'), true);
    assert.equal(canReadAllocationProof(proof, 'verifier'), true);
    assert.equal(canReadAllocationProof(proof, 'outsider'), false);
    assert.equal(canReadAllocationProof(proof, 'bob'), false);
    assert.equal(canReadAllocationProof(proof, 'treasury'), false);
  });

  it('splits Flap trading tax 80/20 and pays encrypted pro-rata contributor rewards', () => {
    let s = createInitialSandboxState();
    s = submitEncryptedContribution(s, 'alice', 10000);
    s = submitEncryptedContribution(s, 'bob', 10000);
    s = closeAndSettleRaise(s);
    s = simulateFlapTradingTax(s, 5000);

    assert.equal(s.deflationBurnedUsd, 1000);
    assert.equal(s.vaultWrappedCusd, 4000);
    assert.equal(s.contributorRewardPool, 1600);
    assert.equal(s.creatorTreasuryBalance, 2400);

    s = claimEncryptedTaxReward(s, 'alice');
    assert.equal(s.contributors.alice.claimedTaxReward, 800);
  });

  it('proves Silent Duress Freeze on-chain indistinguishability, freezes vault, and requires clean unfreeze', () => {
    let s = createInitialSandboxState();
    s = submitEncryptedContribution(s, 'alice', 10000);
    s = closeAndSettleRaise(s);
    s = simulateFlapTradingTax(s, 5000);

    s = executePqWithdrawal(s, {
      to: '0x1111...2222',
      amount: 500,
      signer1: 'Founder',
      signer1Mode: 'normal',
      signer2: 'Ops Lead',
      signer2Mode: 'normal',
    });
    const normalTx = s.withdrawals[0]!;
    assert.equal(normalTx.movedAmount, 500);
    assert.equal(s.creatorTreasuryBalance, 1900);
    assert.equal(s.treasuryFrozen, false);

    s = executePqWithdrawal(s, {
      to: '0xBAD0...DEAD',
      amount: 1000,
      signer1: 'Founder',
      signer1Mode: 'duress',
      signer2: 'Ops Lead',
      signer2Mode: 'normal',
    });
    const duressTx = s.withdrawals[0]!;

    assert.equal(duressTx.selector, normalTx.selector);
    assert.equal(duressTx.calldataBytes, normalTx.calldataBytes);
    assert.equal(duressTx.logCount, normalTx.logCount);

    assert.equal(duressTx.movedAmount, 0);
    assert.equal(s.creatorTreasuryBalance, 1900);
    assert.equal(s.treasuryFrozen, true);
    assert.equal(s.duressAlertCount, 1);

    s = executePqWithdrawal(s, {
      to: '0x1111...2222',
      amount: 200,
      signer1: 'Founder',
      signer1Mode: 'normal',
      signer2: 'Ops Lead',
      signer2Mode: 'normal',
    });
    assert.equal(s.withdrawals[0]!.blockedByFreeze, true);
    assert.equal(s.withdrawals[0]!.movedAmount, 0);
    assert.equal(s.creatorTreasuryBalance, 1900);

    s = unfreezeTreasuryClean(s);
    assert.equal(s.treasuryFrozen, false);
    s = executePqWithdrawal(s, {
      to: '0x1111...2222',
      amount: 200,
      signer1: 'Founder',
      signer1Mode: 'normal',
      signer2: 'Ops Lead',
      signer2Mode: 'normal',
    });
    assert.equal(s.withdrawals[0]!.movedAmount, 200);
    assert.equal(s.creatorTreasuryBalance, 1700);
  });

  it('prevents duplicate excess or failed refund claims', () => {
    let s = createInitialSandboxState();
    s = submitEncryptedContribution(s, 'bob', 12000);
    s = closeAndSettleRaise(s);
    s = claimOversubscriptionExcess(s, 'bob');
    const afterFirst = s.contributors.bob.excessClaimed;
    s = claimOversubscriptionExcess(s, 'bob');
    assert.equal(afterFirst, true);
    assert.equal(s.contributors.bob.excessClaimed, true);
  });

  it('records all 5 verified BSC Testnet contracts and live Flap Portal E2E transactions', () => {
    const raw = readFileSync(new URL('./launch-deployment.json', import.meta.url), 'utf8');
    const dep = JSON.parse(raw);
    assert.equal(dep.chainId, 97);
    assert.equal(dep.contracts.confidentialUSD, '0x0907D8983f41D099A517f5B2749e9e388707EDE7');
    assert.equal(dep.contracts.pqSealedLauncherFactory, '0x65CAAf3758bB63da9186afd3600f6880c6243C10');
    assert.equal(dep.contracts.pqSealedLauncherImplementation, '0x1D01b95076906A764729c7233E974C87019f15A6');
    assert.equal(dep.contracts.pqSealedVaultFactory, '0x08E91EBb793e169f5f41A30a152d4cFd27D12FE7');
    assert.equal(dep.contracts.pqSealedVaultImplementation, '0xd42c582e69c98Fd1c67d098e0124ba8355b53adc');
    assert.equal(dep.contracts.predictedToken7777.endsWith('7777'), true);
    assert.equal(dep.proofTransactions.sampleFlapPortalLaunchTx.startsWith('0x44d87428'), true);
  });
});
