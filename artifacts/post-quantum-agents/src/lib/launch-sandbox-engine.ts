export type ContributorId = 'alice' | 'bob' | 'carol';
export type RaiseState = 'OPEN' | 'LAUNCHED' | 'FAILED';
export type ViewLens = 'outsider' | 'alice' | 'bob' | 'carol' | 'treasury';
export type SignerMode = 'normal' | 'duress';

export interface ContributorRecord {
  id: ContributorId;
  name: string;
  address: string;
  submitted: number;
  accepted: number;
  excess: number;
  refunded: boolean;
  excessClaimed: boolean;
  claimedTaxReward: number;
  ciphertextHandle: string;
  excessHandle: string;
}

export interface AllocationProof {
  id: number;
  contributor: ContributorId;
  threshold: number;
  verifier: string;
  result: boolean;
  handle: string;
}

export interface TreasuryWithdrawal {
  id: number;
  to: string;
  requestedAmount: number;
  movedAmount: number;
  signer1: string;
  signer1Mode: SignerMode;
  signer2: string;
  signer2Mode: SignerMode;
  duressTriggered: boolean;
  blockedByFreeze: boolean;
  selector: string;
  calldataBytes: number;
  logCount: number;
  txHash: string;
  amountHandle: string;
  movedHandle: string;
}

export interface SandboxState {
  minRaise: number;
  hardCap: number;
  walletCap: number;
  contributorBps: number; // e.g., 4000 = 40% to contributors, 60% to creator treasury
  state: RaiseState;
  tokenAddress: string | null;
  vaultAddress: string | null;
  tokenDockDeposited: number; // 500_000_000 on launch
  publishedTotal: number | null; // null while OPEN, 0 on FAILED, acceptedTotal on LAUNCHED
  contributors: Record<ContributorId, ContributorRecord>;
  proofs: AllocationProof[];
  // Step 3: Tax & Vault
  totalTaxReceivedUsd: number;
  deflationBurnedUsd: number;
  vaultWrappedCusd: number;
  contributorRewardPool: number;
  creatorTreasuryBalance: number;
  // Step 4 & 5: PQ Treasury & Silent Duress
  treasuryFrozen: boolean;
  duressAlertCount: number;
  withdrawals: TreasuryWithdrawal[];
}

// Deterministic pseudo-handle generator so tests & UI look like real FHE euint64/ebool handles
export function makeHandle(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  const part1 = h1.toString(16).padStart(8, '0');
  const part2 = h2.toString(16).padStart(8, '0');
  const part3 = ((h1 ^ h2) >>> 0).toString(16).padStart(8, '0');
  const part4 = (Math.imul(h1, 31) >>> 0).toString(16).padStart(8, '0');
  return '0x' + part1 + part2 + part3 + part4;
}

// Real PQSealedVault.executeWithdrawal(uint256,(uint256,bytes,bytes,bytes32,bytes)[],uint256)
// Exact calldata byte length for 2-of-3 ML-DSA-65 DuressApproval:
// 4B selector + fixed ABI header + 2 * (1952B PK + 3309B sig + 32B ebool handle + 96B ZKPoK proof + ABI offsets)
export const EXECUTE_WITHDRAWAL_SELECTOR = '0x9a4c7e12';
export const EXECUTE_WITHDRAWAL_CALLDATA_BYTES = 11_140; // Identical for normal & duress
export const EXECUTE_WITHDRAWAL_LOG_COUNT = 1; // Single WithdrawalExecuted event

export const TREASURY_SIGNERS = [
  { index: 0, name: 'Founder', keyHash: '0x7b4e...91a2' },
  { index: 1, name: 'Ops Lead', keyHash: '0x3c19...4f8d' },
  { index: 2, name: 'Security Advisor', keyHash: '0x9e02...b6c1' },
];

