# Mua Private Vault v5 — Encrypted Spending Limits & Sealed Counter-Offers

Contract: `contracts/bnb/PQAgentPrivateCircle.sol` (v5; v1–v4 runtimes are kept frozen in `artifacts/post-quantum-agents/src/lib/onchain/` so existing vaults remain recognized and usable).

Network: BNB Smart Chain Testnet (chain ID 97), Zama fhEVM coprocessor, ERC-7984 confidential USDC (`cUSDC`), BEP-736 ML-DSA-65 precompile at `0x71`.

**Status:** Unaudited research prototype for BSC testnet only. Do not use with real funds.

---

## 1. Encrypted Spending Limit

A circle can store an encrypted per-payment spending limit (`euint64 spendingLimit`) directly on chain.

- **Normal vs. over-limit quorum:**
  - Payments `<= spendingLimit` need the normal `threshold` (`M`) ML-DSA-65 approvals.
  - Payments `> spendingLimit` need `highThreshold() = min(threshold + 1, N)` approvals.
- **All-members vaults:** when `threshold == N` there is no higher approval tier, so `prepareLimit` / `activateLimit` / `clearLimit` revert with `NoHigherThreshold()`. Sealed counter-offers continue to work normally. The initial v5 testnet build (frozen as `private-contract-v5-initial.ts`) lacks this guard; on such vaults a limit has no effect.
- **Ciphertext enforcement (`FHE.select`):**
  - When `execute(id, approvals, deadline)` is called on a fresh payment (`stage == 0`) with `M <= approvals.length < highThreshold()` while `limitSet == true`:
    - `withinLimit = FHE.le(p.amount, spendingLimit)`
    - `toSend = FHE.select(withinLimit, p.amount, FHE.asEuint64(0))`
    - `p.needsMore = FHE.not(withinLimit)` (shared only with vault members via `FHE.allow`)
    - `confidentialTransfer(p.to, toSend)` executes regardless of outcome, moving `0` on ciphertext if over-limit, and `p.stage` advances to `1`.
- **Usable over-limit retry (double-spend safe):**
  - Members privately decrypt `p.needsMore` in their browser.
  - If `needsMore == true`, members collect `highThreshold()` fresh ML-DSA-65 signatures at the new `nonce` and call `execute` a second time.
  - On retry (`stage == 1`), the contract enforces `approvals.length >= highThreshold()` and computes `toSend = FHE.select(p.needsMore, p.amount, FHE.asEuint64(0))`, then sets `stage = 2`. Even if someone maliciously retries an already-paid normal payment, `p.needsMore` is `false` so `toSend = 0` — double-spending is impossible on ciphertext.
  - If `>= highThreshold()` approvals are provided on the first attempt, the payment executes immediately and sets `stage = 2`.
- **Governance:**
  - Proposing a new limit (`prepareLimit`) requires 1 member's ML-DSA-65 signature (anti-spam) and lets all members decrypt and inspect the proposed limit before approving.
  - Activating (`activateLimit`) or disabling (`clearLimit`) the limit requires `highThreshold()` ML-DSA-65 approvals, so a coalition of `M` members cannot raise or remove the limit to bypass `M+1`.
- **Why per-payment rather than cumulative period limits:**
  - Keeping the limit per-payment avoids extra stateful period tracking, overflow/reset edge cases, and additional FHE arithmetic on every transfer, keeping HCU usage and UX lean alongside sealed counter-offers.

---

## 2. Sealed Counter-Offers

When members disagree on how much of a proposed payment to approve, each member can privately submit their maximum acceptable amount ("ceiling") instead of stalling on a binary yes/no vote.

- **Submission (`submitOffer`):**
  - Each member encrypts their ceiling (`externalEuint64`) in the browser and binds it to their ML-DSA-65 signature over `offerDigest(id, member, handle)`.
  - The contract calls `FHE.allow(ceiling, viewers[member])` **only** for the submitting member. Other members and outsiders cannot decrypt it.
  - Strictly one offer per member per payment (`AlreadyOffered`).
