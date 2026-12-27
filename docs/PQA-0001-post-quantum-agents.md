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
5. The amount is within the per-action limit and, if the account has one, within the period cap.
6. The recipient is allowed. An account MAY be open to any recipient for plain transfers without calldata.

The nonce advances only when an action is accepted. Policy changes and key rotation must themselves be authorised by the current post-quantum key.

### Period cap

An account MAY limit the total value sent in any window of `periodDuration` seconds to `periodLimit`. The reference contract keeps an exact sliding window of at most 64 payments. Raising either limit MUST be delayed; lowering MAY be immediate.

### Tokens

An account that holds BEP-20 tokens MUST NOT let a generic call move them outside their limits. The reference account sends no calldata to other addresses. A token leaves only with a signature over `keccak256(abi.encode(keccak256("PQA_TOKEN_TRANSFER_V1"), chainid, account, nonce, token, to, amount, deadline))`, within that token's per-payment limit and period cap. Tokens without a limit are blocked. The first limit of a token the account does not hold applies at once; other loosening is delayed; a guardian rotation drops queued limits.

### Session agents

The owner MAY delegate to further ML-DSA-65 keys, each with listed targets, a per-payment limit, a 24 hour cap and an expiry, and MUST be able to revoke each at once. An agent signs `keccak256(abi.encode(keccak256("PQA_SESSION_ACTION_V1"), chainid, account, agentKeyHash, agentNonce, target, value, deadline))`. The agent nonce is separate from the owner's and never resets. An agent payment carries no calldata and is also bound by the account's limits. Replacing the owner key ends all agents.

### Sponsored relaying

A relayer pays gas and cannot change an action. It SHOULD accept only known account bytecode, verify the signature and simulate before sending, and cap gas and daily use.

### Guardian recovery and key rotation

An account MAY name a guardian key hash. The guardian signs `keccak256(abi.encode(keccak256("PQA_GUARDIAN_ROTATE_V1"), chainid, account, guardianNonce, newKeyHash, deadline))`. The new key takes effect only through `executeRotate` after `rotationDelay` (1 hour to 30 days). Until then the owner MAY `cancelRotate` with a signature over `keccak256("PQA_CANCEL_ROTATE_V1")`, the same context, and the pending hash. A guardian can never move funds. An owner MAY remove it at once.

## Shared vaults (Mua)

- **Open vault** (`PQAgentCircle`): `threshold` of 2 to 5 members sign `("PQA_CIRCLE_PAYMENT_V1", chainid, vault, nonce, to, value, deadline)`. `threshold` members can replace one member's key (`rotate`); it consumes the nonce, cancelling unsent payments.
- **Private vault** (`PQAgentPrivateCircle`): holds a confidential ERC-7984 token; amounts and balance are encrypted with Zama FHE. Members sign the encrypted amount's handle: `("PQA_PRIVATE_PAYMENT_V1", chainid, vault, nonce, id, to, handle, deadline)`. A payment slot is created only with a member's signature over `("PQA_PRIVATE_PREPARE_V1", chainid, vault, to, handle)`, usable once. `rotate` also replaces the member's view address; it cannot read earlier amounts, and access already granted cannot be revoked. View keys are ECDSA, so decryption authority is not post-quantum.
- **Encrypted notes**: a random AES-256-GCM key seals each note and is wrapped per member with ML-KEM-768 (FIPS 203). The note is bound to the vault, nonce, recipient and payment id. Each ML-KEM key is signed by its owner's ML-DSA key. Sealing gives confidentiality, not proof of authorship.
- **Server**: stores names, public keys, sealed notes and signatures. Recording a vault or a transaction needs a member's ML-DSA signature; the vault's on-chain members must match the circle.

## Reference implementation

- `artifacts/post-quantum-agents/src/lib/pqa`: library and tests for all three chains (off-chain).
- `contracts/bnb/PQAgentAccount.sol`: BSC testnet account and PQ Safe Wallet using precompile `0x71`. Earlier deployments keep running their original code.
- `contracts/bnb/PQAgentCircle.sol`, `PQAgentPrivateCircle.sol`: shared vaults.
- `contracts/bnb/test`: tests with a real ML-DSA precompile on a local EVM; Zama's contracts are mocked there and exercised on testnet by `verify:private`.
- Testnet run: [signed transfer](https://testnet.bscscan.com/tx/0x35fcc5897b57afe1c6bbb363654b60f5df81c72473e1b166c68c95fbfc9ad306) from a sample account.

## Per-chain path

- **Solana**: needs a program that verifies ML-DSA-44 (for example built on [solana-ml-dsa](https://github.com/blueshift-gg/solana-ml-dsa)), and must handle signatures larger than current transaction limits. Not implemented.
- **BNB Chain**: implemented for testnet. Wait for a mainnet activation before any production use. ERC-4337 integration is not implemented.
- **Robinhood Chain**: on-chain verification is not implemented. `0x71` is ArbWasm on Arbitrum chains, so the BNB contract cannot be reused. Options are a Stylus verifier or a future Arbitrum upgrade.

## Security considerations

- The contract and library are unaudited.
- The relayer, block production and consensus remain classical; this proposal does not make a chain quantum-safe.
- The value limit does not bound token amounts inside calldata. Do not allowlist token contracts.
- Without a guardian (or, for vaults, `threshold` usable members) a lost key locks the funds. Guardians use ML-DSA; a classical recovery key would reintroduce the quantum risk.
- A stolen owner key can cancel guardian recovery and spend up to the limits.
- Browser keys are encrypted at rest; code running in the page can read them while unlocked.
- Agent keys on an online machine are exposed to ordinary theft regardless of the scheme.
