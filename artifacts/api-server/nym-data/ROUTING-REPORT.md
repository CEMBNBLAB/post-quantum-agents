# PQ Fast Lane over Nym — Mandatory Routing Report

**Website scope:** On this website, normal website swaps and Flap buys do not use Nym. Only the private RPC check sends its reads through Nym. The routing inventory below describes the separate Nym prototype, which also demonstrated a post-quantum vault swap and receipt anchoring over Nym.

**Project:** Post-Quantum Agents — PQ Fast Lane over Nym (`pqagents.fun`, `@qpagents`)  
**Track:** Nym — Network Privacy for Wallets, Apps and Agents (BNB Privacy Hackathon)  
**Generated:** 2026-12-31 UTC (Live Nym Mainnet Mixnet + BSC Testnet Chain 97 + opBNB Testnet Chain 5611)  
**Machine-Readable Proof:** `LIVE-NYM-PROOF.json`

---

## 1. Executive Summary

**PQ Fast Lane over Nym** combines three independent layers of protection for BNB Chain wallets, dApps, and AI agents:

1. **Network Metadata Privacy (Nym Mixnet via `@nymproject/mix-fetch` v3.1.2 / `smolmix-wasm`):** Routes wallet/agent RPC reads, PancakeSwap V2 quotes, PQ-encrypted transaction submissions, and receipt anchoring through 3 Sphinx mixnet layers and an IPR exit gateway. End-to-end TLS terminates inside WASM between the client/relayer and the destination HTTPS endpoint.
2. **Post-Quantum Payload Confidentiality (X25519 + NIST FIPS 203 ML-KEM-768 + AES-256-GCM):** Encrypts the signed swap/execution intent from client to relayer so neither intermediaries nor future quantum adversaries performing harvest-now-decrypt-later can read the intent in transit.
3. **Post-Quantum Fund Authority (NIST FIPS 204 ML-DSA-65 via BNB Chain BEP-736 `0x71` Precompile):** `PQFastLaneVault` (`0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F`) verifies a 3,309-byte ML-DSA-65 signature on-chain before moving funds, and issues an ML-DSA-65 signed delivery receipt anchored on-chain via `PQReceiptAnchor`.

**Scope Alignment Note:** Per the Nym track brief, grid trading, MEV-sensitive latency-racing swaps, bulk uploads, B402 merchant-to-facilitator traffic, and on-chain address privacy are outside Nym's scope. **PQ Fast Lane over Nym** is designed specifically for **metadata-private wallet/dApp/agent RPC traffic, post-quantum vault execution, and verifiable receipt anchoring**, where protecting origin IP and query timing matters far more than sub-100ms MEV racing. Latency-critical MEV swaps remain on standard direct PQ Fast Lane.

---

## 2. Outbound Network-Flow Inventory (Mixnet vs. Clearnet)

Every single outbound network flow in the system is inventoried below. All application, wallet, RPC, quote, submission, and receipt-anchoring traffic goes strictly through the Nym mixnet. Every clearnet exception is explicitly documented and justified.

