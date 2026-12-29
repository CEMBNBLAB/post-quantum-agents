// Every runtime bytecode this project has published, to tell what is deployed at an address.
export type ContractKind = 'account' | 'circle' | 'privateCircle' | 'launchpad';

export async function identify(code: string) {
  const [account, accountV6, accountV6Initial, accountV5, accountV4, accountV3, accountV2, accountV1, circle, circleV2, circleV1, priv, privV5, privV5Initial, privV4, privV3, privV1, privV2, launchpad, launchpadV1] = await Promise.all([
    import('./contract'), import('./contract-v6'), import('./contract-v6-initial'), import('./contract-v5'), import('./contract-v4'), import('./contract-v3'), import('./contract-v2'), import('./contract-v1'),
    import('./circle-contract'), import('./circle-contract-v2'), import('./circle-contract-v1'),
    import('./private-contract'), import('./private-contract-v5'), import('./private-contract-v5-initial'), import('./private-contract-v4'), import('./private-contract-v3'), import('./private-contract-v1'), import('./private-contract-v2'),
    import('./launchpad-contract'), import('./launchpad-contract-v1'),
  ]);
  const list: [string, ContractKind, number, string][] = [
    [launchpad.RUNTIME, 'launchpad', 2, 'PQLaunchpad v2'],
    [launchpadV1.RUNTIME_V1, 'launchpad', 1, 'PQLaunchpad v1'],
    [account.RUNTIME, 'account', 7, 'PQAgentAccount v7 (PQ Safe Wallet with agent token payments and allowlisted calls)'],
    [accountV6.RUNTIME_V6, 'account', 6, 'PQAgentAccount v6 (PQ Safe Wallet with SLH-DSA cold key and circuit breaker)'],
    [accountV6Initial.RUNTIME_V6_INITIAL, 'account', 6, 'PQAgentAccount v6 (initial, before cold-key lock)'],
    [accountV5.RUNTIME_V5, 'account', 5, 'PQAgentAccount v5 (PQ Safe Wallet with timelocked recipients)'],
    [accountV4.RUNTIME_V4, 'account', 4, 'PQAgentAccount v4 (PQ Safe Wallet with session agents)'],
    [accountV3.RUNTIME_V3, 'account', 3, 'PQAgentAccount v3 (PQ Safe Wallet)'],
    [accountV2.RUNTIME_V2, 'account', 2, 'PQAgentAccount v2 (PQ Safe Wallet)'],
    [accountV1.RUNTIME_V1, 'account', 1, 'PQAgentAccount v1'],
    [circle.RUNTIME, 'circle', 3, 'PQAgentCircle v3'],
    [circleV2.RUNTIME_V2, 'circle', 2, 'PQAgentCircle v2'],
    [circleV1.RUNTIME_V1, 'circle', 1, 'PQAgentCircle v1'],
    [priv.RUNTIME, 'privateCircle', 6, 'PQAgentPrivateCircle v6 (silent duress approval, hidden voting weights, private proof of funding)'],
    [privV5.RUNTIME_V5, 'privateCircle', 5, 'PQAgentPrivateCircle v5 (encrypted spending limits and sealed counter-offers)'],
    [privV5Initial.RUNTIME_V5_INITIAL, 'privateCircle', 5, 'PQAgentPrivateCircle v5 (initial, before all-members limit guard)'],
    [privV4.RUNTIME_V4, 'privateCircle', 4, 'PQAgentPrivateCircle v4'],
    [privV3.RUNTIME_V3, 'privateCircle', 3, 'PQAgentPrivateCircle v3'],
    [privV2.RUNTIME_V2, 'privateCircle', 2, 'PQAgentPrivateCircle v2'],
    [privV1.RUNTIME_V1, 'privateCircle', 1, 'PQAgentPrivateCircle v1'],
  ];
  const found = list.find(([runtime]) => runtime === code);
  if (!found) return null;
  const [, kind, version, name] = found;
  const source = kind === 'launchpad' ? 'PQLaunchpad.sol' : kind === 'account' ? 'PQAgentAccount.sol' : kind === 'circle' ? 'PQAgentCircle.sol' : 'PQAgentPrivateCircle.sol';
  return { kind, version, name, source };
}
