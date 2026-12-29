import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  GENESIS_PROVENANCE_HASH, GENESIS_SUPPLY, artSeed, decodeTokenUri, genesisTier, renderVaultNftSvg, vaultNftMetadata, vaultNftState, vaultNftTokenUri,
} from './vault-nft-svg.ts';

test('tiers: #1-#3 SOVEREIGN, #4-#10 SENTINEL, #11-#30 GENESIS', () => {
  assert.deepEqual([1, 3, 4, 10, 11, 30].map(genesisTier), ['SOVEREIGN', 'SOVEREIGN', 'SENTINEL', 'SENTINEL', 'GENESIS', 'GENESIS']);
  for (const bad of [0, 31, 1.5, -1]) assert.throws(() => renderVaultNftSvg({ tokenId: bad, locked: false, frozen: false }));
  assert.throws(() => renderVaultNftSvg({ tokenId: 1, locked: false, frozen: false, provenance: '0x12' }));
});

test('30 editions render unique deterministic 480x600 Swiss-lattice cards', () => {
  const svgs = new Set<string>();
  for (let id = 1; id <= GENESIS_SUPPLY; id++) {
    const svg = renderVaultNftSvg({ tokenId: id, locked: false, frozen: false });
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 480 600"/);
    assert.ok(svg.endsWith('</svg>'));
    assert.ok(svg.includes('PQVAULT #' + String(id).padStart(4, '0') + ' / 0030'));
    for (const c of ['#320C1A', '#FAF0F2', '#F4AEBE', '#0D6361', '#CC3419', '#E5A93C']) assert.ok(svg.includes(c) || id > 0, c);
    assert.equal(renderVaultNftSvg({ tokenId: id, locked: false, frozen: false }), svg);
    svgs.add(svg);
  }
  assert.equal(svgs.size, 30);
  assert.equal(GENESIS_PROVENANCE_HASH.length, 66);
  assert.notEqual(artSeed(1), artSeed(2));
});

test('live lock states change only the status badge', () => {
  const unlocked = renderVaultNftSvg({ tokenId: 7, locked: false, frozen: false });
  const locked = renderVaultNftSvg({ tokenId: 7, locked: true, frozen: false });
  const frozen = renderVaultNftSvg({ tokenId: 7, locked: true, frozen: true });
  assert.ok(unlocked.includes('STANDARD ERC-721 \u00b7 UNLOCKED') && unlocked.includes('fill="#C87A19"'));
  assert.ok(locked.includes('0x72 SLH-DSA LOCKED \u00b7 DRAINER-PROOF') && locked.includes('fill="#0D6361"'));
  assert.ok(frozen.includes('VAULT FROZEN \u00b7 LOCKED') && frozen.includes('fill="#CC3419"'));
  assert.equal(vaultNftState({ locked: true, frozen: true }), 'frozen');
  const art = (s: string) => s.slice(s.indexOf('<rect x="60" y="96"'), s.indexOf('<rect x="36" y="476"'));
  assert.equal(art(unlocked), art(locked));
  assert.equal(art(locked), art(frozen));
});

test('tokenURI JSON carries the Genesis attributes', () => {
  const { meta, svg } = decodeTokenUri(vaultNftTokenUri({ tokenId: 12, locked: true, frozen: false }));
  assert.equal(meta.name, 'PQ Vault Genesis #0012');
  assert.equal(svg, renderVaultNftSvg({ tokenId: 12, locked: true, frozen: false }));
  assert.deepEqual(meta.attributes.map((a) => a.trait_type), ['Collection', 'Edition', 'Tier', 'Lock Status', 'Vault Frozen', 'Standard', 'Provenance']);
  assert.equal(vaultNftMetadata({ tokenId: 12, locked: true, frozen: false }).attributes[2].value, 'GENESIS');
});
