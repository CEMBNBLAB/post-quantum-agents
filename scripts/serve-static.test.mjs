import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { SECURITY_HEADERS, createStaticServer } from './serve-static.mjs';

const dir = mkdtempSync(join(tmpdir(), 'static-'));
mkdirSync(join(dir, 'assets'));
writeFileSync(join(dir, 'index.html'), '<div id="root"></div>');
writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
writeFileSync(join(dir, 'song.mp3'), '0123456789');
const server = createStaticServer(dir, '/');
let base;
before(() => new Promise((done) => server.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; done(); })));
after(() => { server.close(); rmSync(dir, { recursive: true }); });

test('pages and assets carry the security headers and never name the server', async () => {
  for (const path of ['/', '/wallet', '/assets/app.js', '/assets/missing.js']) {
    const res = await fetch(base + path);
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) assert.equal(res.headers.get(name), value, `${path} ${name}`);
    assert.equal(res.headers.get('x-powered-by'), null);
  }
});

test('app routes get index.html; missing assets and other methods do not', async () => {
  assert.match(await (await fetch(`${base}/mua/abc`)).text(), /id="root"/);
  assert.equal((await fetch(`${base}/assets/missing.js`)).status, 404);
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
});

test('a path cannot leave the published directory', async () => {
  assert.match(await (await fetch(`${base}/..%2f..%2fetc%2fpasswd`)).text(), /id="root"/);
});

test('audio can be read in parts', async () => {
  const res = await fetch(`${base}/song.mp3`, { headers: { range: 'bytes=2-4' } });
  assert.equal(res.status, 206);
  assert.equal(await res.text(), '234');
});

test('connections are limited to named hosts', () => {
  const connect = SECURITY_HEADERS['Content-Security-Policy'].split('; ').find((d) => d.startsWith('connect-src ')).split(' ').slice(1);
  for (const broad of ['https:', 'wss:', '*']) assert.ok(!connect.includes(broad), broad);
  for (const needed of ["'self'", 'https://pqagents.fun', 'https://bsc-testnet-rpc.publicnode.com', 'https://bsc-dataseed.bnbchain.org']) assert.ok(connect.includes(needed), needed);
});
