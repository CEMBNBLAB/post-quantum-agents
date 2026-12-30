# PQ Sealed Launch — HackQuest Submission Drafts (Flap Track)

Ready-to-paste submission package for the **BNB Privacy Hackathon — Flap Track**.
All branding uses `@qpagents` only.

---

## Project Title

```text
PQ Sealed Launch
```

## One-Line Intro

```text
Private Flap Pool Launch (Zama FHE) with a post-quantum BEP-736 creator treasury and Silent Duress Freeze.
```

## Full Project Description

```text
PQ Sealed Launch brings end-to-end privacy and post-quantum security natively to Flap Pool Launch (lf-v1 Launcher + pl-v1 Vault) on BNB Chain.

Problem:
Public token raises expose every buyer's deposit, let sniper bots front-run demand, leak embarrassing totals when a raise misses its target, and leave post-launch creator treasuries exposed to wallet drainers, coercion, and future quantum attacks.

Solution:
We built a paired lf-v1 Launcher (PQSealedLauncher) and pl-v1 Vault (PQSealedVault) directly on Flap's official Pool Launch Portal (0x000042108465206185A077Edc3F3fd2b49060000):

1. Encrypted Raise (Zama FHE): Contributors wrap USD into encrypted cUSD and deposit privately. Per-wallet caps and running totals stay encrypted. If a raise misses its target, only 0 is published so the real total stays sealed forever and everyone claims a full refund. If it succeeds, the accepted total unwraps via KMS, Flap Portal launches a ...7777 token, and 500M reserved supply docks in Token Dock.
2. Private Proof of Allocation: Contributors can prove "my allocation is at least X" to one chosen verifier (yes/no ebool) without exposing their real balance to anyone else.
3. Encrypted Trading Tax Rewards: 80% of Flap trading tax flows into PQSealedVault, wraps into cUSD, and pays early supporters pro-rata in encrypted balances.
4. Post-Quantum Creator Treasury (BEP-736 0x71): Creator tax revenue and reserved tokens require M-of-N ML-DSA-65 post-quantum signatures verified on chain by BNB Chain precompile 0x71.
5. Silent Duress Freeze: If a signer is forced to approve a payout, they enter a secret duress passphrase. On chain, the transaction has the exact same selector, calldata size (11,140 B), and event log count as a normal payout — but moves 0 cUSD, alerts other signers privately, and freezes the vault until a clean M-of-N unfreeze.

Safety & Verification:
- 1-hour KMS unwrap timeout escape hatch so user funds can never be stuck.
- All 5 contracts well under EIP-170 (max 16,311 B / 24,576 B) and Zama HCU limits (max 1.34M / 20M).
- 14/14 automated contract tests passing (11 Foundry unit/integration, 1 live BSC Testnet Flap Portal fork, 2 real @noble/post-quantum ML-DSA-65 EVM tests) + 7/7 web app tests.
- Try all 5 features with zero wallet or gas in our 60-second Judge Sandbox.
```

## Progress During Hackathon

```text
- Designed and implemented full Flap Pool Launch lf-v1 + pl-v1 paired factories and beacon proxies (PQSealedLauncherFactory, PQSealedLauncher, PQSealedVaultFactory, PQSealedVault, ConfidentialUSD, PQVerify).
- Verified all 5 contracts under EIP-170 size limits and measured Zama FHE HCU budgets (peak 1.34M / 20M).
- Passed 14/14 contract tests including a live BSC Testnet fork launch against real Flap Portal (0x000042108465206185A077Edc3F3fd2b49060000) and real 1,952B PK / 3,309B signature ML-DSA-65 verification.
- Built standalone web app with a 60-second No-Wallet Judge Sandbox (testing all 5 features with Outsider vs Contributor vs Treasury lenses) and a structured Judges Proof page.
- Authored an honest Privacy & Threat Model document covering visibility guarantees, the 1-hour KMS timeout escape hatch, and real-world limitations.
```

## Live BSC Testnet Deployment (Verified on Sourcify)