| Flow ID | Flow Name | Destination | Route | Protocol | Justification / Clearnet Exception Explanation |
|---|---|---|---|---|---|
| `flow-ip-echo` | Source-IP Echo Verification | `https://api.ipify.org?format=json` | **Mixnet** | HTTPS over Nym `mix-fetch` | Verifies the Nym IPR exit IP differs from the host clearnet IP before allowing RPC traffic. |
| `flow-bsc-read` | BSC Testnet RPC Reads & PancakeSwap V2 Quotes | `https://data-seed-prebsc-1-s1.bnbchain.org:8545` | **Mixnet** | HTTPS JSON-RPC over Nym `mix-fetch` | Hides which IP queries wallet balances, `PQFastLaneVault` state, and DEX quotes. |
| `flow-bsc-submit` | BSC Testnet PQ Vault Swap & Receipt Polling | `https://data-seed-prebsc-1-s1.bnbchain.org:8545` | **Mixnet** | HTTPS JSON-RPC (`eth_sendRawTransaction`, `eth_getTransactionReceipt`) over Nym `mix-fetch` | Decouples transaction broadcast IP and timing metadata from the BSC RPC endpoint. |
| `flow-opbnb-read` | opBNB Testnet RPC Reads & Balance Verification | `https://opbnb-testnet.publicnode.com` | **Mixnet** | HTTPS JSON-RPC over Nym `mix-fetch` | Hides which IP queries opBNB L2 state and verifies L1→L2 bridged funds. |
| `flow-anchor` | On-Chain PQ Receipt Anchoring (`PQReceiptAnchor`) | BSC Testnet / opBNB Testnet HTTPS RPC | **Mixnet** | HTTPS JSON-RPC (`eth_sendRawTransaction`, `eth_call`) over Nym `mix-fetch` | Deploys `PQReceiptAnchor` and anchors ML-DSA-65 signed receipts without revealing relayer IP. |
| `exc-nym-entry-ws` | Nym Entry Gateway WebSocket | `wss://<entry-gateway>:9001` | **Clearnet Exception** | WSS carrying 2048-byte Sphinx-encrypted packets | Required by the Nym protocol to enter the mixnet. Carries only Sphinx-encrypted packets; zero plaintext RPC or user payloads. |
| `exc-nym-topology` | Nym Directory / IPR Auto-Discovery | `https://validator.nymtech.net` (Nym API) | **Clearnet Exception** | HTTPS (one-time bootstrap during `setupMixTunnel()`) | Required by `smolmix` to discover the ~620 active IPR exit candidates and mixnode topology before opening the tunnel. Contains zero user/wallet data. |
| `exc-clearnet-echo` | Clearnet Baseline IP Echo (Diagnostic Only) | `https://api.ipify.org?format=json` | **Clearnet Exception** | HTTPS (opt-in diagnostic only) | Used solely to fetch the host's baseline IP so the bypass detector can assert `mixnetIp !== clearnetIp`. Never carries wallet addresses or tx data. |
| `exc-loopback` | Localhost Staging Loopback | `http://127.0.0.1:<port>` | **Clearnet Exception** | Local OS loopback | Local browser/CLI talking to the local staging API process on the same machine; never leaves the host network interface. |

---

## 3. Source-IP Comparison (With vs. Without Nym Mixnet)

Tested live against `https://api.ipify.org?format=json` across two independent Nym mixnet sessions (auto-discovering from 619–620 live IPR candidates):

| Session | Clearnet Source IP | Nym Mixnet Exit IP | Nym Entry Gateway | Nym IPR Exit Node | Bypass Check |
|---|---|---|---|---|---|
| **Session 1** (5-Flow Benchmark + BSC PQ Vault Swap) | `104.28.212.149` | **`185.254.197.157`** | `4M6Q21MyEmXtGBh7sb1Hcq4EsPMB57gzfuLLDeobGLky` (`wss://nym-exit.ch-17.spectredao.net:9001/`) | `GMdcteqAmGZ4hzQvMFqWSS3CHA1PWcbZ1cEtZdaG5GC6...` | **PASS** (IPs differ) |
| **Session 2** (opBNB Read + `PQReceiptAnchor` Deploy & Anchor) | `104.28.244.148` | **`104.36.229.164`** | `2djmrzZ62M8jpzpYb7MMq6QjP15CkbnKHf3ZV3kSCXUE` (`wss://nym-exit-uturunku.bwnym.xyz:9001/`) | `HyKC43QfQ9ba7rjSehu4JPEq27eKFzPdJkRn38rytF3j...` | **PASS** (IPs differ) |

---

## 4. Routing Bypass Detection & Fail-Closed Prevention

Accidental clearnet fallback is the #1 failure mode in mixnet integrations. `FailClosedNymTransport` (`pq-fast-lane-nym/src/nym-transport.ts`) enforces **four fail-closed guards** with zero silent fallback to `globalThis.fetch`:

