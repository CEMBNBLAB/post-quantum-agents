# Post-Quantum Agents

Agents and shared vaults that authorise every action with a quantum-resistant **ML-DSA** (NIST FIPS 204) signature, with encrypted payment amounts, on **BNB Chain**. Create your own agent on BSC testnet at [pqagents.fun/agent](https://pqagents.fun/agent).

**Live: [pqagents.fun](https://pqagents.fun/)**

Developed by [@CemBNB](https://x.com/CemBNB). [Türkçe](README.tr.md)

> Research prototype. Nothing is audited. The agent lab sends no transactions; My agent and Mua use BSC testnet only. Do not use it with real funds.

## Mua: private shared vaults on BSC testnet

[pqagents.fun/mua](https://pqagents.fun/mua). Friends or a team share a vault. A payment leaves only when enough members sign it with ML-DSA-65, verified on chain at `0x71`. In a **private vault** the funds are confidential USDC (ERC-7984) and each payment amount is encrypted in the browser with the [Zama Protocol](https://docs.zama.org/protocol) (FHE). Members decrypt it before they sign; outsiders see only ciphertext handles.

1. Start a circle and share the invite link. Members join with keys made in their own browser.
2. One member deploys `PQAgentPrivateCircle` and adds test cUSDC.
3. A member with a wallet encrypts an amount and proposes the payment.
4. Others read the amount and sign. No wallet or gas is needed to approve.
5. Anyone with a wallet relays it. The token moves the encrypted amount.

### What is private, and what is not

| Hidden from outsiders | Public |
|---|---|
| Payment amounts | Recipient, sender vault, time and number of payments |
| Vault balance after payments | Member key hashes and view addresses |
| | Deposits of test USDC before wrapping (so the balance before the first payment) |

- The server stores names, public keys, notes and signatures, never a private vault's amounts. Notes are sealed for members with AES-256-GCM, the note key wrapped per member by ML-KEM-768 (FIPS 203); each member's ML-KEM key is signed by their ML-DSA key. Circles whose members joined earlier keep plain notes. A sealed note does not prove who wrote it.
- Every member can decrypt every amount and the balance. The recipient can decrypt what they receive.
- Signing authority is post-quantum. The ECDSA "view keys" that authorise decryption are not, and decryption relies on Zama's key management network.
- If the vault holds too little, the token moves zero without reverting (an ERC-7984 property). The members see the moved amount, and the approval is used up.
- The number of members is fixed. `threshold` members can replace a member's lost or exposed key (`rotate`); the new view key cannot read earlier amounts, and FHE access already granted to the old one cannot be revoked. Fewer than `threshold` usable keys means the funds stay locked. Vaults deployed before `rotate` keep working without it. Keys sit unencrypted in the browser. Anyone with the invite link can join until the vault is created.

### Testnet evidence

[Private vault](https://testnet.bscscan.com/address/0xBF840b6eF559c37B7Be1B938776A6b343d8cD3F5) funded with 100 cUSDC, then a [25 cUSDC payment approved by two ML-DSA signatures](https://testnet.bscscan.com/tx/0x2664ea60eeb8cf0bf4007dead1a7c74cde9a55163a99030726b014189c87120c). The amount does not appear in the transaction.

```bash
pnpm install                        # from the repository root
cd contracts/bnb && npm install
npm run verify:circle               # open vault: read-only, no key needed
npm run deploy:testnet              # first run creates a throwaway key; fund it with tBNB
npm run verify:private              # private vault end to end with the real Zama relayer
```

## The idea

An agent holds a post-quantum key. It signs an intent (who, how much, which chain, which nonce, until when). A verifier checks the signature **and** a spending policy before anything runs.

```
agent ──sign(intent)──▶ verifier ──▶ signature · chain · nonce · deadline · limit · recipient ──▶ execute / reject
```

## Status per chain (checked 24 December 2026)

| Chain | Scheme | Native verification | In this repository |
|---|---|---|---|
| Solana | ML-DSA-44 | Proposals only ([SIMD-0759](https://solana.com/upgrades/post-quantum-transaction-signing), [SIMD-0772](https://github.com/solana-foundation/solana-improvement-documents/pull/772)) | Off-chain signing and verification |
| BNB Chain | ML-DSA-65 | BSC testnet, precompile `0x71` ([BEP-736](https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md)); mainnet targeted for January 2027 | Off-chain demo, Solidity account and vault contracts |
| Robinhood Chain | ML-DSA-65 | None; [Arbitrum roadmap](https://blog.arbitrum.io/post-quantum-roadmap-2027) targets 2027 | Off-chain signing and verification |

## Run it

Needs Node.js 24 and pnpm 10.

The workspace is configured for Linux x64. On macOS, Windows or ARM, first delete the lines ending in `"-"` or `'-'` under `overrides` in `pnpm-workspace.yaml`, then install.

```bash
pnpm install
PORT=5173 BASE_PATH=/ pnpm --filter @workspace/post-quantum-agents run dev
pnpm --filter @workspace/post-quantum-agents test
```

## BSC testnet run

A sample [agent account](https://testnet.bscscan.com/address/0xD41811372962E9579A4097751ce9fBF6C91F340D) executed an [ML-DSA-65 signed transfer](https://testnet.bscscan.com/tx/0x35fcc5897b57afe1c6bbb363654b60f5df81c72473e1b166c68c95fbfc9ad306). Testnet only, unaudited. To run your own: `npm run deploy:testnet` in `contracts/bnb` (it prints a throwaway address to fund with tBNB).

## Check the BNB contract against the real testnet

Read-only: no private key, no gas, nothing deployed.

```bash
pnpm install            # from the repository root first
cd contracts/bnb
npm install
npm run verify
```

It compiles `PQAgentAccount`, asks the live `0x71` precompile to verify a signature made by this library, and simulates `execute()` with a valid and a tampered signature.

## Layout

| Path | Contents |
|---|---|
| `artifacts/post-quantum-agents` | Web app (English / Turkish) |
| `artifacts/post-quantum-agents/src/lib/pqa` | Signing, policy and verification library, with tests |
| `contracts/bnb` | `PQAgentAccount`, `PQAgentCircle`, `PQAgentPrivateCircle` and testnet checks |
| `artifacts/api-server/src/routes/mua.ts` | Mua circles: invites, proposals, signatures |
| `docs/PQA-0001-post-quantum-agents.md` | Specification |

`artifacts/api-server`, `lib/db`, `lib/api-spec` and `lib/hub-protocol` power QuantumHub.

## Limits

- Only the account that demands an ML-DSA signature is protected. Ordinary wallets, gas payers, sequencers and consensus still use classical cryptography.
- The agent lab keeps its keys in memory; My agent and Mua store theirs unencrypted in the browser. Production agents need hardened key storage.
- Not affiliated with or endorsed by Solana, BNB Chain or Robinhood.

## License

[MIT](LICENSE)

## Wallet check

The `/check` page reads public RPCs to show whether an address's public key is already visible. It is not a safety guarantee.

## Article

[English](docs/article/article.en.md) · [Türkçe](docs/article/makale.tr.md)

## QuantumHub

`/hub`: sign in with a browser-held ML-DSA-65 wallet and publish signed project releases (10 MB per file). Needs the API server (`artifacts/api-server`), PostgreSQL (`DATABASE_URL`) and Replit App Storage. Set `ADMIN_ADDRESSES` to the wallet addresses allowed to remove any project. Message formats are in `lib/hub-protocol`.
