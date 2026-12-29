# @qpagents/sdk

PQ Safe Wallet discovery, ML-DSA-65 and SLH-DSA verification, and the v6 cold-key and circuit-breaker helpers for BNB Chain. ESM with type declarations. MIT.

> **Status:** packaged for npm but **not published** to npm. PQ Safe Wallet and the launchpad run on **BSC Testnet (97) only**. Nothing is audited. Do not use real funds.

Node.js 20.19 or later, or a modern bundler. `viem` and `@wagmi/core` are optional peer dependencies; the SDK itself does not import viem, and only `@qpagents/sdk/wagmi` imports `@wagmi/core`. The examples below use viem. Until the package is on npm, use it from this repository (`pnpm --filter @qpagents/sdk build`).

## Exports

| From | What |
| --- | --- |
| Discovery | `requestProvider`, `findProvider`, `onAnnounce`, `pqSafeTarget`, `PQ_SAFE_RDNS` |
| ML-DSA-65 | `verifyMlDsa65`, `encodeMlDsa65PrecompileInput`, `isPrecompileSuccess` |
| SLH-DSA-SHA2-128s | `verifySlhDsaSha2_128s`, `encodeSlhDsa128sPrecompileInput` |
| Chains | `bscTestnet`, `bsc`, `opBnbTestnet`, `opBnb`, `BNB_NETWORKS`, `getBnbNetwork`, `probePqPrecompile` |
| v6 digests | `unfreezeDigest`, `requestUnfreezeDigest`, `cancelUnfreezeDigest`, `slhRotateKeyDigest`, `slhMaxStrikesDigest`, `slhRecoverOwnerDigest`, `sessionAgentDigest` |
| Breaker | `readBreakerStatus`, `VIOLATION_NAMES`, `VIOLATION_CODES`, `decodeViolationCode`, `INITIAL_V6_CODE_HASH` |
| `@qpagents/sdk/wagmi` | `pqSafeWallet` |

## Discover and connect

```ts
import { createWalletClient, custom } from 'viem';
import { bscTestnet, requestProvider } from '@qpagents/sdk';

const provider = await requestProvider(); // PQ Safe Wallet by EIP-6963 (rdns fun.pqagents.wallet), or null
if (provider) {
  const wallet = createWalletClient({ chain: bscTestnet, transport: custom(provider) });
  const [account] = await wallet.requestAddresses();
}
```

With wagmi:

```ts
import { createConfig, http } from '@wagmi/core';
import { bscTestnet } from '@qpagents/sdk';
import { pqSafeWallet } from '@qpagents/sdk/wagmi';

const config = createConfig({ chains: [bscTestnet], connectors: [pqSafeWallet()], transports: { 97: http() } });
```

Through this provider, PQ Safe Wallet sends tBNB and BEP-20 transfers only: no `personal_sign`, typed data, approvals or arbitrary calls. Any script in a page can announce any rdns, so discovery does not authenticate a wallet.

## Verify signatures and probe a chain

```ts
import { createPublicClient, http } from 'viem';
import { bscTestnet, encodeMlDsa65PrecompileInput, probePqPrecompile, verifyMlDsa65 } from '@qpagents/sdk';

export async function check(publicKey: Uint8Array, message32: Uint8Array, signature: Uint8Array) {
  const valid = verifyMlDsa65(publicKey, message32, signature); // off chain; false for any wrong length
  const data = encodeMlDsa65PrecompileInput(publicKey, message32, signature); // calldata for 0x71
  const client = createPublicClient({ chain: bscTestnet, transport: http() });
  const { supported } = await probePqPrecompile(client, bscTestnet.id);
  return { valid, data, supported };
}
```

| Precompile | Address | Gas | Input |
| --- | --- | --- | --- |
| ML-DSA-65 (FIPS 204) | `0x71` | 9,000 | public key (1952) ‖ message (32) ‖ signature (3309) |
| SLH-DSA-SHA2-128s (FIPS 205) | `0x72` | 30,000 | public key (32) ‖ message (32) ‖ signature (7856) |

Both are "pure" signatures with an empty context over exactly 32 bytes. Output is 32 bytes, `1` for valid. Where there is no precompile the call *succeeds* with empty output, so on chain check the value, not just success. `BNB_NETWORKS` is a snapshot (27 December 2026): BSC testnet active, BSC mainnet pending, opBNB unavailable. Probe before relying on it; the probe trusts the RPC it is given.

