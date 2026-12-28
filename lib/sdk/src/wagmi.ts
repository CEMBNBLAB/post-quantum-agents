// Optional wagmi entry: `import { pqSafeWallet } from '@qpagents/sdk/wagmi'`.
import { injected } from '@wagmi/core';
import { PQ_SAFE_RDNS, pqSafeTarget } from './discovery.ts';

/** wagmi's injected connector, pointed at PQ Safe Wallet. */
export function pqSafeWallet(): ReturnType<typeof injected> {
  const connector = injected({ target: pqSafeTarget(), shimDisconnect: true });
  // The rdns stops wagmi from listing the same wallet a second time from its own EIP-6963 discovery.
  return (config) => Object.assign(connector(config), { rdns: PQ_SAFE_RDNS });
}
