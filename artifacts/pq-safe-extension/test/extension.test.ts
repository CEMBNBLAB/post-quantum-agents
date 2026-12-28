// The vault's compatibility with the website, what the provider accepts, and the published download.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { unzipSync } from 'fflate';
import { Interface } from 'ethers';
import { Keystore, type StorageLike } from '../../post-quantum-agents/src/lib/keystore-core.ts';
import { createVault, openVault, parseSealed, ITERATIONS } from '../src/vault.ts';
import { parseTransaction } from '../src/provider.ts';
import { LANGS, S } from '../src/i18n.ts';

const memory = (): StorageLike => {
  const map = new Map<string, string>();
  return { get length() { return map.size; }, key: (i) => [...map.keys()][i] ?? null, getItem: (k) => map.get(k) ?? null, setItem: (k, v) => { map.set(k, v); }, removeItem: (k) => { map.delete(k); } };
};
const PASS = 'correct horse battery';

test('vault and website keystore open each other’s backups', async () => {
  assert.equal(ITERATIONS, 600_000);
  const { sealed } = await createVault(PASS, { safe: '{"v":1}' });
  const web = new Keystore(memory());
  await web.import(JSON.stringify(sealed), PASS);
  assert.equal(web.get('safe'), '{"v":1}');

  const site = new Keystore(memory());
  await site.create(PASS);
  await site.set('safe', 'record');
  assert.equal((await openVault(parseSealed(site.export()), PASS)).secrets['safe'], 'record');
  await assert.rejects(openVault(sealed, 'wrong passphrase'));
  await assert.rejects(createVault('short'));
});

const me = '0x' + '11'.repeat(20);
const you = '0x' + '22'.repeat(20);
const erc20 = new Interface(['function transfer(address,uint256)', 'function approve(address,uint256)']);

test('the provider takes tBNB and BEP-20 transfers, and nothing else', () => {
  assert.equal(parseTransaction([{ from: me, to: you, value: '0x5' }], me).amount, 5n);
  const token = parseTransaction([{ to: me, data: erc20.encodeFunctionData('transfer', [you, 7n]) }], me);
  assert.deepEqual([token.token, token.recipient, token.amount], [true, you, 7n]);
  const refuse = (tx: object) => assert.throws(() => parseTransaction([tx], me));
  refuse({ to: me, data: erc20.encodeFunctionData('approve', [you, 7n]) });
  refuse({ to: me, data: erc20.encodeFunctionData('transfer', [you, 7n]), value: '0x1' });
  refuse({ to: me, data: erc20.encodeFunctionData('transfer', [you, 7n]) + '00' });
  refuse({ data: '0x6000' });
  refuse({ from: you, to: me, value: '0x1' });
});

test('every string exists in all three languages', () => {
  for (const [key, values] of Object.entries(S)) assert.ok(values.length === LANGS.length && values.every(Boolean), key);
});

test('the download matches its checksum, the app and the server', () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url));
  const zip = read('../../post-quantum-agents/public/downloads/pq-safe-extension.zip');
  const sha = createHash('sha256').update(zip).digest('hex');
  assert.equal(read('../../post-quantum-agents/public/downloads/pq-safe-extension.sha256').toString(), `${sha}  pq-safe-extension.zip\n`);
  assert.ok(read('../../post-quantum-agents/src/lib/extension-release.ts').toString().includes(sha));
  const files = unzipSync(zip);
  const manifest = JSON.parse(new TextDecoder().decode(files['pq-safe-extension/manifest.json']));
  assert.equal(manifest.manifest_version, 3);
  for (const file of ['background.js', 'content.js', 'inpage.js', 'popup.html', 'approve.html', 'icons/16.png', 'icons/48.png', 'icons/128.png']) assert.ok(files[`pq-safe-extension/${file}`], file);
  const id = [...createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32)].map((h) => String.fromCharCode(97 + parseInt(h, 16))).join('');
  assert.ok(read('../../api-server/src/lib/security.ts').toString().includes(`chrome-extension://${id}`));
});

test('pages reach the wallet only from the top frame of https or localhost', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  for (const script of manifest.content_scripts) {
    assert.deepEqual(script.matches, ['http://localhost/*', 'https://*/*']);
    assert.ok(!script.all_frames);
  }
  const source = (name: string) => readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8');
  assert.match(source('content'), /window !== window\.top/);
  assert.match(source('background'), /sender\.frameId !== 0/);
  assert.match(source('background'), /session\.setAccessLevel[^\n]*TRUSTED_CONTEXTS/);
  assert.match(source('background'), /alarms\.onAlarm/);
});