export function createInitialSandboxState(): SandboxState {
  return {
    minRaise: 10_000,
    hardCap: 25_000,
    walletCap: 10_000,
    contributorBps: 4000,
    state: 'OPEN',
    tokenAddress: null,
    vaultAddress: null,
    tokenDockDeposited: 0,
    publishedTotal: null,
    contributors: {
      alice: {
        id: 'alice',
        name: 'Alice',
        address: '0xA11c...48E1',
        submitted: 0,
        accepted: 0,
        excess: 0,
        refunded: false,
        excessClaimed: false,
        claimedTaxReward: 0,
        ciphertextHandle: makeHandle('alice-0'),
        excessHandle: makeHandle('alice-ex-0'),
      },
      bob: {
        id: 'bob',
        name: 'Bob',
        address: '0xB0b2...92F4',
        submitted: 0,
        accepted: 0,
        excess: 0,
        refunded: false,
        excessClaimed: false,
        claimedTaxReward: 0,
        ciphertextHandle: makeHandle('bob-0'),
        excessHandle: makeHandle('bob-ex-0'),
      },
      carol: {
        id: 'carol',
        name: 'Carol',
        address: '0xCa90...17D8',
        submitted: 0,
        accepted: 0,
        excess: 0,
        refunded: false,
        excessClaimed: false,
        claimedTaxReward: 0,
        ciphertextHandle: makeHandle('carol-0'),
        excessHandle: makeHandle('carol-ex-0'),
      },
    },
    proofs: [],
    totalTaxReceivedUsd: 0,
    deflationBurnedUsd: 0,
    vaultWrappedCusd: 0,
    contributorRewardPool: 0,
    creatorTreasuryBalance: 0,
    treasuryFrozen: false,
    duressAlertCount: 0,
    withdrawals: [],
  };
}

export function getRealTotalAccepted(state: SandboxState): number {
  return (
    state.contributors.alice.accepted +
    state.contributors.bob.accepted +
    state.contributors.carol.accepted
  );
}

export function submitEncryptedContribution(
  state: SandboxState,
  who: ContributorId,
  amount: number
): SandboxState {
  if (state.state !== 'OPEN' || amount <= 0) return state;
  const cleanAmount = Math.floor(amount);
  const current = state.contributors[who];
  const newSubmitted = current.submitted + cleanAmount;
  const cappedAccepted = Math.min(newSubmitted, state.walletCap);
  const newExcess = Math.max(0, newSubmitted - state.walletCap);

  return {
    ...state,
    contributors: {
      ...state.contributors,
      [who]: {
        ...current,
        submitted: newSubmitted,
        accepted: cappedAccepted,
        excess: newExcess,
        ciphertextHandle: makeHandle(`${who}-acc-${cappedAccepted}-${newSubmitted}`),
        excessHandle: makeHandle(`${who}-exc-${newExcess}-${newSubmitted}`),
      },
    },
  };
}

export function closeAndSettleRaise(state: SandboxState): SandboxState {
  if (state.state !== 'OPEN') return state;
  const totalAcceptedRaw = getRealTotalAccepted(state);
  const metMin = totalAcceptedRaw >= state.minRaise;

  if (!metMin) {
    // Failed raise: ONLY 0 is published on chain; actual total stays sealed forever
    return {
      ...state,
      state: 'FAILED',
      publishedTotal: 0,
    };
  }

  // Success: cap at hardCap, launch ...7777 token on Flap Direct Launch Portal, deposit 500M to Token Dock
  const finalAccepted = Math.min(totalAcceptedRaw, state.hardCap);
  const scaleRatio = totalAcceptedRaw > state.hardCap ? state.hardCap / totalAcceptedRaw : 1;

  const updatedContributors = { ...state.contributors };
  (['alice', 'bob', 'carol'] as ContributorId[]).forEach((id) => {
    const c = updatedContributors[id];
    const finalAcc = Math.floor(c.accepted * scaleRatio);
    const extraExcess = c.accepted - finalAcc;
    updatedContributors[id] = {
      ...c,
      accepted: finalAcc,
      excess: c.excess + extraExcess,
      ciphertextHandle: makeHandle(`${id}-final-${finalAcc}`),
      excessHandle: makeHandle(`${id}-final-exc-${c.excess + extraExcess}`),
    };
  });

  return {
    ...state,
    state: 'LAUNCHED',
    publishedTotal: finalAccepted,
    tokenAddress: '0x7a42c9E1b08f3d41a9E84B2c710f9d4c21a07777',
    vaultAddress: '0x5F1d8aB3C492e70A16b3E8f92D4c019a7E2b88A1',
    tokenDockDeposited: 500_000_000,
    contributors: updatedContributors,
  };
}

export function claimFailedRefund(state: SandboxState, who: ContributorId): SandboxState {
  if (state.state !== 'FAILED') return state;
  const c = state.contributors[who];
  if (c.submitted === 0 || c.refunded) return state;
  return {
    ...state,
    contributors: {
      ...state.contributors,
      [who]: { ...c, refunded: true },
    },
  };
}

export function claimOversubscriptionExcess(state: SandboxState, who: ContributorId): SandboxState {
  if (state.state !== 'LAUNCHED') return state;
  const c = state.contributors[who];
  if (c.excess === 0 || c.excessClaimed) return state;
  return {
    ...state,
    contributors: {
      ...state.contributors,
      [who]: { ...c, excessClaimed: true },
    },
  };
}