## PQ Safe Wallet v6: cold key and Auto-Freeze breaker

The SDK reads status and builds the 32-byte digests. It does not deploy wallets or send transactions. Anyone holding gas may relay a signed call; the signature is what authorises it. Wallets deployed earlier keep their older code and rules, so check `status` and compare the runtime before trusting an address.

Common setup for the examples:

```ts
// setup.ts
import { createPublicClient, createWalletClient, http, parseAbi, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from '@qpagents/sdk';

export const client = createPublicClient({ chain: bscTestnet, transport: http() });
/** Any testnet account with a little tBNB. It only pays gas. */
export const relayer = createWalletClient({ account: privateKeyToAccount(process.env.GAS_KEY as Hex), chain: bscTestnet, transport: http() });
export const abi = parseAbi([
  'function unfreezeVault(uint8 scheme, bytes publicKey, bytes signature, uint256 deadline)',
  'function requestUnfreeze(bytes publicKey, bytes signature, uint256 deadline)',
  'function executeUnfreeze()',
  'function cancelUnfreeze(bytes slhPublicKey, bytes signature, uint256 deadline)',
  'function rotateSlhDsaKey(bytes currentSlhPublicKey, bytes signature, bytes32 newKey, uint256 deadline)',
  'function setMaxStrikesWithSlh(bytes slhPublicKey, bytes signature, uint256 newMaxStrikes, uint256 deadline)',
  'function recoverOwnerKeyWithSlh(bytes slhPublicKey, bytes signature, bytes32 newOwnerKeyHash, uint256 deadline)',
  'function executeAsAgentChecked(bytes publicKey, bytes signature, address target, uint256 value, uint256 deadline) returns (bool executed, bytes32 violationCode)',
  'function agentNonces(bytes32) view returns (uint256)',
  'event AgentPaid(bytes32 indexed agentKeyHash, uint256 indexed agentNonce, address indexed target, uint256 value)',
  'event PolicyViolationRecorded(bytes32 indexed agentKeyHash, bytes32 indexed reason, uint256 strikeCount, uint256 maxStrikes)',
]);
export const inTenMinutes = () => BigInt(Math.floor(Date.now() / 1000) + 600);
```

### Status

```ts
import { readBreakerStatus } from '@qpagents/sdk';
import { client } from './setup.ts';

export async function status(account: `0x${string}`) {
  const s = await readBreakerStatus(client, account); // null before v6
  if (s?.initial) console.log('first v6 build: the owner key alone controls the cold key and unfreezing');
  return s; // frozen, strikeCount, maxStrikes, slhDsaPublicKey, unfreezeReadyAt, ...
}
```

### The 0x72 cold key: unfreeze, rotate, breaker limit, recover

`setSlhDsaKey(publicKey)` is a self-call the owner signs through `execute`. **On the current v6 it can be set once**; a mistyped key cannot be fixed with the owner key, so sign a test message with it first. Create the key with `slh_dsa_sha2_128s.keygen()` from `@noble/post-quantum/slh-dsa.js` and keep the secret key offline.

