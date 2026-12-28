import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseProvider, injected, selectedSigner } from './onchain/signer.ts';

const ME = '0x6641584693250DC176756ee0c824F44c976Ca2BD';
const OTHER = '0x844ABF9b1DBa2cdb6Bbd24AAD2ebd8bBb73979d2';
function wallet(accounts: string[]) {
  const asked: string[] = [];
  return {
    asked,
    request: async ({ method }: { method: string }) => {
      asked.push(method);
      return method === 'eth_chainId' ? '0x61' : method === 'eth_requestAccounts' || method === 'eth_accounts' ? accounts : null;
    },
  };
}

test('without a selected EVM wallet nothing is asked of window.ethereum', async () => {
  const browser = wallet([ME]);
  Object.assign(globalThis, { window: { ethereum: browser } });
  chooseProvider(null);
  await assert.rejects(selectedSigner(), /NO_WALLET/);
  assert.deepEqual(browser.asked, []);
  // The other tools still use the browser's default.
  assert.equal(injected(), browser);
});

test('signs with the selected wallet and account only', async () => {
  const browser = wallet([OTHER]);
  const picked = wallet([ME]);
  Object.assign(globalThis, { window: { ethereum: browser } });
  chooseProvider(picked, ME);
  assert.equal(await (await selectedSigner()).getAddress(), ME);
  assert.deepEqual(browser.asked, []);
  chooseProvider(wallet([OTHER, ME]), ME);
  await assert.rejects(selectedSigner(), /OTHER_ACCOUNT/);
});

test('a disconnect while the wallet is asking stops the transaction', async () => {
  const picked = wallet([ME]);
  const slow = { request: async (a: { method: string }) => { if (a.method === 'eth_chainId') chooseProvider(null); return picked.request(a); } };
  chooseProvider(slow, ME);
  await assert.rejects(selectedSigner(), /NO_WALLET/);
});
