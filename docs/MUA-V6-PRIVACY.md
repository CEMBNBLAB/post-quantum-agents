# Mua Private Vault v6 — Privacy, Coercion Resistance & Judge Sandbox

`contracts/bnb/PQAgentPrivateCircle.sol` v6 extends Mua's post-quantum shared vault (BEP-736 ML-DSA-65 signatures + Zama FHE ERC-7984 confidential cUSDC) with three new privacy capabilities and a zero-wallet 30-second Judge Sandbox.

> **Status:** Deployed and verified (`exact_match`) on BSC Testnet (chain 97) at [`0xE3a23153AA3BCFbc8b0f0cd887E5a9819A1fa00C`](https://testnet.bscscan.com/address/0xE3a23153AA3BCFbc8b0f0cd887E5a9819A1fa00C) ([Sourcify](https://repo.sourcify.dev/97/0xE3a23153AA3BCFbc8b0f0cd887E5a9819A1fa00C)). All 28 real Zama FHE E2E transactions and 403/403 automated tests pass. Staged in Replit; not yet published live to pqagents.fun. Unaudited prototype.

---

## Plain-Language Overview

A Mua vault lets 2 to 5 people share a treasury whose balance and payment amounts stay encrypted on chain, while every approval is signed with quantum-resistant **ML-DSA-65** signatures (verified natively via BNB Chain's BEP-736 precompile at `0x71`).

Mua v6 adds three real-world protections on top of v5's encrypted spending limits and sealed counter-offers:

1. **Silent Duress Approval (Anti-Coercion):** If someone physically forces a vault member to approve a payment, the member enters their separate **duress passphrase** instead of their normal passphrase. The transaction still goes through on chain and looks identical to a normal transfer, but the vault quietly sends **$0** and flags a members-only alert so the rest of the team knows someone was coerced.
2. **Hidden Voting Weights (Optional Mode):** Instead of equal 1-person-1-vote, a vault can turn on encrypted voting weights and a hidden quorum. A payment only moves funds when the signers' combined encrypted weight reaches the hidden quorum; otherwise it silently sends **$0**. Outsiders cannot tell who holds the deciding voting weight.
3. **Private Proof of Funding:** Before a supplier ships goods or a contractor starts work, the vault can prove on chain with a simple encrypted **YES / NO** that its balance covers that pending invoice—readable only by that payment's recipient and the vault members, without ever revealing the vault's balance.
4. **One-Click Judge Sandbox (`/mua/sandbox`):** A zero-wallet browser simulation where anyone can test all v5 and v6 features in ~30 seconds and toggle between **Public / Attacker View**, **Vault Member View**, and **Recipient View**, with direct links to the verified BSC Testnet v5 vault (`0x4729Afe57f8d9ac12Bb2dC76881F4aDfbe2dFAa3`).

---

## Technical Specification

### 1. Silent Duress Approval
- **Uniform approval structure:** Every approval passed to `execute` and `settleOffers` uses `DuressApproval(member, publicKey, signature, externalEbool duress, bytes duressProof)`. Normal approvals (`duress = false`) and coerced approvals (`duress = true`) have identical calldata shape, identical FHE control flow, and emit the exact same `Paid` / `OffersSettled` event.
- **Post-quantum signature binding:** Each member signs a per-member digest (`paymentApprovalDigest` / `settleApprovalDigest`) that hashes `member` and `externalEbool.unwrap(duress)` under domain `PQA_PRIVATE_PAYMENT_V6` / `PQA_PRIVATE_SETTLE_OFFERS_V6`. A relayer or co-signer **cannot** swap a member's encrypted duress bit without invalidating their ML-DSA-65 signature.
- **FHE execution:** The contract computes `anyDuress = FHE.or(...)` across all approvals, gates the transfer amount with `FHE.select(FHE.and(policyOk, FHE.not(anyDuress)), amount, 0)`, and always calls `confidentialTransfer(p.to, toSend)`.
- **Retry protection:** If duress is triggered during stage 0 (when a spending limit or weighted mode allows retry), `needsMore` is forced to `false` and `duressTriggered` is OR-ed across retries, so an attacker cannot force funds out with a second transaction.
- **Discreet UI:** The real vault UI (`private-vault.tsx` + `duress-pin.ts`) never displays an obvious "duress toggle" an attacker watching over a member's shoulder would notice. Members configure two distinct local passphrases (stored as salted SHA-256 hashes); signing shows a single ordinary passphrase field.
- **Honest limitations:**
  - The **recipient** can tell they received `0` once they decrypt their own cUSDC balance. Silent duress does not hide the zero payout forever—it buys critical time during physical coercion and alerts other members privately.
  - Because Zama's `FHE.fromExternal` binds each `duressProof` to `msg.sender`, members encrypt their `ebool` for the designated relayer/executor address submitting `execute` / `settleOffers`.

### 2. Hidden Voting Weights (Optional Mode)
- **Default unchanged:** `weightedMode` defaults to `false`, preserving standard M-of-N behavior.
- **Configuration:** Any member proposes encrypted weights and an encrypted quorum via `prepareWeights`; activating (`activateWeights`) or disabling (`clearWeights`) requires `highThreshold()` ML-DSA-65 approvals.
- **Execution & interactions:**
  - In weighted mode, `execute` still requires at least `threshold` distinct PQ signatures (maintaining multi-party post-quantum key security), sums `memberWeights[a.member]` on ciphertext via `FHE.add`, and checks `quorumMet = FHE.ge(totalWeight, weightQuorum)`.
  - **With v5 spending limit:** `policyOk = FHE.and(quorumMet, withinLimit)`. If either fails (and duress was not triggered), `confidentialTransfer` moves `0`, `needsMore = true`, and members can retry at stage 1 with `highThreshold()` signers.
  - **With v5 sealed counter-offers:** `settleOffers` computes the M-th highest sealed ceiling (with spending-limit fallback if active), then gates the final payout by `FHE.and(quorumMet, FHE.not(anyDuress))`.
  - **With key rotation:** `rotate()` re-shares active `memberWeights` and `weightQuorum` with the new member view key.

### 3. Private Proof of Funding
- `proveFunding(uint256 id)` computes `covered = FHE.ge(balance, p.amount)` for any pending payment (`stage < 2`), stores it in `p.fundedProof`, and grants Zama ACL access **only** to `p.to` (the payment recipient) and `viewers[]` (the vault members).
- The vault's `balance` handle is **never** allowed to `p.to`. Outsiders and other payments' recipients cannot decrypt `fundedProof`.

---

## Decryption ACL Matrix

| Encrypted Field | Vault Members (`viewers[]`) | Payment Recipient (`p.to`) | Public / Outsider |
| --- | --- | --- | --- |
| Vault cUSDC balance | Yes | **No** | No |
| Payment amount & moved amount | Yes | Moved only (via token balance) | No |
| Active spending limit & `needsMore` | Yes | No | No |
| Individual sealed counter-offer ceiling | Submitter only | No | No |
| `duressTriggered` flag (v6) | **Yes** | **No** | No |
| Active `memberWeights[]` & `weightQuorum` (v6) | **Yes** | **No** | No |
| `fundedProof` yes/no solvency flag (v6) | **Yes** | **Yes (that payment only)** | No |

---

## Zama HCU Budget & Contract Size

- **Runtime bytecode size:** **19,176 bytes** / 24,576 bytes EIP-170 limit (**78.0%**, 5,400 bytes margin; standard solc 0.8.27 optimizer `runs: 200`, Cancun EVM, no `viaIR` required).
- **Creation bytecode size:** **21,586 bytes**.

### Worst-Case HCU Analysis (`N = 5` members, ALL features enabled)

| Path (max `N = 5` signers) | FHE Operations | Est. Total HCU | Est. Sequential Depth | Zama Cap (20M total / 5M depth) |
| --- | --- | --- | --- | --- |
| `settleOffers` (5 offers + limit + weights + 5 duress bits) | 4 `or` + 4 `add` + 1 `ge` + 18 `min/max` (5-sort) + 2 `min` + 1 `le` + 2 `select` + `confidentialTransfer` | ~6.85M HCU | ~2.44M HCU | **34% total / 49% depth (PASS)** |
| `execute` (limit + weights + 5 duress bits) | 4 `or` + 4 `add` + 1 `ge` + 1 `le` + 2 `and` + 1 `select` + `confidentialTransfer` | ~2.03M HCU | ~1.80M HCU | **10% total / 36% depth (PASS)** |
| `proveFunding` | 1 `ge` | ~0.24M HCU | ~0.24M HCU | **1.2% total / 4.8% depth (PASS)** |

---

## Honest Leakage & Security Limits
1. **Recipient sees 0 on duress:** As noted above, silent duress buys time and alerts members; the recipient eventually sees 0 moved when decrypting their balance.
2. **Public metadata:** Recipients, member key hashes, view addresses, timing, signer bitmask (`memberMask`), offer participation bitmask (`offeredMask`), and whether a retry tx was submitted remain public on chain.
3. **Post-quantum auth vs classical decryption:** All signing authority uses NIST FIPS 204 **ML-DSA-65** on BEP-736 (`0x71`). View keys for FHE decryption remain ECDSA addresses under Zama's KMS network; rotated keys cannot revoke ACLs on historical ciphertext handles.
4. **Unaudited BSC testnet prototype:** Do not use with real funds.