```ts
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { bytesToHex, hexToBytes, type Hex } from 'viem';
import { readBreakerStatus, slhMaxStrikesDigest, slhRecoverOwnerDigest, slhRotateKeyDigest, unfreezeDigest, verifySlhDsaSha2_128s } from '@qpagents/sdk';
import { abi, client, inTenMinutes, relayer } from './setup.ts';

export async function coldKeyActions(account: Hex, cold: { publicKey: Uint8Array; secretKey: Uint8Array }, newKeyHash: Hex) {
  const publicKey = bytesToHex(cold.publicKey);
  const sign = (digest: Hex) => {
    const signature = slh_dsa_sha2_128s.sign(hexToBytes(digest), cold.secretKey);
    if (!verifySlhDsaSha2_128s(cold.publicKey, digest, signature)) throw new Error('bad signature');
    return bytesToHex(signature);
  };
  // Every accepted cold-key call moves recoveryNonce, so read it again before each one.
  const context = async () => ({ account, chainId: 97, recoveryNonce: (await readBreakerStatus(client, account))!.recoveryNonce, deadline: inTenMinutes() });
  const send = async (functionName: 'unfreezeVault' | 'rotateSlhDsaKey' | 'setMaxStrikesWithSlh' | 'recoverOwnerKeyWithSlh', args: readonly unknown[]) => {
    const hash = await relayer.writeContract({ address: account, abi, functionName, args: args as never });
    await client.waitForTransactionReceipt({ hash });
  };

  // Use the ones you need. unfreezeVault reverts when there is no freeze or strike to clear.
  let c = await context();
  await send('unfreezeVault', [0x72, publicKey, sign(unfreezeDigest({ ...c, scheme: 0x72 })), c.deadline]);

  c = await context();
  await send('setMaxStrikesWithSlh', [publicKey, sign(slhMaxStrikesDigest({ ...c, maxStrikes: 5n })), 5n, c.deadline]);

  c = await context();
  await send('recoverOwnerKeyWithSlh', [publicKey, sign(slhRecoverOwnerDigest({ ...c, newOwnerKeyHash: newKeyHash })), newKeyHash, c.deadline]);

  c = await context();
  const next = slh_dsa_sha2_128s.keygen(); // store next.secretKey offline before sending
  const newKey = bytesToHex(next.publicKey);
  await send('rotateSlhDsaKey', [publicKey, sign(slhRotateKeyDigest({ ...c, newKey })), newKey, c.deadline]);
  return next;
}
```

Without a cold key, the owner unfreezes at once: `unfreezeVault(0x71, ...)` with an ML-DSA-65 signature over `unfreezeDigest({ ..., scheme: 0x71 })`.

### Timelocked owner unfreeze with cold-key veto

With a cold key set, the owner key can only **request** an unfreeze while the wallet is frozen. It runs after the wallet's waiting period (one day if none was set) unless the cold key cancels.

```ts
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';
import { bytesToHex, hexToBytes, type Hex } from 'viem';
import { cancelUnfreezeDigest, readBreakerStatus, requestUnfreezeDigest } from '@qpagents/sdk';
import { abi, client, inTenMinutes, relayer } from './setup.ts';

export async function request(account: Hex, owner: { publicKey: Uint8Array; secretKey: Uint8Array }) {
  const s = (await readBreakerStatus(client, account))!;
  const deadline = inTenMinutes();
  const digest = requestUnfreezeDigest({ account, chainId: 97, recoveryNonce: s.recoveryNonce, requestNonce: s.unfreezeRequestNonce, deadline });
  const signature = bytesToHex(ml_dsa65.sign(hexToBytes(digest), owner.secretKey));
  return relayer.writeContract({ address: account, abi, functionName: 'requestUnfreeze', args: [bytesToHex(owner.publicKey), signature, deadline] });
}

export async function veto(account: Hex, cold: { publicKey: Uint8Array; secretKey: Uint8Array }) {
  const s = (await readBreakerStatus(client, account))!;
  const deadline = inTenMinutes();
  const digest = cancelUnfreezeDigest({ account, chainId: 97, recoveryNonce: s.recoveryNonce, deadline });
  const signature = bytesToHex(slh_dsa_sha2_128s.sign(hexToBytes(digest), cold.secretKey));
  return relayer.writeContract({ address: account, abi, functionName: 'cancelUnfreeze', args: [bytesToHex(cold.publicKey), signature, deadline] });
}

/** After the waiting period (status.unfreezeReadyAt), anyone may finish it. */
export const finish = (account: Hex) => relayer.writeContract({ address: account, abi, functionName: 'executeUnfreeze' });
```

Nothing alerts you to a request: a thief of the owner key gets through a freeze if the cold key does not cancel in time. A thief who has the owner key **before** any cold key is set can set their own, permanently.

### Agent payments and violations

`executeAsAgentChecked` **succeeds without paying** when an active agent breaks the rules: it records a strike and, at `maxStrikes`, freezes the wallet. A successful transaction is therefore not proof of payment; look for `AgentPaid`. Revoked or expired agents are refused and never add a strike. `executeAsAgent` reverts and records nothing.

