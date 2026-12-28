# @qpagents/sdk

PQ Safe Wallet discovery and ML-DSA-65 verification helpers for BNB Chain. ESM, typed. **BSC Testnet only, unaudited, no real funds.** Not published to npm yet.

## Discover and connect

```ts
import { requestProvider } from '@qpagents/sdk';
const provider = await requestProvider(); // PQ Safe Wallet, or null
```

`requestProvider({ timeoutMs })`, `onAnnounce(callback)` and `findProvider()` use EIP-6963 with rdns `fun.pqagents.wallet`.

```ts
// viem
import { createWalletClient, custom } from 'viem';
const wallet = createWalletClient({ transport: custom(provider!) });
const [account] = await wallet.requestAddresses();

// wagmi (needs @wagmi/core; add it explicitly if your package manager does not hoist it)
import { createConfig, http } from '@wagmi/core';
import { bscTestnet } from '@qpagents/sdk';
import { pqSafeWallet } from '@qpagents/sdk/wagmi';
const config = createConfig({ chains: [bscTestnet], connectors: [pqSafeWallet()], transports: { 97: http() } });
```

Limits: PQ Safe Wallet is a contract wallet that sends tBNB and BEP-20 transfers. No `personal_sign`, typed data, approvals or arbitrary contract calls. Any script in a page can announce any rdns, so discovery does not authenticate a wallet.

## Verify ML-DSA-65

```ts
import { verifyMlDsa65, encodeMlDsa65PrecompileInput, probePqPrecompile, bscTestnet } from '@qpagents/sdk';

verifyMlDsa65(publicKey, messageHash32, signature); // off chain; false for any wrong length
const data = encodeMlDsa65PrecompileInput(publicKey, messageHash32, signature); // calldata for 0x71
const { supported } = await probePqPrecompile(client, bscTestnet.id); // viem client or EIP-1193 provider
```

ML-DSA-65 is FIPS 204 "pure" with an empty context. The message must already be 32 bytes; bind the chain ID, contract, nonce and expiry into it yourself.

| Precompile | Address | Gas | Input |
| --- | --- | --- | --- |
| ML-DSA-65 | `0x71` | 9,000 | public key (1952) ‖ message (32) ‖ signature (3309) |
| SLH-DSA-SHA2-128s | `0x72` | 30,000 | public key (32) ‖ message (32) ‖ signature (7856) |

Output is 32 bytes, `1` for valid. Where there is no precompile the call *succeeds* with empty output, so on chain always check the value:

```solidity
(bool ok, bytes memory out) = address(0x71).staticcall(abi.encodePacked(publicKey, digest, signature));
require(ok && publicKey.length == 1952 && signature.length == 3309 && out.length == 32 && abi.decode(out, (uint256)) == 1);
```

## PQ Safe Wallet v6: cold key and circuit breaker

v6 is not deployed by this package, and published wallets may still be v5.

```ts
import { readBreakerStatus, unfreezeDigest, slhRecoverOwnerDigest, verifySlhDsaSha2_128s } from '@qpagents/sdk';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';

const status = await readBreakerStatus(client, account); // null before v6
const cold = slh_dsa_sha2_128s.keygen(); // keep secretKey offline; publicKey (32 bytes) goes to setSlhDsaKey
const digest = unfreezeDigest({ account, chainId: 97, recoveryNonce: status!.recoveryNonce, scheme: 0x72, deadline });
// also: requestUnfreezeDigest, cancelUnfreezeDigest, slhRotateKeyDigest, slhMaxStrikesDigest
const signature = slh_dsa_sha2_128s.sign(fromHex(digest), cold.secretKey); // then anyone relays unfreezeVault
```

`status.initial` is true for the first v6 build (`INITIAL_V6_CODE_HASH`), where the owner key alone controls the cold key, the breaker and unfreezing, and there are no unfreeze requests. On the current v6 the owner key can set the cold key once; after that only the cold key replaces or removes it (`rotateSlhDsaKey`). With a cold key set, the owner key may only tighten `maxStrikes` and request an unfreeze, which runs after the wallet's waiting period unless the cold key cancels it; so a lost cold key does not lock funds, and a thief of the owner key gets through a freeze if nobody cancels in time. A thief who has the owner key before any cold key is set can set their own, permanently. Strikes are recorded only by `executeAsAgentChecked`, only for active agents; `executeAsAgent` reverts and records nothing.

`BNB_NETWORKS` is a snapshot (27 December 2026): BSC testnet active; BSC mainnet pending; opBNB unavailable. Probe before relying on it. The probe trusts the RPC it is given.

## Develop

`pnpm --filter @qpagents/sdk typecheck`, `test`, `build`. `pnpm pack` / `pnpm publish` use the built `dist` exports.