```text
Network: BNB Smart Chain Testnet (Chain ID: 97)
Flap Direct Launch Portal (Live): 0x000042108465206185A077Edc3F3fd2b49060000
Flap Guardian (Live): 0x00004d58290854c5E9880F4b5B1993c6Ad8b0000
Flap Test USD (Live): 0x190C989D5665a0e404B444b53CAE9AbCfb600157
BEP-736 ML-DSA-65 Precompile (Live): 0x0000000000000000000000000000000000000071

Deployed & Sourcify Exact-Match Verified Contracts (Chain 97):
- ConfidentialUSD (cUSD): 0x0907D8983f41D099A517f5B2749e9e388707EDE7
  https://repo.sourcify.dev/97/0x0907D8983f41D099A517f5B2749e9e388707EDE7
- PQSealedLauncherFactory (lf-v1): 0x65CAAf3758bB63da9186afd3600f6880c6243C10
  https://repo.sourcify.dev/97/0x65CAAf3758bB63da9186afd3600f6880c6243C10
- PQSealedLauncher (Implementation): 0x1D01b95076906A764729c7233E974C87019f15A6
  https://repo.sourcify.dev/97/0x1D01b95076906A764729c7233E974C87019f15A6
- PQSealedVaultFactory (pl-v1): 0x08E91EBb793e169f5f41A30a152d4cFd27D12FE7
  https://repo.sourcify.dev/97/0x08E91EBb793e169f5f41A30a152d4cFd27D12FE7
- PQSealedVault (Implementation): 0xd42c582e69c98Fd1c67d098e0124ba8355b53adc
  https://repo.sourcify.dev/97/0xd42c582e69c98Fd1c67d098e0124ba8355b53adc

Live BSC Testnet Proof Transactions:
- Flap Portal.newLauncher (locks ...7777 salt -> 0xAF46fbbC62B88EA48752f4B6d6Cd775B2B747777, deploys PQSealedLauncher proxy 0xDB628BA4eb7859211D46308b4dbd76e31DF14c69):
  https://testnet.bscscan.com/tx/0x44d874287ad4f25071bb2a9fcfbcb373aaebb2ce729254e09b3ff738d5cb3aac
- ConfidentialUSD.wrap (500 Flap Test USD -> Zama FHE euint64 encrypted balance):
  https://testnet.bscscan.com/tx/0x9cfc43cc0c05d317800ab9fb8a911e7023d388441411f23d24d60bd4a1fa9ef9
- ConfidentialUSD.setOperator (authorizes live launcher proxy):
  https://testnet.bscscan.com/tx/0x7e2c0eb17d56d9dfd65d2efce4ebd1d7a050786dd3898de4abff0355e45b0354
- Full KMS unwrap, ...7777 token launch, TokenDockRouter lock & BEP-736 ML-DSA-65 Silent Duress Freeze:
  Verified end-to-end in live BSC Testnet Flap Portal fork test (test/PQSealedLaunch.fork.t.sol) + real @noble/post-quantum ML-DSA-65 EVM test (test/mldsa-e2e.test.mjs).
```

---

## Checkpoints (Strict Limits: Title ≤ 50 chars, Description ≤ 200 chars)

### Checkpoint 1
- **Title (40/50 chars):**
```text
Flap lf-v1 + pl-v1 contracts & fork test
```
- **Description (175/200 chars):**
```text
Built PQSealedLauncher (lf-v1), PQSealedVault (pl-v1), and ConfidentialUSD. All 5 contracts pass EIP-170 limits, and a live BSC Testnet fork test launches on real Flap Portal.
```

### Checkpoint 2
- **Title (38/50 chars):**
```text
Zama FHE raise, proofs & encrypted tax
```
- **Description (170/200 chars):**
```text
Encrypted raises keep per-wallet caps and failed totals sealed forever. Added private yes/no allocation proofs and encrypted pro-rata trading tax rewards under 1.34M HCU.
```

### Checkpoint 3
- **Title (40/50 chars):**
```text
BEP-736 ML-DSA-65 & Silent Duress Freeze
```
- **Description (180/200 chars):**
```text
Guarded creator treasury with 2-of-3 BEP-736 (0x71) ML-DSA-65 signatures and Silent Duress Freeze: coerced approvals move 0, alert signers privately, and match normal tx footprint.
```

### Checkpoint 4
- **Title (42/50 chars):**
```text
60-second no-wallet Judge Sandbox & proofs
```
- **Description (174/200 chars):**
```text
Shipped standalone web app with a zero-wallet 5-step Judge Sandbox, Judges Proof page (14/14 contract tests + 7/7 web tests), and an honest privacy and threat-model document.
```