```ts
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { bytesToHex, hexToBytes, keccak256, parseEventLogs, type Hex } from 'viem';
import { decodeViolationCode, sessionAgentDigest } from '@qpagents/sdk';
import { abi, client, inTenMinutes, relayer } from './setup.ts';

export async function agentPay(account: Hex, agent: { publicKey: Uint8Array; secretKey: Uint8Array }, target: Hex, value: bigint) {
  const agentKeyHash = keccak256(agent.publicKey);
  const agentNonce = await client.readContract({ address: account, abi, functionName: 'agentNonces', args: [agentKeyHash] });
  const deadline = inTenMinutes();
  const digest = sessionAgentDigest({ account, chainId: 97, agentKeyHash, agentNonce, target, value, deadline });
  const args = [bytesToHex(agent.publicKey), bytesToHex(ml_dsa65.sign(hexToBytes(digest), agent.secretKey)), target, value, deadline] as const;

  const { result: [executed, code] } = await client.simulateContract({ account: relayer.account, address: account, abi, functionName: 'executeAsAgentChecked', args });
  if (!executed) return { paid: false, violation: decodeViolationCode(code) }; // not sent, so no strike is recorded

  const hash = await relayer.writeContract({ address: account, abi, functionName: 'executeAsAgentChecked', args });
  const { logs } = await client.waitForTransactionReceipt({ hash });
  const events = parseEventLogs({ abi, logs }).filter((e) => e.address.toLowerCase() === account.toLowerCase());
  const breach = events.find((e) => e.eventName === 'PolicyViolationRecorded');
  return { paid: events.some((e) => e.eventName === 'AgentPaid'), violation: breach ? decodeViolationCode(breach.args.reason) : null };
}
```

`violation` is one of `TARGET_NOT_ALLOWED`, `OVER_LIMIT`, `OVER_PERIOD_LIMIT`, `TOO_MANY_PAYMENTS`, and on v7 also `TOKEN_NOT_ALLOWED`, `CALL_NOT_ALLOWED`, `APPROVAL_NOT_ALLOWED`.

### The first v6 build

`status.initial` is true for wallets running the first v6 code (`INITIAL_V6_CODE_HASH`). There the owner key alone replaces or removes the cold key, loosens the breaker and unfreezes at once, and there are no `requestUnfreeze`, `rotateSlhDsaKey` or `setMaxStrikesWithSlh` functions.

## Agent Wallet

Create wallets, grant session agents, sign locally and call the developer API. **BSC testnet (97) only, unaudited.** These functions are in this repository and are not on npm yet.

| Module | Exports |
|---|---|
| `account-artifact` | `PQ_AGENT_ACCOUNT_V7_BYTECODE`, `PQ_AGENT_ACCOUNT_V7_RUNTIME_HASH`, `PQ_AGENT_ACCOUNT_V6_RUNTIME_HASH`, `ZERO_ADDRESS`, `ZERO_BYTES32`, `abiEncode`, `encodeDeployWalletData`, `encodeAddSessionAgent`, `encodeAddSessionAgentList`, `encodeRevokeSessionAgent`, `encodeSetMaxStrikes`, `encodeSetSlhDsaKey`, `encodeExecute`, `encodeExecuteTokenTransfer`, `encodeExecuteAsAgent`, `encodeExecuteAsAgentChecked`, `encodeUnfreezeVault`, `encodeRequestUnfreeze`, `encodeCancelRotate`, `encodeSetTokenLimits`, `encodeSetAgentTokenPolicy`, `encodeSetAgentCallPolicy`, `encodeExecuteTokenAsAgentChecked`, `encodeExecuteCallAsAgentChecked` |
| `wallet` | `generateMlDsa65KeyPair`, `generateSlhDsa128sKeyPair`, `publicKeyHash`, `signMlDsa65`, `signSlhDsaSha2_128s`, `actionDigest`, `tokenDigest`, `cancelRotateDigest`, `prepareWalletCreation`, `signOwnerPayment`, `signOwnerTokenTransfer`, `signGrantAgentSession`, `signRevokeAgentSession`, `signSetMaxStrikes`, `signAgentPayment`, `signUnfreezeVault`, `signRequestUnfreeze`, `signCancelRotate`, `readWalletState`, `readAgentSession`; v7: `agentTokenDigest`, `agentCallDigest`, `signSetTokenLimits`, `signSetAgentTokenPolicy`, `signSetAgentCallPolicy`, `signAgentTokenPayment`, `signAgentContractCall`, `readAgentTokenPolicy`, `readAgentCallPolicy` |
| `client` | `createAgentWalletClient`, `AgentWalletClient`, `AgentApiError`, `sendWithGasPayer` |