- **One-round settlement (`settleOffers`):**
  - Requires `offerCount >= threshold` and `approvals.length >= threshold` ML-DSA-65 signatures over `settleOffersDigest(id, offeredMask, deadline)`.
  - **Non-participants count as `0`:** Because all `euint64` values are non-negative and `k = offerCount >= M`, sorting only the `k` submitted offers produces the exact same M-th highest value as padding with `N - k` zeros, while saving HCU.
  - **On-chain sorting network (2–5 members):**
    - Fast path when `k == M` (and no limit fallback needed): `k - 1` `FHE.min` ops (at most 4 ops).
    - General path: optimal Bose-Nelson / Knuth compare-exchange network using `FHE.max` and `FHE.min`:
      - `k = 2`: 1 comparator (2 ops, depth 1)
      - `k = 3`: 3 comparators (6 ops, depth 3)
      - `k = 4`: 5 comparators (10 ops, depth 3)
      - `k = 5`: 9 comparators (18 ops, depth 5)
    - All cases stay well within Zama's 20M total HCU / 5M sequential depth limits.
  - **Capped at requested amount:** `agreedM = FHE.min(vals[M - 1], p.amount)`.
  - **Interaction with encrypted spending limit:**
    - If `!limitSet`: pays `agreedM`.
    - If `limitSet` and `k >= highThreshold()`: computes `agreedHigh = FHE.min(vals[highThreshold - 1], p.amount)` and pays `FHE.select(FHE.le(agreedM, spendingLimit), agreedM, agreedHigh)`. Notice this **never** outputs `spendingLimit` itself, so the payout cannot leak the vault's secret limit to the recipient.
    - If `limitSet` and `k < highThreshold()`: pays `FHE.select(FHE.le(agreedM, spendingLimit), agreedM, 0)` and sets `p.needsMore = FHE.not(withinLimit)`.
  - **Anti-probing:** `settleOffers` sets `p.stage = 2`, permanently closing the payment after a single round. Nobody can re-run settlement with different ceilings to probe other members' private limits.

---

## 3. Who Can Decrypt What & Honest Leakage Limits

| Data | Decryptable by | Public on chain? |
|---|---|---|
| Vault balance after payments | All vault members | No (ciphertext handle) |
| Payment amount (`amount`) & moved amount (`moved`) | All vault members (+ recipient sees received `moved`) | No |
| Active & proposed spending limit | All vault members | No |
| Over-limit flag (`needsMore`) | All vault members | No |
| Individual sealed counter-offer ceiling | **Only the submitting member** | No |
| Payment notes | All vault members (ML-KEM-768 + AES-256-GCM) | No |
| Recipients, member key hashes, view addresses, timing | Everyone | **Yes** |
| Who signed an action (`memberMask`) & who submitted an offer (`offeredMask`) | Everyone | **Yes** |
| Test USDC deposit amounts before wrapping to cUSDC | Everyone | **Yes** |

### Honest Leakage & Security Limits
1. **Over-limit retry timing/count:** Attempt 1 always calls `confidentialTransfer` whether within or over limit, so attempt 1 leaks nothing. However, if members later submit a *second* `execute` transaction with `M+1` signatures for the same `paymentId`, an outside observer can infer that attempt 1 was likely over the spending limit (though neither the amount nor the limit is revealed).
2. **Counter-offer outcome revelation:** Settling counter-offers reveals the final moved amount (the M-th highest ceiling, or `agreedHigh`, capped at the request) to all members and to the recipient. Individual ceilings above or below that value remain encrypted, though members can deduce whether their own ceiling was `>=` or `<` the settled payout.
3. **Participation bitmask:** `offeredMask` is public on chain, so anyone can see *which* members submitted an offer (not their amounts).
4. **Classical view keys & KMS:** Signing authority is post-quantum (ML-DSA-65 on BEP-736), but decryption view keys are ECDSA addresses and rely on Zama's KMS network. Key rotation grants the new view key access to the current balance, active spending limit, and future payments; FHE ACL grants on earlier handles cannot be revoked from the old view key.
5. **Unaudited testnet prototype:** Contracts have not been audited and are for BSC testnet (chain 97) only.
