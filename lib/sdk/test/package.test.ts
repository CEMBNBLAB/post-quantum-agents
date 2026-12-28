// What `npm pack` would ship: its file list, and whether those files alone work as @qpagents/sdk in plain Node and TypeScript.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as source from '../src/index.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const run = (cmd: string, args: string[], cwd = root) => execFileSync(cmd, args, { cwd, encoding: 'utf8' });
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

run('npm', ['run', 'build']);
// A dry run: no tarball is written and nothing is published.
const [packed] = JSON.parse(run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts']));
const files: string[] = packed.files.map((f: { path: string }) => f.path);

// A consumer that has only the packed files and the dependencies.
const consumer = mkdtempSync(join(tmpdir(), 'sdk-consumer-'));
after(() => rmSync(consumer, { recursive: true, force: true }));
const installed = join(consumer, 'node_modules/@qpagents/sdk');
for (const file of files) cpSync(join(root, file), join(installed, file), { recursive: true });
for (const name of ['@noble/hashes', '@noble/post-quantum', '@wagmi/core', 'viem']) {
  mkdirSync(dirname(join(consumer, 'node_modules', name)), { recursive: true });
  symlinkSync(join(root, 'node_modules', name), join(consumer, 'node_modules', name));
}
writeFileSync(join(consumer, 'package.json'), '{ "type": "module" }');

test('the tarball holds only dist, package.json, README.md and LICENSE', () => {
  for (const file of files) assert.match(file, /^(dist\/[\w-]+(\.d\.ts|\.js)|package\.json|README\.md|LICENSE)$/);
  for (const name of ['index', 'wagmi', 'breaker', 'chains', 'discovery', 'verify']) {
    for (const file of [`dist/${name}.js`, `dist/${name}.d.ts`]) assert.ok(files.includes(file), file);
  }
  for (const file of ['package.json', 'README.md', 'LICENSE']) assert.ok(files.includes(file), file);
  assert.equal(readFileSync(join(root, 'LICENSE'), 'utf8'), readFileSync(join(root, '../../LICENSE'), 'utf8'));
});

test('the manifest needs no workspace and points at dist', () => {
  assert.doesNotMatch(JSON.stringify(manifest), /workspace:|catalog:/);
  assert.equal(manifest.license, 'MIT');
  for (const entry of Object.values<Record<string, string>>(manifest.publishConfig.exports)) {
    for (const target of Object.values(entry)) assert.ok(files.includes(target.slice(2)), target);
  }
});

test('the built package imports in Node, with every export of the sources', () => {
  const script = `
    const sdk = await import('@qpagents/sdk');
    const wagmi = await import('@qpagents/sdk/wagmi');
    console.log(JSON.stringify({ root: Object.keys(sdk), wagmi: Object.keys(wagmi), code: sdk.INITIAL_V6_CODE_HASH, at: import.meta.resolve('@qpagents/sdk') }));
  `;
  const built = JSON.parse(run(process.execPath, ['--input-type=module', '-e', script], consumer));
  assert.match(built.at, /sdk-consumer-.*\/dist\/index\.js$/);
  assert.deepEqual(built.root.sort(), Object.keys(source).sort());
  assert.deepEqual(built.wagmi, ['pqSafeWallet']);
  assert.equal(built.code, source.INITIAL_V6_CODE_HASH);
  for (const name of [
    'verifySlhDsaSha2_128s', 'encodeSlhDsa128sPrecompileInput', 'unfreezeDigest', 'requestUnfreezeDigest', 'cancelUnfreezeDigest', 'slhRotateKeyDigest',
    'slhMaxStrikesDigest', 'slhRecoverOwnerDigest', 'sessionAgentDigest', 'readBreakerStatus', 'VIOLATION_CODES', 'decodeViolationCode', 'INITIAL_V6_CODE_HASH',
    'requestProvider', 'onAnnounce', 'findProvider', 'verifyMlDsa65', 'encodeMlDsa65PrecompileInput', 'probePqPrecompile', 'bscTestnet', 'BNB_NETWORKS',
  ]) assert.ok(built.root.includes(name), name);
});

test('the shipped types resolve for a strict NodeNext consumer', () => {
  writeFileSync(join(consumer, 'main.ts'), `
    import { sessionAgentDigest, verifyMlDsa65, type BreakerStatus } from '@qpagents/sdk';
    import { pqSafeWallet } from '@qpagents/sdk/wagmi';
    // @ts-expect-error the types must not collapse to any
    verifyMlDsa65(1, 2, 3);
    // @ts-expect-error nor the digest helpers
    sessionAgentDigest({});
    export const connector = pqSafeWallet();
    export type Status = BreakerStatus;
  `);
  const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
  run(process.execPath, [tsc, '--noEmit', '--strict', '--module', 'nodenext', '--target', 'es2022', '--lib', 'es2022,dom', '--skipLibCheck', 'main.ts'], consumer);
});
