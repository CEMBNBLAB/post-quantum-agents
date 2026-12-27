import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keystore, STORE_KEY, type StorageLike } from './keystore-core.ts';

const memory = (initial: Record<string, string> = {}): StorageLike & { map: Map<string, string> } => {
  const map = new Map(Object.entries(initial));
  return {
    map,
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
};
const SEED = 'ab'.repeat(32);
const PASS = 'correct horse battery';
// Few iterations: these tests are about behaviour, not about slowing an attacker down.
const open = (storage: StorageLike) => new Keystore(storage, 1000);

test('plaintext keys move into the encrypted record and are removed', async () => {
  const storage = memory({ 'pqa-mua-seed': SEED, 'pqa-mua-seed-c1': 'cd'.repeat(32), 'pqa-bsc-agent': '{"v":1}', other: 'stays' });
  const store = open(storage);
  assert.ok(store.hasLegacy());
  await store.create(PASS);
  assert.deepEqual([...storage.map.keys()].sort(), ['other', STORE_KEY]);
  assert.ok(!storage.map.get(STORE_KEY)!.includes(SEED));
  assert.equal(store.get('mua'), SEED);
  assert.equal(store.get('agent'), '{"v":1}');
  assert.equal(store.get('mua:c1'), 'cd'.repeat(32));
});

test('locking hides secrets and only the passphrase brings them back', async () => {
  const storage = memory();
  const store = open(storage);
  await assert.rejects(store.create('short'));
  await store.create(PASS);
  await store.set('mua', SEED);
  store.lock();
  assert.equal(store.get('mua'), null);
  assert.equal(store.status(), 'locked');
  await assert.rejects(store.unlock('wrong passphrase'));
  await assert.rejects(store.set('mua', 'x'));
  await store.unlock(PASS);
  assert.equal(store.get('mua'), SEED);
});

test('a backup restores on another device and never silently replaces a key', async () => {
  const first = open(memory());
  await first.create(PASS);
  await first.set('mua', SEED);
  const file = first.export();

  const fresh = open(memory());
  await assert.rejects(fresh.import(file, 'wrong passphrase'));
  assert.equal(fresh.status(), 'none');
  assert.deepEqual(await fresh.import(file, PASS), []);
  assert.equal(fresh.get('mua'), SEED);

  const used = open(memory());
  await used.create('another passphrase');
  await used.set('mua', 'ee'.repeat(32));
  assert.deepEqual(await used.import(file, PASS), ['mua']);
  assert.equal(used.get('mua'), 'ee'.repeat(32));
  await used.import(file, PASS, true);
  assert.equal(used.get('mua'), SEED);
});
