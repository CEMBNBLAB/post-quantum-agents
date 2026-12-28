import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findProvider, onAnnounce, pqSafeTarget, requestProvider, PQ_SAFE_RDNS } from '../src/index.ts';

const provider = { request: async () => null };
const announce = (target: EventTarget, rdns: string, p: unknown = provider) =>
  target.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { uuid: '1', name: 'x', icon: '', rdns }, provider: p } }));
/** A page with an installed wallet, which answers each request synchronously. */
const wallet = (rdns = PQ_SAFE_RDNS) => {
  const target = new EventTarget();
  target.addEventListener('eip6963:requestProvider', () => announce(target, rdns));
  return target;
};

test('finds PQ Safe Wallet and nothing else', async () => {
  assert.equal(await requestProvider({ target: wallet() }), provider);
  assert.equal(findProvider({ target: wallet() }), provider);
  assert.equal(await requestProvider({ target: wallet('io.metamask'), timeoutMs: 10 }), null);
  assert.equal(findProvider({ target: new EventTarget() }), null);
});

test('waits for a wallet that announces late, and ignores malformed announcements', async () => {
  const target = new EventTarget();
  const found = requestProvider({ target, timeoutMs: 1000 });
  target.dispatchEvent(new CustomEvent('eip6963:announceProvider'));
  announce(target, PQ_SAFE_RDNS, {});
  announce(target, 'fun.pqagents.wallet.evil');
  setTimeout(() => announce(target, PQ_SAFE_RDNS), 5);
  assert.equal(await found, provider);
});

test('onAnnounce stops when asked, and without a window nothing happens', async () => {
  const target = new EventTarget();
  let calls = 0;
  const stop = onAnnounce(() => calls++, { target });
  announce(target, PQ_SAFE_RDNS);
  stop();
  announce(target, PQ_SAFE_RDNS);
  assert.equal(calls, 1);
  assert.equal(await requestProvider(), null);
  assert.equal(findProvider(), null);
});

test('reads the page window by default', async () => {
  const target = wallet();
  Object.assign(globalThis, { window: target });
  try {
    assert.equal(await requestProvider(), provider);
    assert.equal(pqSafeTarget().provider(), provider);
    assert.equal(pqSafeTarget().provider(new EventTarget()), undefined);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});
