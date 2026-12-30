# PQ Sealed Launch — Privacy & Threat Model

**Built by Post-Quantum Agents (`@qpagents`) for the BNB Privacy Hackathon (Flap Track).**

This document explains in plain language what **PQ Sealed Launch** hides, who can read what, how the system handles failures, and what its real-world limits are.

---

## 1. Plain-Language Privacy Guarantees

1. **No Sniper Front-Running During Raises:** Contributors wrap Flap Test USD into encrypted `cUSD` (`ConfidentialUSD`) and send encrypted amounts to `PQSealedLauncher`. Smart contracts enforce per-wallet caps and add up totals using **Zama FHE** while every number stays sealed.
2. **Failed Raises Stay Private Forever:** If a raise misses its minimum target, `closeRaise()` publishes only `0`. The real total raised is never decrypted or revealed, and every contributor can claim a full encrypted refund.
3. **Selective Proof of Allocation:** Any contributor can call `proveAllocation(threshold, verifier)` to create an encrypted yes/no proof (`ebool`). Only the contributor and the one verifier they choose can decrypt the answer — without seeing the contributor's exact balance.
4. **Encrypted Trading Tax Rewards:** After launch on Flap Direct Launch Portal, 80% of trading tax enters `PQSealedVault`, wraps into `cUSD`, and pays early supporters pro-rata in encrypted balances.
5. **Post-Quantum Treasury + Silent Duress Freeze:** The creator tax share and reserved Token Dock supply are protected by M-of-N **BEP-736** (`0x71` ML-DSA-65) signatures. If a signer is forced to approve a payout under coercion, they use their duress passphrase:
   - On chain, the transaction has the **exact same function selector, calldata byte length (11,140 B for 2-of-3), and event log count (1)** as a normal approval.
   - Inside FHE, the vault moves `0 cUSD`, privately alerts other signers (via member view keys), and freezes the encrypted treasury so later payouts also move `0` until a clean M-of-N `unfreezeTreasury()` call.

---

## 2. Visibility Matrix ("Who Sees What")

| Data | Public / Outsiders | Contributor | Chosen Verifier | PQ Treasury Signers |
| --- | --- | --- | --- | --- |
| Wrap amount (`USD → cUSD`) | Visible (ERC-20 transfer) | Visible | Visible | Visible |
| Individual contribution & excess | Encrypted (`euint64`) | Decryptable (own only) | Hidden | Hidden |
| Total raised (if raise fails) | **Sealed forever** (only `0` published) | Hidden | Hidden | Hidden |
| Total accepted (if raise succeeds) | Revealed via KMS to fund Flap LP | Visible | Visible | Visible |
| Allocation proof (`≥ threshold`) | Encrypted (`ebool`) | Decryptable | Decryptable (yes/no only) | Hidden |
| Contributor tax reward claims | Encrypted (`euint64`) | Decryptable (own only) | Hidden | Hidden |
| Duress bit, alert & freeze state | **Indistinguishable** (identical footprint) | Hidden | Hidden | Decryptable (view keys) |

---

## 3. Contract Size (EIP-170) & Zama FHE HCU Budgets

### EIP-170 Runtime Byte Sizes (Limit: 24,576 B)

| Contract | Role | Runtime Size | % of Limit |
| --- | --- | --- | --- |
| `PQSealedLauncherFactory.sol` | `lf-v1` paired launcher factory (`UpgradeableBeacon`) | 6,263 B | 25.5% |
| `PQSealedLauncher.sol` | Encrypted raise, allocation proofs, Flap Portal launch | 16,311 B | 66.4% |
| `PQSealedVaultFactory.sol` | `pl-v1` paired vault factory | 8,482 B | 34.5% |
| `PQSealedVault.sol` | Token Dock custody, encrypted tax rewards, BEP-736 + Duress | 15,271 B | 62.1% |
| `ConfidentialUSD.sol` | Confidential wrapper over Flap Test USD + 1h timeout | 6,456 B | 26.3% |
| `PQVerify.sol` | Internal BEP-736 `0x71` ML-DSA-65 verification library | Inlined | — |

