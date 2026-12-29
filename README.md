# Post-Quantum Agents

Agents and shared vaults that authorise every action with a quantum-resistant **ML-DSA** (NIST FIPS 204) signature, with encrypted payment amounts, on **BNB Chain**. Create your own agent on BSC testnet at [pqagents.fun/agent](https://pqagents.fun/agent).

**Live: [pqagents.fun](https://pqagents.fun/)**

Developed by [@CemBNB](https://x.com/CemBNB). [Türkçe](README.tr.md)

> Research prototype. Nothing is audited. The agent lab sends no transactions; My agent and Mua use BSC testnet only. Do not use it with real funds.

## At a glance

```
 Browser (web app, extension, @qpagents/sdk)          keys are made and kept here
   │  ML-DSA-65 signatures, SLH-DSA cold-key signatures
   ├──▶ BSC Testnet (97)   PQAgentAccount · vaults · Pre-Sale · bonding curves
   │       precompiles 0x71 (ML-DSA-65) and 0x72 (SLH-DSA-SHA2-128s), BEP-736
   ├──▶ API server + PostgreSQL   relayer (pays gas only), Mua, Hub, registries
   └──▶ BSC Mainnet (56)   read-only: $PQA burn tracker, risk scanner
```

No project contract described here is deployed on BSC Mainnet, and the post-quantum precompiles are not active there. The `$PQA` token is on BSC Mainnet (`0x0dc7c94a5e0d912613682c10bb7183aecb137777`); the burn tracker only reads it.

### The five sprint upgrades

"In source" means written and tested on a local EVM in this repository, but not deployed or published.

| # | Upgrade | Status |
|---|---|---|
| 01 | **$PQA burn tracker** ([/burns](https://pqagents.fun/burns), `GET /api/token/burns`) and **bStock pairs on [/profile](https://pqagents.fun/profile)** | Tracker reads BSC Mainnet; bStocks are mock test tokens on BSC Testnet |
| 02 | **Dual-PQ wallets**: `PQAgentAccount` v6 with an ML-DSA-65 owner key and an SLH-DSA cold key checked at BEP-736 `0x72` | Shipped in the web app for BSC Testnet (28 December 2026). `0x72` flows tested on a local EVM only. Older wallets keep their code |
| 03 | **Auto-Freeze circuit breaker**: `executeAsAgentChecked` records strikes and freezes the wallet; timelocked owner unfreeze with a cold-key veto | Part of v6, same status as 02 |
| 04 | **bStocks mainnet ticker readiness** (NVDAB, TSLAB, AAPLB, MSFTB, SPYB) and **stock curve two-step admin transfer and timelock** | In source. The deployed Chapel curve is older: fixed admin and fee, immediate quote changes |
| 05 | **[`@qpagents/sdk`](lib/sdk)**: standalone TypeScript SDK | Packaged for npm, **not published** |

Nothing here has had an independent audit.

## Dual-PQ cold key and Auto-Freeze (v6)

[`PQAgentAccount`](contracts/bnb/PQAgentAccount.sol) v6:

- **Cold key.** An SLH-DSA-SHA2-128s key, kept offline, verified at `0x72`. The owner key sets it once; only the cold key can then replace or remove it. It can unfreeze at once, change the breaker limit and replace a lost or stolen owner key.
- **Strikes.** `executeAsAgentChecked` records a breach by an **active** agent's valid signature (target, per-payment limit, period limit or payment count) instead of reverting. Revoked and expired agents are refused and add no strike. At `maxStrikes` payments from the wallet stop.
- **Unfreezing.** Without a cold key, the owner unfreezes at once. With one, the owner may only tighten the breaker and request an unfreeze that runs after the waiting period (one day if the wallet set none), which the cold key can cancel.
- **Limits.** A thief with the owner key before a cold key exists can set their own, permanently. Nothing alerts you to an unfreeze request. The first v6 build, which the live site shipped briefly, lacks the cold-key lock and stays recognised as an earlier version.

## Stock-paired launches and mainnet readiness

The launchpad can quote a token in BNB or one of five **mock** bStocks (bNVDA, bAAPL, bMSFT, bTSLA, bSPY) through [`PQStockBondingCurve`](contracts/bnb/PQStockBondingCurve.sol) on BSC Testnet ([deployed contract](https://testnet.bscscan.com/address/0xE3199E6F52B57C556e9aa26114e7707a22651fdb)). The mocks are not shares and have no price feed or value.

- [`quote-pairs.ts`](lib/hub-protocol/src/quote-pairs.ts) maps them to the mainnet tickers NVDAB, AAPLB, MSFTB, TSLAB and SPYB, with `deployed: false` and no token addresses. Its mainnet curve settings are copies of testnet placeholders.
- The source version of the curve adds two-step admin transfer and a timelock (24 hours by default) for the fee, fee recipient and existing quote settings. Pausing, adding a new quote token and starting an admin transfer stay immediate.
- Before any mainnet use: audit, and review of the issuer's transfer restrictions, which could stop a curve or pool from moving a real bStock.

## PQ Safe Wallet: "BNB is Safe Now"

[pqagents.fun/wallet](https://pqagents.fun/wallet). Check whether a BNB wallet's ECDSA public key is already public, then create a wallet that spends only with an ML-DSA-65 signature. It runs on **BSC testnet only**; mainnet cannot verify ML-DSA until BEP-736 activates there.

- Per-payment limit and a 24 hour sliding-window cap, enforced by `PQAgentAccount`. Lowering limits is immediate; raising them waits.
- Optional guardian with its own ML-DSA key: it can only request a new owner key, which takes over after a delay unless the owner cancels. It recovers a lost key; it does not defeat a stolen one, which can cancel recoveries and spend up to the limits.
- Keys are encrypted in the browser (PBKDF2-SHA-256, 600,000 iterations, AES-256-GCM) with encrypted `.pqa-wallet.json` backups. Memos are sealed with ML-KEM-768 and stay in the browser.
- **BEP-20 tokens** (`PQAgentAccount` v3): each token has its own per-payment limit and 24 hour cap, and leaves only through `executeTokenTransfer`. `execute` sends no calldata to other addresses, so `transfer`/`approve` cannot bypass the limits. A token with no limit cannot be sent; the first limit applies at once only while the wallet holds none of that token, otherwise it waits. NFTs sent to the wallet cannot be moved. Wallets deployed with v2 keep working for BNB but have no token support.
- **Gasless relayer** (`POST /api/relay`): set the `RELAYER_PRIVATE_KEY` secret to a dedicated BSC testnet key holding a little tBNB. The server checks the account's bytecode, verifies the ML-DSA-65 signature, simulates the call, then pays the gas, with per-visitor, per-wallet (30/day) and global (300/day) limits held in memory. Without the key, the visitor's own wallet relays. Deploying a wallet always needs a gas-paying account: a browser wallet, or the extension's gas account.
- The relaying account is ordinary: it pays gas and is not post-quantum.

[pqagents.fun/verify](https://pqagents.fun/verify) checks an ML-DSA-65 signature, or whether a testnet address runs exactly the published bytecode.

[pqagents.fun/check](https://pqagents.fun/check), the **BNB Quantum Risk Scanner**, reports exposure for any BNB Chain address (mainnet and testnet, including Safe-style multisig owners), recognises the published post-quantum contracts, and produces a shareable card. Score: 90 PQ account, 80 other published PQ contract, 60 classical key not yet public, 20 public.

## Autonomous agents: session keys, Agent Studio and registry

`PQAgentAccount` (v4 and later) lets the wallet owner delegate to further ML-DSA-65 keys:

- `addSessionAgent` / `addSessionAgentList` (up to 10 targets): per-payment limit, 24 hour cap, expiry. Signed by the owner.
- `executeAsAgent`: the agent's payment. BNB only and no calldata, so it cannot touch tokens or call functions. The wallet's own limits apply too.
- `revokeSessionAgent`: the kill switch. Once mined, nothing the agent signed or signs is accepted. Changing the owner key also ends every agent.

Wallets deployed earlier are still recognised but cannot have agents. [Agent Studio](https://pqagents.fun/agent) has a treasury/payout template and a guard template (watches a classical address while the page is open and prepares a sweep that the address's own wallet signs). A bot uses an encrypted `.pqa-agent.json` with [`pqa-agent.mjs`](artifacts/post-quantum-agents/public/pqa-agent.mjs). [The registry](https://pqagents.fun/hub) lists wallets and agents whose owners signed them in; the browser checks code and policy on chain.

Since v5, adding an allowed recipient waits for the wallet's timelock (`applyRecipient` completes it); removing one and revoking an agent are immediate. Wallets already deployed keep their old rules, as do existing vaults: contracts cannot be upgraded.

The vault and wallet constructors accept chain 97, and chain 56 only if its `0x71` precompile answers. The web client still targets testnet only. The relayer uses testnet unless `BSC_CHAIN_ID=56` (RPC: `BSC_MAINNET_RPC`); its daily counts are kept in a temporary file, so they survive a process restart but not a new machine.

## Browser extension

[`artifacts/pq-safe-extension`](artifacts/pq-safe-extension) is a Manifest V3 wallet for Chrome, Brave and Edge (EN · TR · 中文). Download it from [pqagents.fun/wallet](https://pqagents.fun/wallet) and check the SHA-256 shown there, or build it: `pnpm --filter @workspace/pq-safe-extension run package` (the zip is reproducible).

- The same encrypted vault and `.pqa-wallet.json` backup as the website; it locks after 15 minutes without use.
- EIP-6963 (`fun.pqagents.wallet`) and `window.pqSafe`. It sends tBNB and BEP-20 transfers only; `personal_sign`, typed data, approvals and contract calls are refused. A relayed transaction's `from` is the relayer, not the wallet.
- Payments go through the gasless relayer, or are paid by a small classical gas account that also deploys the wallet.

## Quantum Launchpad (bonding curve)

`/launchpad`. [`PQBondingCurve`](contracts/bnb/PQBondingCurve.sol) launches fixed 1 billion supply tokens on a constant-product curve with virtual reserves; 800 million are sold on the curve. **BSC testnet, unaudited**: [deployed contract](https://testnet.bscscan.com/address/0x1d5412682256F332c3Ed843693b1bB1EDAB113f7). This deployment: 1.5 virtual tBNB, graduation at 3 tBNB raised.

| Fee | Amount |
|---|---|
| Launch | 0 |
| Curve trade (every buy and sell) | 1% to the platform, pulled with `claimFees()` |
| Tax protocol cut (tax tokens, only while a tax is charged) | 0.3% to the platform |
| Creator tax (tax tokens) | 0–10% buy and 0–10% sell, set by the creator |
| Graduation | 0: the whole reserve and all unsold tokens go to PancakeSwap V2, LP burned |

**Two token types.** [`PQToken`](contracts/bnb/PQToken.sol) has no tax. [`PQTaxDividendToken`](contracts/bnb/PQTaxDividendToken.sol) splits its tax between the creator, BNB dividends for holders ([`PQDividendTracker`](contracts/bnb/PQDividendTracker.sol)), burn and auto-LP. Both lock wallet-to-wallet transfers until migration.

- The tax can only be lowered or renounced (`lowerTax`, `renounceTax`; no web screen for these yet).
- On the curve the tax is taken in BNB, so the price arithmetic is the same for both types. The burn share buys back and burns on the curve; the auto-LP share joins the pool at migration.
- After migration, buys from and sells to the pool opened at graduation are taxed in tokens, swapped on a later sell. Other pools and wallet transfers are untaxed, and the swap sets no minimum price, so it can be sandwiched.
- Dividends and creator fees are pulled, never pushed, so a recipient that refuses BNB cannot block trades. With a holding time set, selling or sending before it has passed gives up the locked rewards.
- Optional ML-DSA-65 creator attestation checked at `0x71`; for tax tokens it also covers the tax settings. It shows the creator holds that key, not who they are.
- Migration mints on the pair directly, because the router's `addLiquidityETH` can be blocked for good by 1 wei sent to an empty pair.
- PQ Safe Wallet cannot trade or claim here: its contract only sends tBNB and BEP-20 transfers. Names and descriptions are unmoderated.
- `npm test`, `npm run deploy:curve` (`-- --smoke` runs the PancakeSwap path on testnet) in `contracts/bnb`. `FEE_RECIPIENT` sets the platform treasury at deployment.

## Pre-Sale (sealed bids)

`/presale`. [`PQLaunchpad`](contracts/bnb/PQLaunchpad.sol) is a sealed raise that can only settle to a Mua vault with at least 2 signatures. **BSC testnet, unaudited**; [deployed contract](https://testnet.bscscan.com/address/0x88E792a8Da3F2b795Bc6E33B131Adc06A44363BB).

- Every wallet escrows the same deposit with a hash of its real bid. Amounts appear only at the reveal, after bidding closes. An ML-DSA-65 signature, checked on chain, binds the bid to its wallet and fixes where refunds go.
- A missed soft cap refunds everyone; an oversubscribed sale fills pro rata. No owner, fee or upgrade path. `createLaunch`, `commitSealedBid`, `revealBid`, `finalizeLaunch`, `refund(launchId, bidder)` (anyone may send it; the money goes only to the recipient bound in the bid).
- Not there yet: Zama FHE bids (this is commit-reveal), on-chain enforcement of agent release caps, token distribution, and mainnet. A per-wallet cap is not a per-person cap.
- `/api/launchpad` lists signed, unreviewed launch proposals. A listing creates nothing on chain.
- The treasury must run the current Mua vault code (v3); vaults created earlier cannot be used for a new sale.
- Source check: `npm run verify:launchpad` in `contracts/bnb` (`-- --submit` with `BSCSCAN_API_KEY` publishes the source on BscScan testnet; the API needs a paid plan for chain 97, the web form does not need a key).

## Developer SDK

[`@qpagents/sdk`](lib/sdk) finds PQ Safe Wallet by EIP-6963, adds a wagmi connector (`@qpagents/sdk/wagmi`), verifies ML-DSA-65 and SLH-DSA-SHA2-128s off chain, encodes `0x71`/`0x72` calldata, builds the v6 cold-key and agent digests, reads breaker status and probes a chain for the precompile. See its [README](lib/sdk/README.md) for examples.

It is **packaged for npm but not published**: ESM with type declarations, checked by a test of what `npm pack` would ship. `pnpm --filter @qpagents/sdk build` and `pnpm --filter @qpagents/sdk test`.

## Agent Wallet Service

For teams whose AI agents need to pay for things: per-agent keys, limits enforced by the wallet contract, a circuit breaker and an event feed. **BSC testnet only, unaudited.** Site page: `/developers`. SDK: [`lib/sdk`](lib/sdk#agent-wallet) (not on npm yet).

```bash
pnpm --filter @qpagents/sdk build && node lib/sdk/examples/agent-wallet-quickstart.mjs
curl -X POST https://<site>/api/v1/keys -H 'content-type: application/json' -d '{"label":"my-agent"}'
```

| Endpoint | What it does |
|---|---|
| `GET /api/v1/status`, `GET /api/v1/tiers` | Availability and plan limits (public) |
| `POST /api/v1/keys` | Free testnet key, 3 per address per day, shown once |
| `POST /api/v1/admin/keys` | Either plan, with the admin secret |
| `GET /api/v1/usage` | Limits and counters |
| `POST /api/v1/relay` | Relay a signed action; refuses secret keys and seeds |
| `GET /api/v1/wallets/:account/status` | Wallet status, optional `?agentKeyHash=` |
| `GET /api/v1/events` | `relay_success`, `policy_violation`, `vault_frozen` |
| `GET`, `POST /api/v1/webhooks`, `DELETE /api/v1/webhooks/:id` | HTTPS webhooks signed with `X-PQA-Signature-256` |

Plans: Testnet Free (30 requests a minute, 25 relays a day, 2 webhooks) and Team / Pro (300, 1,000, 20; price to be announced, no payment processing). All plans share the one testnet relayer: by default the API relays at most 100 actions a day in total, 50 of them for free keys, and the relayer’s own caps also apply.

| Env var | Meaning |
|---|---|
| `RELAYER_PRIVATE_KEY` | Secret. Testnet gas key of the existing relayer; without it `/v1/relay` answers 503 |
| `DEVELOPER_API_ADMIN_SECRET` | Secret. Enables `/v1/admin/keys` |
| `DEVELOPER_API_ENABLED` | Must be `true` for the API to run on chain 56 (off by default there) |
| `DATABASE_URL` | Postgres for hashed keys, counters, events and webhooks (tables `developer_api_*`; `pnpm --filter @workspace/db run push`) |
| `DEVELOPER_API_STORE_FILE` | Without `DATABASE_URL`: the JSON file used instead. Default: the system temp directory |
| `DEVELOPER_API_DAILY_RELAY_CAP` | Relays a day across all keys (default 100) |
| `DEVELOPER_API_FREE_DAILY_RELAY_CAP` | Relays a day across all free keys (default 50) |
| `BSC_CHAIN_ID`, `BSC_TESTNET_RPC` | Chain (default 97) and RPC |

Limits: per-minute and per-address request limits are kept in memory, per server process. The file fallback serves one process, and in the temp directory it does not survive a republish. Events cover only actions relayed with that key, not ones sent directly to the chain.

## BEP-736 / Hooke compatibility

[BEP-736](https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md) adds two precompiles. Input is `publicKey || 32-byte message || signature` (raw, no selector or padding); output is a 32-byte `1` for valid.

| Scheme | Address | Gas | Key / signature bytes |
| --- | --- | --- | --- |
| ML-DSA-65 | `0x71` | 9,000 | 1952 / 3309 |
| SLH-DSA-SHA2-128s | `0x72` | 30,000 | 32 / 7856 |

This project uses `0x71` for owner, agent and vault signatures, and `0x72` for the v6 cold key, **on BSC testnet** (Hooke since 21 December 2026). **BSC mainnet is not active and has no confirmed date** ([BNB docs](https://docs.bnbchain.org/announce/hooke-bsc/) target mid to late January 2027; the [PQC tracker](https://pqc.bnbchain.org/) says TBD). opBNB does not have these precompiles. A mainnet upgrade alone would not move these contracts there: they are unaudited, and they have not been deployed there.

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

- The server stores names, public keys, notes and signatures, never a private vault's amounts. Notes are sealed for members with AES-256-GCM, the note key wrapped per member by ML-KEM-768 (FIPS 203); each member's ML-KEM key is signed by their ML-DSA key. The server refuses unsealed notes; circles whose members joined earlier cannot add notes. A sealed note does not prove who wrote it.
- Every member can decrypt every amount and the balance. The recipient can decrypt what they receive.
- Signing authority is post-quantum. The ECDSA "view keys" that authorise decryption are not, and decryption relies on Zama's key management network.
- If the vault holds too little, the token moves zero without reverting (an ERC-7984 property). The members see the moved amount, and the approval is used up.
- The number of members is fixed. `threshold` members can replace a member's lost or exposed key (`rotate`); the new view key cannot read earlier amounts, and FHE access already granted to the old one cannot be revoked. Fewer than `threshold` usable keys means the funds stay locked. Vaults deployed before `rotate` keep working without it. Keys are encrypted in the browser with your passphrase. Anyone with the invite link can join until the vault is created or the invite expires; recording the vault needs a member's signature and a matching member list on chain. Creating a payment in a private vault needs a member's signature.

### Testnet evidence

[Private vault](https://testnet.bscscan.com/address/0xb4186FD117F63780e8AF7A04815519F1841301A5) funded with 100 cUSDC, then a [25 cUSDC payment approved by two ML-DSA signatures](https://testnet.bscscan.com/tx/0x741f06ae12f6248d0e9b3be6f6aac6483e6bd51d924c6e0d920c5c9b5f7e5a08). The amount does not appear in the transaction.

```bash
pnpm install                        # from the repository root
cd contracts/bnb && npm install
npm test                            # contract tests on a local EVM, no network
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
| BNB Chain | ML-DSA-65, SLH-DSA-SHA2-128s | BSC testnet, precompiles `0x71` and `0x72` ([BEP-736](https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md)); mainnet not active, date not confirmed | Off-chain demo, Solidity account and vault contracts |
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
| `contracts/bnb` | `PQAgentAccount`, `PQAgentCircle`, `PQAgentPrivateCircle`, launchpad and bonding-curve contracts, tests and testnet checks |
| `lib/sdk` | `@qpagents/sdk` |
| `artifacts/pq-safe-extension` | Browser extension |
| `artifacts/api-server/src/routes/mua.ts` | Mua circles: invites, proposals, signatures |
| `docs/PQA-0001-post-quantum-agents.md` | Specification |

`artifacts/api-server`, `lib/db`, `lib/api-spec` and `lib/hub-protocol` power QuantumHub.

## Limits

- Only the account that demands an ML-DSA signature is protected. Ordinary wallets, gas payers, sequencers and consensus still use classical cryptography.
- The agent lab keeps its keys in memory; My agent, Mua and the Safe Wallet store theirs passphrase-encrypted in the browser. Malicious code running on the page could still read keys while they are unlocked.
- Not affiliated with or endorsed by Solana, BNB Chain or Robinhood.

## License

[MIT](LICENSE)

## Wallet check

The `/check` page reads public RPCs to show whether an address's public key is already visible. It is not a safety guarantee.

## Article

[English](docs/article/article.en.md) · [Türkçe](docs/article/makale.tr.md)

## QuantumHub

`/hub`: sign in with a browser-held ML-DSA-65 wallet and publish signed project releases (10 MB per file). Needs the API server (`artifacts/api-server`), PostgreSQL (`DATABASE_URL`) and Replit App Storage. Set `ADMIN_ADDRESSES` to the wallet addresses allowed to remove any project. Message formats are in `lib/hub-protocol`.


### Mua Private Vault v5 (Zama FHE + ML-DSA-65)

`contracts/bnb/PQAgentPrivateCircle.sol` v5 adds two confidential governance features on top of ERC-7984 cUSDC and BEP-736 ML-DSA-65 approvals:

- **Encrypted spending limit:** An encrypted per-payment cap enforced on ciphertext (`FHE.select`). Payments at or below it need `M` approvals; payments above it silently move `0` and set a member-only `needsMore` flag so members can retry once with `M+1` (capped at `N`) approvals without double-spending. Setting or clearing the limit also requires `M+1` PQ approvals.
- **Sealed counter-offers:** Members privately encrypt the maximum amount they are willing to approve, bound to their ML-DSA-65 signature. The contract computes on ciphertext the largest amount accepted by at least `M` members (the M-th highest ceiling, capped at the request) using an optimal 2–5 member sorting network and settles in a single round.

See [`docs/MUA-V5-PRIVACY.md`](docs/MUA-V5-PRIVACY.md) for decryption permissions, HCU budget, and honest leakage limits.