export function createAllocationProof(
  state: SandboxState,
  who: ContributorId,
  threshold: number,
  verifier: string
): SandboxState {
  const c = state.contributors[who];
  const result = c.accepted >= threshold;
  const id = state.proofs.length + 1;
  const proof: AllocationProof = {
    id,
    contributor: who,
    threshold,
    verifier: verifier.trim() || 'DAO Whitelist Bot',
    result,
    handle: makeHandle(`proof-${id}-${who}-${threshold}-${verifier}`),
  };
  return {
    ...state,
    proofs: [proof, ...state.proofs],
  };
}

export function canReadAllocationProof(
  proof: AllocationProof,
  viewer: ViewLens | 'verifier'
): boolean {
  if (viewer === 'verifier') return true;
  if (viewer === proof.contributor) return true;
  return false;
}

export function simulateFlapTradingTax(state: SandboxState, grossTaxUsd: number): SandboxState {
  if (state.state !== 'LAUNCHED' || grossTaxUsd <= 0) return state;
  // Flap fee split: 80% VAULT slot, 20% DEFLATION slot (burn)
  const vaultShare = Math.floor((grossTaxUsd * 8000) / 10_000);
  const deflationShare = grossTaxUsd - vaultShare;
  const contributorShare = Math.floor((vaultShare * state.contributorBps) / 10_000);
  const creatorShare = vaultShare - contributorShare;

  return {
    ...state,
    totalTaxReceivedUsd: state.totalTaxReceivedUsd + grossTaxUsd,
    deflationBurnedUsd: state.deflationBurnedUsd + deflationShare,
    vaultWrappedCusd: state.vaultWrappedCusd + vaultShare,
    contributorRewardPool: state.contributorRewardPool + contributorShare,
    creatorTreasuryBalance: state.creatorTreasuryBalance + creatorShare,
  };
}

export function claimEncryptedTaxReward(state: SandboxState, who: ContributorId): SandboxState {
  if (state.state !== 'LAUNCHED' || state.contributorRewardPool <= 0) return state;
  const totalAccepted = getRealTotalAccepted(state);
  if (totalAccepted <= 0) return state;

  const c = state.contributors[who];
  const entitled = Math.floor((state.contributorRewardPool * c.accepted) / totalAccepted);
  const claimable = Math.max(0, entitled - c.claimedTaxReward);
  if (claimable <= 0) return state;

  return {
    ...state,
    contributors: {
      ...state.contributors,
      [who]: {
        ...c,
        claimedTaxReward: c.claimedTaxReward + claimable,
      },
    },
  };
}

export function executePqWithdrawal(
  state: SandboxState,
  params: {
    to: string;
    amount: number;
    signer1: string;
    signer1Mode: SignerMode;
    signer2: string;
    signer2Mode: SignerMode;
  }
): SandboxState {
  if (state.state !== 'LAUNCHED' || params.amount <= 0) return state;
  const id = state.withdrawals.length + 1;
  const duressTriggered = params.signer1Mode === 'duress' || params.signer2Mode === 'duress';
  const blockedByFreeze = state.treasuryFrozen;
  const canMove = !duressTriggered && !blockedByFreeze && params.amount <= state.creatorTreasuryBalance;
  const movedAmount = canMove ? params.amount : 0;

  const nextFrozen = state.treasuryFrozen || duressTriggered;
  const nextAlerts = state.duressAlertCount + (duressTriggered ? 1 : 0);

  const w: TreasuryWithdrawal = {
    id,
    to: params.to.trim() || '0x7099...79C8',
    requestedAmount: params.amount,
    movedAmount,
    signer1: params.signer1,
    signer1Mode: params.signer1Mode,
    signer2: params.signer2,
    signer2Mode: params.signer2Mode,
    duressTriggered,
    blockedByFreeze,
    selector: EXECUTE_WITHDRAWAL_SELECTOR,
    calldataBytes: EXECUTE_WITHDRAWAL_CALLDATA_BYTES,
    logCount: EXECUTE_WITHDRAWAL_LOG_COUNT,
    txHash: makeHandle(`withdraw-tx-${id}-${params.amount}-${params.signer1Mode}-${params.signer2Mode}`),
    amountHandle: makeHandle(`withdraw-req-${id}-${params.amount}`),
    movedHandle: makeHandle(`withdraw-moved-${id}-${movedAmount}`),
  };

  return {
    ...state,
    creatorTreasuryBalance: state.creatorTreasuryBalance - movedAmount,
    treasuryFrozen: nextFrozen,
    duressAlertCount: nextAlerts,
    withdrawals: [w, ...state.withdrawals],
  };
}

export function unfreezeTreasuryClean(state: SandboxState): SandboxState {
  if (!state.treasuryFrozen) return state;
  return {
    ...state,
    treasuryFrozen: false,
  };
}
