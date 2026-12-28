import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PQ_RDNS, addAnnounced, fallbackWallets, firstAccount, ordered, safeIcon, safeName, shortAddress, validAddress, withFallbacks, type FoundWallet } from './wallet-discovery.ts';

const provider = () => ({ request: async () => [] });
const announce = (rdns: string, name: string, uuid = rdns, p: unknown = provider(), icon = '') => ({ info: { rdns, name, uuid, icon }, provider: p });

test('collects every announced wallet once and lists PQ Safe first', () => {
  let list: FoundWallet[] = [];
  list = addAnnounced(list, announce('io.metamask', 'MetaMask'));
  list = addAnnounced(list, announce('io.rabby', 'Rabby'));
  list = addAnnounced(list, announce(PQ_RDNS, 'PQ Safe Wallet'));
  list = addAnnounced(list, announce('io.metamask', 'Impostor', 'other'));
  list = addAnnounced(list, announce('com.copy', 'Copy', 'io.rabby'));
  assert.deepEqual(ordered(list).map((w) => w.name), ['PQ Safe Wallet', 'MetaMask', 'Rabby']);
  assert.equal(ordered(list)[0]!.pq, true);
  for (const bad of [null, {}, announce('bad rdns', 'x'), announce('a.b', 'x', 'u', {})]) assert.equal(addAnnounced(list, bad).length, 3);
});

test('falls back to window providers without listing one twice', () => {
  const p = provider();
  assert.deepEqual(fallbackWallets({ ethereum: p, binancew3w: { ethereum: p } }).map((w) => w.id), ['injected']);
  assert.deepEqual(fallbackWallets({ binancew3w: { ethereum: p } }).map((w) => w.id), ['binance']);
  assert.deepEqual(fallbackWallets({ ethereum: {} }), []);
});

test('a window wallet stays listed when only another wallet announces itself', () => {
  const injected = provider();
  const binance = provider();
  const fallbacks = fallbackWallets({ ethereum: injected, binancew3w: { ethereum: binance } });
  const pq = addAnnounced([], announce(PQ_RDNS, 'PQ Safe Wallet'));
  assert.deepEqual(ordered(withFallbacks(pq, fallbacks)).map((w) => w.id), [`eip6963:${PQ_RDNS}`, 'binance', 'injected']);
  // The same object announced and on window is listed once.
  const both = addAnnounced(pq, announce('io.metamask', 'MetaMask', 'm', injected));
  assert.deepEqual(withFallbacks(both, fallbacks).map((w) => w.id), [`eip6963:${PQ_RDNS}`, 'eip6963:io.metamask', 'binance']);
  assert.deepEqual(withFallbacks([], fallbacks).map((w) => w.id), ['injected', 'binance']);
});

test('announced names and icons are treated as untrusted', () => {
  assert.equal(safeName('  Evil\u202eName  '), 'EvilName');
  assert.equal(safeName(5), 'Wallet');
  assert.equal(safeName('x'.repeat(100)).length, 40);
  assert.ok(safeIcon('data:image/png;base64,AAAA'));
  assert.ok(safeIcon('data:image/svg+xml,<svg/>'));
  for (const bad of ['https://evil.example/i.png', 'javascript:alert(1)', 'data:text/html,x', 'data:image/gif;base64,AA', `data:image/png;base64,${'A'.repeat(100_001)}`, 3]) assert.equal(safeIcon(bad), null);
});

test('addresses are checksummed or refused, and shortened for display', () => {
  const low = '0x6641584693250dc176756ee0c824f44c976ca2bd';
  assert.equal(validAddress(low), '0x6641584693250DC176756ee0c824F44c976Ca2BD');
  for (const bad of ['0x1234', low.replace('0x', ''), `${low}00`, '0x0000000000000000000000000000000000000000', '0x6641584693250DC176756ee0c824F44c976Ca2Bd', null, 7]) assert.equal(validAddress(bad), null);
  assert.equal(firstAccount([low]), validAddress(low));
  assert.equal(firstAccount('x'), null);
  assert.equal(shortAddress(validAddress(low)!), '0x6641…a2BD');
});