```ts
import { createAgentWalletClient, publicKeyHash, readAgentSession, signAgentPayment } from '@qpagents/sdk';

const api = createAgentWalletClient({ baseUrl: 'https://<site>/api', apiKey: process.env.PQA_API_KEY });
const session = await readAgentSession(rpc, wallet, publicKeyHash(agent.publicKey)); // rpc: viem client or EIP-1193
const payment = signAgentPayment({ account: wallet, keys: agent, agentNonce: session.agentNonce, target: shop, value });
const result = await api.relay(payment); // only the signature and public key are sent
if (result.violation) console.warn('Not paid, strike recorded:', result.violation);
```

- `signAgentPayment` uses `executeAsAgentChecked` by default: a mined transaction does not prove payment. Look for `AgentPaid`.
- Secret keys and seeds stay in your process. `relayPayload` never contains them and `relay` refuses payloads that do.
- Without an API, `sendWithGasPayer(signer, action)` sends the same signed call from your own funded account.
- Runnable offline example: `node examples/agent-wallet-quickstart.mjs` after `pnpm --filter @qpagents/sdk build`.

## v7: agent token payments and allowlisted contract calls

New wallets from `prepareWalletCreation` are v7. v6 wallets keep working and `readWalletState` reports `version: 6 | 7`; they have no token or call functions. v7 is in this repository only: the website, API and SDK must be released together before a hosted relayer recognises it.

```ts
import {
  publicKeyHash, signAgentContractCall, signAgentTokenPayment, signSetAgentCallPolicy, signSetAgentTokenPolicy, signSetTokenLimits,
} from '@qpagents/sdk';

const agentKeyHash = publicKeyHash(agent.publicKey); // already granted with signGrantAgentSession

// Owner, one signature and one nonce each. The wallet's own token limit is required as well as the agent's.
signSetTokenLimits({ account: wallet, keys: owner, nonce: 1, token: usdt, limit: 100n * unit, periodLimit: 500n * unit });
signSetAgentTokenPolicy({ account: wallet, keys: owner, nonce: 2, agentKeyHash, token: usdt, perTxLimit: 10n * unit, dailyLimit: 50n * unit });
signSetAgentCallPolicy({ account: wallet, keys: owner, nonce: 3, agentKeyHash, target: vault, selector: '0xb6b55f25', // deposit(uint256)
  approvalToken: usdt, maxApproval: 10n * unit });

// Agent.
const pay = signAgentTokenPayment({ account: wallet, keys: agent, agentNonce: 0, token: usdt, to: shop, amount: 5n * unit });
const deposit = signAgentContractCall({ account: wallet, keys: agent, agentNonce: 1, target: vault, data: depositCalldata, approvalAmount: 5n * unit });
await api.relay(pay); // or sendWithGasPayer(signer, pay)
```

- Both agent methods are checked: a breach is recorded as a strike and the transaction still succeeds. Look for `AgentTokenPaid` or `AgentCalled`.
- An approval is for exactly the signed amount, is set to zero again in the same transaction, and counts against the token caps in full even if less is pulled.
- A wallet with fixed recipients calls only contracts that are also allowed recipients.
- The first limit of a token applies at once only while the wallet holds none of it. Set it before funding, or wait for the delay and call `applyTokenLimits`.

### What a selector allowlist cannot check

The wallet checks the contract address, the 4-byte function selector, the BNB value and the approval. It **does not read the other arguments**. If `swap(..., recipient)` is allowed, a compromised agent can name any recipient and receive the output elsewhere; minimum output, beneficiary and token id are unchecked too. An allowed function can also act on assets the wallet already holds or has granted at that contract. `transfer`, `approve`, `transferFrom`, `increaseAllowance` and `permit` are refused, but other ways of moving assets (for example `burn`, ERC-777 `send`, NFT approvals) are not detected. Allow only contracts you have read, whose functions cannot redirect value, and keep the caps small.

## Develop

```bash
pnpm --filter @qpagents/sdk build        # clean build into dist/
pnpm --filter @qpagents/sdk typecheck
pnpm --filter @qpagents/sdk test         # includes a check of what `npm pack` would ship
```

Inside this repository the `qpagents-source` export condition resolves the TypeScript sources; installed packages use `dist`.