### Zama FHE HCU Budget (Limits: 20,000,000 Total / 5,000,000 Depth)

| Operation | FHE Ops | Est. HCU | % of 20M Limit |
| --- | --- | --- | --- |
| `contribute` (`confidentialTransferAndCall`) | 12 | ~795,000 | 4.0% |
| `closeRaise` | 8 | ~560,000 | 2.8% |
| `claimEncryptedReward` | 13 | ~1,340,000 | 6.7% |
| `executeWithdrawal` (2-of-3 duress) | 16 | ~675,000 | 3.4% |

---

## 4. KMS Unwrap Timeout Escape Hatch

Finalizing a successful raise requires Zama's KMS decryption proof so the accepted total can unwrap from `cUSD` to plain Flap Test USD and fund the Flap Portal liquidity pool.

To ensure user funds can **never be locked forever** if KMS stalls:
- `PQSealedLauncher` sets `UNWRAP_TIMEOUT = 1 hours`. If settlement has not finalized within 1 hour of `closeRaise()`, anyone can call `cancelStalledClose()`, which marks the raise `FAILED` and unlocks 100% refunds via `claimRefund()`.
- `ConfidentialUSD` includes a matching 1-hour `cancelUnwrap(requestId)` escape hatch that re-credits the encrypted `cUSD` balance if a pending unwrap times out.
- Both paths are verified in `test_TimeoutEscapeHatchReCreditsAndRefunds`.

---

## 5. Threat Model Summary

| Threat | Mitigation |
| --- | --- |
| Sniper bots reading demand / whale wallets | Individual contributions, caps, and running totals stay `euint64` ciphertexts throughout the raise. |
| Embarrassing or harmful failed-raise totals | Failed raises publish only `0`; the real sum is never decrypted. |
| Wallet drainer or future quantum forgery on treasury | Creator treasury requires M-of-N BEP-736 ML-DSA-65 signatures verified by native precompile `0x71`, domain-separated per action (`PREPARE`, `DURESS_WITHDRAW`, `UNFREEZE`, `RESERVE`) with deadlines and replay protection. |
| Coerced signer ("$5 wrench" / extortion) | Silent Duress Freeze moves `0`, alerts other signers privately, freezes the vault, and produces an identical on-chain footprint to a normal approval. |
| Malicious beacon upgrade | `UpgradeableBeacon` ownership is restricted to the official Flap Guardian (`0x00004d58...0000`). |
| Unpaired / spoofed vault factory | `PQSealedVaultFactory` checks that the calling launcher came from its paired `PQSealedLauncherFactory`. |

---

## 6. Honest Limitations

We believe judges and users deserve full clarity on what this system does **not** hide:

1. **Initial Wrap Visibility:** Wrapping public Flap Test USD into `cUSD` is a standard ERC-20 transfer, so the wrapped amount is visible on chain. Contributors who wrap `cUSD` in advance (or in round batches) prevent observers from linking their wrap size to a specific launch.
2. **Public Addresses & Timing:** BSC wallet addresses and transaction timestamps remain visible on chain; Zama FHE hides amounts and boolean outcomes, not sender addresses.
3. **Aggregate LP Total on Success:** When a raise succeeds, the single accepted total must be unwrapped to fund the Flap Direct Launch Portal pool. Individual contributions remain encrypted.
4. **KMS Liveness Dependence:** Unwrapping relies on Zama's KMS threshold network for decryption proofs (mitigated against fund loss by the 1-hour timeout escape hatch).
5. **Audit Status:** These contracts are built for the BNB Privacy Hackathon on BSC Testnet (chain 97) and have **not** undergone a formal third-party security audit. Do not use on mainnet with real funds.