1. **Uninitialized Tunnel Guard (`NYM_TUNNEL_NOT_READY`):** Every outbound call is rejected unless `setupMixTunnel()` has succeeded. The transport never falls back to clearnet `fetch()`.
2. **HTTPS-Only Guard (`NYM_PLAINTEXT_HTTP_BLOCKED`):** Rejects any `http://` request to external hosts because Nym IPR exit gateways can read unencrypted HTTP payloads. Only end-to-end TLS (`https://`) is permitted.
3. **Strict Host Allowlist (`NYM_HOST_NOT_ALLOWLISTED`):** Rejects any destination hostname not explicitly listed in `DEFAULT_ALLOWED_HOSTS`, preventing accidental telemetry or third-party tracker leaks.
4. **Active Source-IP Bypass Detector + Circuit Breaker (`NYM_ROUTING_BYPASS_DETECTED` / `NYM_CIRCUIT_BREAKER_OPEN`):** `verifyNoBypass()` compares the clearnet IP echo against the Nym mixnet IP echo. If `mixnetIp === clearnetIp` or either check fails, it immediately trips `circuitBreakerOpen = true`, permanently blocking all subsequent RPC/submission calls in the process.

### Automated Verification (`npm test` — 8/8 Passed)
All four guards plus PQ hybrid encryption, ML-DSA-65 receipt signing/tamper-detection, and Solidity compilation are verified in `tests/nym-transport.test.ts`:
- `✔ refuses outbound requests when tunnel is not initialized (no silent clearnet fallback)`
- `✔ blocks plaintext HTTP to external hosts to prevent exit-gateway inspection`
- `✔ blocks non-allowlisted hosts when allowlist is enforced`
- `✔ detects routing bypass when mixnet IP equals clearnet IP and trips fail-closed circuit breaker`
- `✔ passes bypass check and logs mixnet JSON-RPC calls when exit IP differs from clearnet IP`
- `✔ documents every outbound flow and clearnet exception`
- `✔ encrypts/decrypts with X25519 + ML-KEM-768 + AES-256-GCM and signs/verifies ML-DSA-65 receipts`
- `✔ compiles PQReceiptAnchor.sol cleanly with solc 0.8.28`

---

## 5. Real Latency Comparison (5 Live Flows: Clearnet vs. Nym Mixnet)

Measured live on 2026-12-31 UTC (3 runs per flow on clearnet; 2 runs per flow through the live Nym mixnet after a `3,982 ms` one-time tunnel setup):

| # | Real Application Flow | Clearnet Avg (ms) | Nym Mixnet Avg (ms) | Mixnet Overhead (ms) | Notes |
|---|---|---:|---:|---:|---|
| 1 | **IP Echo Verification** (`api.ipify.org`) | 57 ms | 676 ms | +619 ms | End-to-end TLS over 3 Sphinx mix layers + IPR |
| 2 | **BSC Testnet `eth_blockNumber`** | 22 ms | 8,228 ms | +8,206 ms | First RPC call warms TLS/TCP session through IPR |
| 3 | **BSC PancakeSwap V2 Quote** (`0.001 tBNB -> BUSD`) | 8 ms | 964 ms | +956 ms | Warm mixnet path: sub-second metadata-private quote |
| 4 | **BSC `PQFastLaneVault` State Read** (`frozen()`) | 8 ms | 686 ms | +678 ms | Warm mixnet path: ~0.69s contract read |
| 5 | **opBNB Testnet `eth_blockNumber`** | 45 ms | 2,995 ms | +2,950 ms | Cross-endpoint opBNB L2 RPC read over Nym |

**Live Transaction Broadcast Latencies over Nym Mixnet:**
- **BSC Testnet PQ Vault Swap (`eth_sendRawTransaction`):** `2,828 ms`
- **`PQReceiptAnchor` Contract Deploy (`eth_sendRawTransaction`):** `3,647 ms`
- **`PQReceiptAnchor.anchorReceipt` (`eth_sendRawTransaction`):** `856 ms`

**Takeaway:** Once the Nym tunnel is established (~4–7s one-time startup), warm JSON-RPC reads and transaction broadcasts complete in **~0.68s to 2.8s** — completely practical for wallets, dApps, and AI agents that prioritize network metadata privacy and post-quantum security.

---

## 6. Live On-Chain Proofs (BNB Chain Stack)

