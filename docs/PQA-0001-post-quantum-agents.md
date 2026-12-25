---
pqa: "0001"
title: Post-Quantum Agent Authorisation
author: CemBNB (https://x.com/CemBNB)
status: Draft
type: Application-layer proposal
created: 2026-12-24
---

## Summary

An agent account authorises each action with an ML-DSA signature (FIPS 204) and a fixed policy. One intent model is mapped to Solana, BNB Chain and Robinhood Chain. This is a community draft, not a SIMD or BEP, and no chain has adopted it.

## Motivation

Autonomous agents sign often and unattended, and their keys may live a long time. The elliptic-curve signatures used today (Ed25519, ECDSA) would be forgeable by a sufficiently large quantum computer. No such machine is publicly known; the point is to have a migration path before one exists.

The idea of adding an opt-in post-quantum layer is inspired by [SIMD-0772](https://github.com/solana-foundation/solana-improvement-documents/pull/772). That proposal protects Solana **consensus finality**. This one protects **an account's actions**; it is a different layer and does not implement SIMD-0772.

## Specification

### Roles

- **Agent**: holds the ML-DSA secret key and signs intents.
- **Verifier**: stores the public key (or its hash), the policy and the next nonce.
- **Relayer**: submits and pays for the transaction. It cannot alter a signed intent.

### Schemes

| Chain | Parameter set | Public key | Signature | Signing context |
|---|---|---:|---:|---|
| Solana | ML-DSA-44 | 1,312 B | 2,420 B | `PQA_SOLANA_V1` |
| BNB Chain | ML-DSA-65 | 1,952 B | 3,309 B | empty (required by BEP-736) |
| Robinhood Chain | ML-DSA-65 | 1,952 B | 3,309 B | empty |

### Signed message

EVM chains sign a 32-byte digest:

```
keccak256(abi.encode(
  keccak256("PQA_AGENT_ACTION_V1"), chainid, account, nonce,
  target, value, keccak256(data), deadline))
```

Solana signs 88 bytes: `account[32] || recipient[32] || lamports:u64 || nonce:u64 || deadline:u64`, big-endian. This layout is a draft for a future program; such a program MUST also bind its program ID and cluster before real use.

### Verification

A verifier MUST reject unless all hold:

1. The signature is valid for the registered key over the message rebuilt from the action fields.
2. Chain and account are its own.
3. The nonce equals the next expected nonce.
4. The deadline has not passed.
5. The amount is within the per-action limit.
6. The recipient is allowed.

The nonce advances only when an action is accepted. Policy changes and key rotation must themselves be authorised by the current post-quantum key.

## Reference implementation

- `artifacts/post-quantum-agents/src/lib/pqa`: library and tests for all three chains (off-chain).
- `contracts/bnb/PQAgentAccount.sol`: BSC testnet account using precompile `0x71`.
- Testnet run: [signed transfer](https://testnet.bscscan.com/tx/0x35fcc5897b57afe1c6bbb363654b60f5df81c72473e1b166c68c95fbfc9ad306) from a sample account.

## Per-chain path

- **Solana**: needs a program that verifies ML-DSA-44 (for example built on [solana-ml-dsa](https://github.com/blueshift-gg/solana-ml-dsa)), and must handle signatures larger than current transaction limits. Not implemented.
- **BNB Chain**: implemented for testnet. Wait for a mainnet activation before any production use. ERC-4337 integration is not implemented.
- **Robinhood Chain**: on-chain verification is not implemented. `0x71` is ArbWasm on Arbitrum chains, so the BNB contract cannot be reused. Options are a Stylus verifier or a future Arbitrum upgrade.

## Security considerations

- The contract and library are unaudited.
- The relayer, block production and consensus remain classical; this proposal does not make a chain quantum-safe.
- The value limit does not bound token amounts inside calldata. Do not allowlist token contracts.
- Losing the key locks the account: there is no recovery path. A classical recovery key would reintroduce the quantum risk.
- Agent keys on an online machine are exposed to ordinary theft regardless of the scheme.
