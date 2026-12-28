import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect, createConfig, getConnectors, http } from '@wagmi/core';
import { bscTestnet } from '../src/index.ts';
import { pqSafeWallet } from '../src/wagmi.ts';

test('connects through wagmi to a provider that behaves like the extension', async () => {
  const account = '0x1111111111111111111111111111111111111111';
  const provider = {
    on() {}, removeListener() {},
    async request({ method }: { method: string }) {
      if (method === 'eth_chainId') return '0x61';
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [account];
      throw Object.assign(new Error('not supported'), { code: 4200 });
    },
  };
  const page = new EventTarget();
  const announce = () => page.dispatchEvent(new CustomEvent('eip6963:announceProvider', {
    detail: { info: { uuid: '1', name: 'PQ Safe Wallet', icon: 'data:,', rdns: 'fun.pqagents.wallet' }, provider },
  }));
  page.addEventListener('eip6963:requestProvider', announce);
  Object.assign(globalThis, { window: page });
  const config = createConfig({ chains: [bscTestnet], connectors: [pqSafeWallet()], transports: { 97: http() } });
  const result = await connect(config, { connector: config.connectors[0]! });
  assert.deepEqual(result, { accounts: [account], chainId: 97 });
  assert.equal(getConnectors(config).length, 1);
});