| Proof | Network | Address / Tx Hash | Block / Status | Explorer Link |
|---|---|---|---|---|
| **PQ Vault Swap (0.001 tBNB -> BUSD) over Nym** | BSC Testnet (97) | `0x3a8c462848d7ed404898b2ecfd5688a967e58b57c3071543422cb2432a3fff3d` | Block `151734688` · `0x1` (530,685 gas) | https://testnet.bscscan.com/tx/0x3a8c462848d7ed404898b2ecfd5688a967e58b57c3071543422cb2432a3fff3d |
| **PQFastLaneVault (BEP-736 `0x71` ML-DSA-65)** | BSC Testnet (97) | `0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F` | Sourcify Exact Match | https://testnet.bscscan.com/address/0x1f45FD21F92880DB0DE7f5664dDB97EB9C8F407F |
| **PQReceiptAnchor Contract Deploy over Nym** | BSC Testnet (97) | `0xa05383f55c8eabea972b503a510cc31cc0253bf7c1f6a350a4b51e1cd3197c0d` | Block `151736089` · Contract `0x8873113f77aa1630cabef55ceab492f693ef90c2` | https://testnet.bscscan.com/tx/0xa05383f55c8eabea972b503a510cc31cc0253bf7c1f6a350a4b51e1cd3197c0d |
| **PQ Receipt Anchoring (`anchorReceipt`) over Nym** | BSC Testnet (97) | `0xdca16acf3193b369af4b69e089056be3ff34eb0e376ac176a0a87a01a3b0099a` | Block `151736098` · `0x1` (182,109 gas) | https://testnet.bscscan.com/tx/0xdca16acf3193b369af4b69e089056be3ff34eb0e376ac176a0a87a01a3b0099a |
| **opBNB L1→L2 Native Bridge Deposit (`0.01 tBNB`)** | BSC Testnet -> opBNB Testnet (5611) | `0x1e566212c41ae92b7ee6a0d1d4cda8786e2af82978d40fb685b934358c19f7ca` | Block `151734192` · `0.01 tBNB` verified over Nym | https://testnet.bscscan.com/tx/0x1e566212c41ae92b7ee6a0d1d4cda8786e2af82978d40fb685b934358c19f7ca |

**BNB Greenfield testnet receipt storage (added later):**

| Proof | Network | Address / Tx Hash | Status | Link |
|---|---|---|---|---|
| Bridge 0.03 tBNB BSC testnet → Greenfield testnet (TokenHub `0xED8e5C546F84442219A5a987EE1D820698528E04`) | BSC Testnet (97) | `0xfabbb387de8913eef304d9ace3cb277079ab789b8d8dcd5e3f938711607aad31` | success | https://testnet.bscscan.com/tx/0xfabbb387de8913eef304d9ace3cb277079ab789b8d8dcd5e3f938711607aad31 |
| Create bucket `pqa-fastlane-nym-receipts-v2` | Greenfield Testnet (5600) | `41BC57E12557B4D7EED6CF2124625D62B716948FADA240F9BADECD830C55B5F1` | code 0 | https://testnet.greenfieldscan.com/tx/41BC57E12557B4D7EED6CF2124625D62B716948FADA240F9BADECD830C55B5F1 |
| Create + upload PQ receipt object `receipts/nym-d6df9bd0-aafa-458f-8d2c-0192a5df3667.json` | Greenfield Testnet (5600), SP1 | `448A830A5539262581A9CA33261D7C3AAA52D84091231AF475EBA5CA38A33E79` | sealed, 3,048 bytes | https://testnet.greenfieldscan.com/tx/448A830A5539262581A9CA33261D7C3AAA52D84091231AF475EBA5CA38A33E79 |
| Public download of the stored receipt | Greenfield Testnet SP1 | sha256 `ba7c326a…b6396dc` | matches the uploaded file byte for byte | https://gnfd-testnet-sp1.bnbchain.org/download/pqa-fastlane-nym-receipts-v2/receipts/nym-d6df9bd0-aafa-458f-8d2c-0192a5df3667.json |

The Greenfield upload was sent directly from the server, not through Nym. An earlier bucket `pqa-fastlane-nym-receipts` was created on another storage provider (omniatech), but that provider refused the upload connection, so the receipt lives in the `-v2` bucket on the official SP1.

