# PQ Sealed Launch

**Zama FHE encrypted Flap Pool Launch (`lf-v1` + `pl-v1`) with BEP-736 ML-DSA-65 post-quantum creator treasury and Silent Duress Freeze.**

Built for the **BNB Privacy Hackathon — Flap Track**.

---

## Architecture

```
Creator ── Portal.newLauncher(PQSealedLauncherFactory, cfg) ──> PQSealedLauncher (lf-v1 beacon proxy)
                                                                  │ locks ...7777 salt on Flap Portal
Contributors ── wrap USD -> cUSD ── confidentialTransferAndCall ──> PQSealedLauncher (Zama FHE)
                                                                  │ encrypted per-wallet cap + total
                                                                  │ closeRaise(): encrypted min check
                                                                  │   fail  -> publishes 0; real total stays sealed
                                                                  │   pass  -> KMS unwrap -> launchTaxTokenV2
                                                                  ▼
                                   Flap Direct Launch Portal ── newVault ──> PQSealedVaultFactory (pl-v1, paired)
                                                                  │ deploys PQSealedVault (beacon proxy)
                                                                  │ docks 50% reserved supply in TokenDockRouter
Trading tax ── VAULT slot (80%) ──> PQSealedVault ── wrap to cUSD ──┬── Encrypted pro-rata contributor rewards
                                                                    └── Creator treasury (M-of-N BEP-736 ML-DSA-65 + Silent Duress Freeze)
```

### Contracts (`contracts/`)

| Contract | Spec / Role | Runtime Size (EIP-170 limit: 24,576 B) |
| --- | --- | --- |
| `PQSealedLauncherFactory.sol` | `lf-v1` paired launcher factory (`UpgradeableBeacon`, Guardian-only upgrade) | 6,263 B |
| `PQSealedLauncher.sol` | Zama FHE encrypted raise, per-wallet cap, pro-rata settlement, timeout escape hatch, private allocation proofs, real Flap Portal launch | 16,311 B |
| `PQSealedVaultFactory.sol` | `pl-v1` paired vault factory (accepts only our `PQSealedLauncherFactory` launches) | 8,482 B |
| `PQSealedVault.sol` | Token Dock reserve custody, encrypted contributor tax rewards, M-of-N BEP-736 (`0x71` ML-DSA-65) creator treasury, Silent Duress Freeze | 15,271 B |
| `ConfidentialUSD.sol` | ERC-7984-style confidential wrapper over Flap Test USD with KMS unwrap & 1h timeout escape hatch | 6,456 B |
| `PQVerify.sol` | BEP-736 `0x71` ML-DSA-65 verification library (1,952 B PK, 3,309 B sig) | library |
| `contracts/flap/` | Official Flap Pool Launch base contracts & interfaces (copied unchanged) | — |

### Privacy Model ("Who Sees What")

| Data | Public / On-chain | Contributor | Chosen Verifier | PQ Treasury Members |
| --- | --- | --- | --- | --- |
| Wrap amount (USD -> cUSD) | Visible (ERC-20 transfer) | Visible | Visible | Visible |
| Individual contribution & excess | Encrypted (`euint64`) | Decryptable | Hidden | Hidden |
| Total raised (if raise fails) | **Sealed forever** (only `0` published) | Hidden | Hidden | Hidden |
| Total accepted (if raise succeeds) | Revealed via KMS to fund LP | Visible | Visible | Visible |
| Allocation proof (`>= threshold`) | Encrypted (`ebool`) | Decryptable | Decryptable | Hidden |
| Contributor tax reward claims | Encrypted (`euint64` cUSD) | Decryptable | Hidden | Hidden |
| Duress bit, duress alert, freeze state | **Indistinguishable** (same selector, calldata length, log count) | Hidden | Hidden | Decryptable (view keys) |

### Zama FHE HCU Budget (Limits: 20M total / 5M depth)

| Operation | FHE Ops | Est. HCU |
| --- | --- | --- |
| `contribute` (`confidentialTransferAndCall`) | 12 | ~795,000 |
| `closeRaise` | 8 | ~560,000 |
| `claimEncryptedReward` | 13 | ~1,340,000 |
| `executeWithdrawal` (2-of-3 duress) | 16 | ~675,000 |

---

## Live BSC Testnet Deployment (Chain ID 97)

All 5 contracts are deployed on **BNB Smart Chain Testnet** and verified with **exact match on Sourcify**:

