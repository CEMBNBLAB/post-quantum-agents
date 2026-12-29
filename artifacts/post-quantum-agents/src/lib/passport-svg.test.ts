import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidLabel, labelProblem, passportAccent, passportMetadata, passportState, passportStatus, passportTokenUri, renderPassportSvg, shortHex,
} from './passport-svg.ts';

const base = {
  tokenId: 1,
  label: 'Scout Agent-01',
  vault: '0x5F6baaEb5b7c97725F84d1569c4ABC85135f4716',
  keyHash: '0x0B52' + 'ab'.repeat(28) + '4e08',
  strikes: 0,
  maxStrikes: 3,
  frozen: false,
  active: true,
};

test('labels follow the contract rule: 1..32 bytes of A-Z a-z 0-9 - _ . space', () => {
  for (const ok of ['a', 'Scout Agent-01', 'agent_2', 'Vault.Owner', 'A'.repeat(32), '0 9']) assert.equal(isValidLabel(ok), true, ok);
  assert.equal(labelProblem(''), 'empty');
  assert.equal(labelProblem('A'.repeat(33)), 'too-long');
  for (const bad of ['<script>', 'a"b', 'a&b', "a'b", 'a>b', 'a<b', 'a/b', 'caf\u00e9', 'tab\there', 'x\ny', '\u{1F600}']) {
    assert.equal(labelProblem(bad), 'unsafe', JSON.stringify(bad));
    assert.throws(() => renderPassportSvg({ ...base, label: bad }));
  }
});

test('the SVG is the Swiss-editorial on-chain card', () => {
  const svg = renderPassportSvg(base);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 600 360"/);
  assert.ok(svg.endsWith('</svg>'));
  for (const piece of ['#320C1A', '#FAF0F2', '#F4AEBE', '>Scout Agent-01<', '#0001', 'BEP-736 0x71 ML-DSA-65', 'STRIKES: 0 / 3', 'ACTIVE \u00b7 CLEAN', 'fill="#0D6361"', 'KEY ACTIVE']) {
    assert.ok(svg.includes(piece), piece);
  }
  assert.ok(svg.includes(shortHex(base.vault)));
  assert.ok(svg.includes('0x71 \u00b7 ' + shortHex(base.keyHash)));
  assert.equal(renderPassportSvg(base), svg, 'deterministic');
  assert.ok(!svg.includes('ipfs'));
});

test('the three live vault states change status text and accent', () => {
  const clean = renderPassportSvg(base);
  const warning = renderPassportSvg({ ...base, strikes: 2 });
  const frozen = renderPassportSvg({ ...base, strikes: 3, frozen: true });
  assert.ok(clean.includes('ACTIVE \u00b7 CLEAN') && !clean.includes('VERIFIED') && clean.includes('#0D6361'));
  assert.ok(warning.includes('ACTIVE \u00b7 WARNING') && warning.includes('STRIKES: 2 / 3') && warning.includes('fill="#C87A19"'));
  assert.ok(!warning.includes('ACTIVE \u00b7 CLEAN'));
  assert.ok(frozen.includes('CIRCUIT BREAKER FROZEN') && frozen.includes('fill="#CC3419"') && frozen.includes('STRIKES: 3 / 3'));
  assert.deepEqual(
    [passportState(base), passportState({ ...base, strikes: 1 }), passportState({ ...base, frozen: true, strikes: 3 })],
    ['clean', 'warning', 'frozen'],
  );
  assert.deepEqual([passportAccent('clean'), passportAccent('warning'), passportAccent('frozen')], ['#0D6361', '#C87A19', '#CC3419']);
  assert.equal(passportStatus('frozen'), 'CIRCUIT BREAKER FROZEN');
  const revoked = renderPassportSvg({ ...base, active: false });
  assert.ok(revoked.includes('AGENT REVOKED') && revoked.includes('KEY REVOKED'));
});

test('tokenURI is base64 JSON with a base64 SVG image and the on-chain attributes', () => {
  const uri = passportTokenUri({ ...base, strikes: 2 });
  assert.ok(uri.startsWith('data:application/json;base64,'));
  const meta = JSON.parse(Buffer.from(uri.slice('data:application/json;base64,'.length), 'base64').toString('utf8'));
  assert.equal(meta.name, 'PQ Agent Passport #0001');
  assert.ok(meta.image.startsWith('data:image/svg+xml;base64,'));
  const svg = Buffer.from(meta.image.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8');
  assert.equal(svg, renderPassportSvg({ ...base, strikes: 2 }));
  const attrs = Object.fromEntries(meta.attributes.map((a: { trait_type: string; value: unknown }) => [a.trait_type, a.value]));
  assert.deepEqual(attrs, {
    Standard: 'BEP-736 0x71',
    Status: 'ACTIVE \u00b7 WARNING',
    'Vault Frozen': 'false',
    'Agent Active': 'true',
    Strikes: 2,
    'Max Strikes': 3,
    Vault: base.vault.toLowerCase(),
    'Key Hash': base.keyHash.toLowerCase(),
    'Agent Label': 'Scout Agent-01',
  });
  assert.equal(passportMetadata(base).attributes.length, 9);
});

test('bad vault or key inputs are refused', () => {
  assert.throws(() => renderPassportSvg({ ...base, vault: '0x1234' }));
  assert.throws(() => renderPassportSvg({ ...base, keyHash: '0x' + 'zz'.repeat(32) }));
});