*Honest opBNB Testnet Note (updated):* We bridged `0.01 tBNB` to opBNB Testnet and opBNB reads over Nym work (block number, balance). **Deploying `PQReceiptAnchor` on opBNB testnet still fails**, because opBNB testnet is not accepting transactions at all right now:
- `opbnb-testnet.publicnode.com` and `opbnb-testnet-rpc.publicnode.com`: `eth_sendRawTransaction` returns "request timed out" (-32002) after about 30 s.
- `opbnb-testnet.drpc.org`: "Temporary internal error" (code 19).
- Official `opbnb-testnet-rpc.bnbchain.org`: TLS handshake fails from this machine.
- Tried legacy and EIP-1559 transactions, gas prices 0, 0.001, 0.01 and 1 gwei, plain transfers as well as the deploy, directly and through fresh Nym sessions (latest retry 2026-12-31 22:34 UTC+3, exit IP 38.180.139.110).
- opBNB testnet blocks since 2026-12-28 contain only system transactions. The last user transactions found were on 2026-12-28 around 15:46 UTC+3 (for example `0xdced95bc5987c552ea62d29fb41b1a5acd5459854a30b8c27e904a46713941ca`, block 238610710).

So the failure is on the opBNB testnet side, not in the Nym routing. The BSC testnet anchor above remains the working on-chain anchor, and the same `PQReceiptAnchor.sol` can be deployed to opBNB (chain 5611) once it accepts transactions again. BNB Greenfield testnet storage was added as the second BNB-stack component.

---

## 7. Honest Privacy & Threat Model (What Is and Is Not Hidden)

| Layer / Property | Protected? | Mechanism & Honest Caveat |
|---|---|---|
| **Origin IP & Network Metadata** | **YES** | Hidden from BSC/opBNB RPCs and DEX quote endpoints via Nym 3-hop Sphinx mixnet + IPR exit gateway. |
| **Intent Payload in Transit (Quantum-Safe)** | **YES** | Encrypted end-to-end with X25519 + NIST FIPS 203 ML-KEM-768 + AES-256-GCM before reaching the relayer. |
| **Fund Authority (Quantum-Safe)** | **YES** | `PQFastLaneVault` requires a valid 3,309-byte NIST FIPS 204 ML-DSA-65 signature verified at BEP-736 `0x71`. The relayer cannot move funds or alter targets. |
| **Delivery Receipt Integrity** | **YES** | Relayer signs each delivery receipt with ML-DSA-65 and anchors its digest on-chain in `PQReceiptAnchor`. |
| **Outer BSC Relayer Gas Transaction** | **NO (ECDSA)** | On BNB Chain today, the outer gas-paying transaction submitted by the relayer EOA is still standard ECDSA; however, that EOA has zero custody over vault funds. |
| **On-Chain Address & Swap Amount Privacy** | **NO** | Once executed on public PancakeSwap V2, the vault address and swap amounts are visible on BSCScan. On-chain address privacy is explicitly outside the Nym track scope. |


---

## 8. In-App Demo (staging `/fastlane`, "Private over Nym" section)

The staging copy of the web app has a **Private over Nym** section on `/fastlane`. It shows live routing status, the mixnet vs clearnet flow table, the fail-closed guards, the recorded IP-echo comparison, the latency table, the testnet proof links, and the full routing report. The **"Run private RPC check over Nym"** button calls `POST /api/fastlane/nym/check`, which opens a server-side Nym tunnel, runs the IP bypass check, and reads the BSC testnet block number, `PQFastLaneVault.frozen()` and the opBNB testnet block number through the mixnet. The endpoint is rate limited (4 checks per visitor per 10 minutes, 20 globally per 10 minutes) and fails closed.

Live run from the page (2026-12-31 22:37 UTC+3): server IP `104.28.244.151` → Nym exit IP `185.246.188.219`; BSC block 151742016 read in 833 ms over Nym (33 ms direct); vault "not frozen" in 693 ms (16 ms direct); opBNB block 239746115 in 543 ms (71 ms direct).

**Website scope:** On this website, normal website swaps and Flap buys do not use Nym. Only the private RPC check sends its reads through Nym. The routing inventory below describes the separate Nym prototype, which also demonstrated a post-quantum vault swap and receipt anchoring over Nym.

Honest note: the browser talks to this website normally. The server makes the outbound RPC reads through Nym. A browser-side mixnet client is future work.