| Contract | Address | Sourcify (Exact Match) | Deploy Tx |
| --- | --- | --- | --- |
| `ConfidentialUSD` (cUSD) | `0x0907D8983f41D099A517f5B2749e9e388707EDE7` | [Verify](https://repo.sourcify.dev/97/0x0907D8983f41D099A517f5B2749e9e388707EDE7) | [Tx](https://testnet.bscscan.com/tx/0x9c7e79997000385568b7e62bde09adb78248438668ebf6e78d957674c7e69343) |
| `PQSealedLauncherFactory` (`lf-v1`) | `0x65CAAf3758bB63da9186afd3600f6880c6243C10` | [Verify](https://repo.sourcify.dev/97/0x65CAAf3758bB63da9186afd3600f6880c6243C10) | [Tx](https://testnet.bscscan.com/tx/0x6037779ec8e76b7a2d625bb988981712299377f4154b57eb6cc83ca683e2c308) |
| `PQSealedLauncher` (Impl) | `0x1D01b95076906A764729c7233E974C87019f15A6` | [Verify](https://repo.sourcify.dev/97/0x1D01b95076906A764729c7233E974C87019f15A6) | via LauncherFactory |
| `PQSealedVaultFactory` (`pl-v1`) | `0x08E91EBb793e169f5f41A30a152d4cFd27D12FE7` | [Verify](https://repo.sourcify.dev/97/0x08E91EBb793e169f5f41A30a152d4cFd27D12FE7) | [Tx](https://testnet.bscscan.com/tx/0xd3c796823991226d1b0734b2e9d93871835d1c607a47f16c6202dbbc8abdb523) |
| `PQSealedVault` (Impl) | `0xd42c582e69c98Fd1c67d098e0124ba8355b53adc` | [Verify](https://repo.sourcify.dev/97/0xd42c582e69c98Fd1c67d098e0124ba8355b53adc) | via VaultFactory |

### Live BSC Testnet E2E Transactions (Real Flap Portal + Zama FHEVM)

- **`Portal.newLauncher`** (locks `...7777` salt for `0xAF46fbbC62B88EA48752f4B6d6Cd775B2B747777`, deploys `PQSealedLauncher` proxy `0xDB628BA4eb7859211D46308b4dbd76e31DF14c69`): [`0x44d874...3aac`](https://testnet.bscscan.com/tx/0x44d874287ad4f25071bb2a9fcfbcb373aaebb2ce729254e09b3ff738d5cb3aac)
- **`FlapTestUSD.mint(500)`**: [`0x33962d...51c2`](https://testnet.bscscan.com/tx/0x33962dbccc6f39d5545a6b7150bc46c95a5648f2ee5094b4a2842e60d34d51c2)
- **`ConfidentialUSD.wrap(500)`** (mints live Zama FHE `euint64` handle on chain 97): [`0x9cfc43...9ef9`](https://testnet.bscscan.com/tx/0x9cfc43cc0c05d317800ab9fb8a911e7023d388441411f23d24d60bd4a1fa9ef9)
- **`ConfidentialUSD.setOperator`** (authorizes live launcher proxy): [`0x7e2c0e...0354`](https://testnet.bscscan.com/tx/0x7e2c0eb17d56d9dfd65d2efce4ebd1d7a050786dd3898de4abff0355e45b0354)
- *Note:* Client-side Zama KMS input-proof contribution, async KMS public decryption unwrap, full `...7777` token launch + `TokenDockRouter` lock, and BEP-736 `0x71` ML-DSA-65 normal vs Silent Duress Freeze are verified end-to-end in the live BSC Testnet fork test (`test/PQSealedLaunch.fork.t.sol`) and real `@noble/post-quantum` EVM test (`test/mldsa-e2e.test.mjs`).

---

## Development & Tests

```bash
# Compile & check EIP-170 runtime byte sizes
forge build --sizes

# Run Foundry unit & integration tests (11 tests)
forge test -vv

# Run live BSC Testnet fork test against real Flap Portal (0x00004210...0000)
BSC_TESTNET_RPC_URL=https://data-seed-prebsc-1-s1.bnbchain.org:8545 forge test --match-path test/PQSealedLaunch.fork.t.sol -vv

# Run real cryptographic ML-DSA-65 (1952B PK, 3309B sig) E2E tests on @ethereumjs/evm
node --test test/mldsa-e2e.test.mjs
```

## License

MIT
