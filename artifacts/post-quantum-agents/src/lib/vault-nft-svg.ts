// Deterministic TypeScript twin of the SVG and tokenURI that PQVaultNFT.sol draws on chain for the Genesis 30 collection.
// Keep every literal here identical to _svgHead / _lattice / _cell / _svgFoot / _attributes in contracts/bnb/PQVaultNFT.sol.
import { ethers } from 'ethers';

export const GENESIS_SUPPLY = 30;
/** Preview provenance commitment: keccak256("PQVAULT_GENESIS_30_BEP736"). The staged contract takes it in its constructor. */
export const GENESIS_PROVENANCE_HASH = ethers.keccak256(ethers.toUtf8Bytes('PQVAULT_GENESIS_30_BEP736'));

export const VAULT_NFT_PALETTE = {
  plum: '#320C1A',
  blush: '#FAF0F2',
  rose: '#F4AEBE',
  teal: '#0D6361',
  amber: '#C87A19',
  madder: '#CC3419',
  gold: '#E5A93C',
} as const;

export type GenesisTier = 'SOVEREIGN' | 'SENTINEL' | 'GENESIS';
export type VaultNftState = 'unlocked' | 'locked' | 'frozen';

export interface VaultNftInput {
  tokenId: number;
  locked: boolean;
  frozen: boolean;
  provenance?: string;
}

export function assertEdition(tokenId: number): void {
  if (!Number.isInteger(tokenId) || tokenId < 1 || tokenId > GENESIS_SUPPLY) throw new Error('Edition must be 1..30');
}

export function genesisTier(tokenId: number): GenesisTier {
  assertEdition(tokenId);
  if (tokenId <= 3) return 'SOVEREIGN';
  if (tokenId <= 10) return 'SENTINEL';
  return 'GENESIS';
}

export function vaultNftState(input: Pick<VaultNftInput, 'locked' | 'frozen'>): VaultNftState {
  if (input.frozen) return 'frozen';
  if (input.locked) return 'locked';
  return 'unlocked';
}

export function vaultNftStatus(state: VaultNftState): string {
  if (state === 'frozen') return 'VAULT FROZEN \u00b7 LOCKED';
  if (state === 'locked') return '0x72 SLH-DSA LOCKED \u00b7 DRAINER-PROOF';
  return 'STANDARD ERC-721 \u00b7 UNLOCKED';
}

export function vaultNftAccent(state: VaultNftState): string {
  if (state === 'frozen') return '#CC3419';
  if (state === 'locked') return '#0D6361';
  return '#C87A19';
}

const pad4 = (v: number) => String(v).padStart(4, '0');

function provenanceOf(input: VaultNftInput): string {
  const p = (input.provenance ?? GENESIS_PROVENANCE_HASH).toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(p)) throw new Error('Invalid provenance hash');
  return p;
}

/** keccak256(abi.encodePacked("PQ_GENESIS_V1", tokenId, genesisProvenanceHash)) */
export function artSeed(tokenId: number, provenance = GENESIS_PROVENANCE_HASH): string {
  assertEdition(tokenId);
  return ethers.solidityPackedKeccak256(['string', 'uint256', 'bytes32'], ['PQ_GENESIS_V1', tokenId, provenance.toLowerCase()]);
}

const short = (hex: string) => hex.slice(0, 6) + '...' + hex.slice(-4);

function color(i: number): string {
  if (i === 0) return '#F4AEBE';
  if (i === 1) return '#0D6361';
  if (i === 2) return '#E5A93C';
  if (i === 3) return '#CC3419';
  return '#FAF0F2';
}

function cell(col: number, row: number, motif: number, c: string): string {
  const x = 80 + col * 64;
  const y = 116 + row * 64;
  const grid = '<rect x="' + x + '" y="' + y + '" width="64" height="64" fill="none" stroke="#F4AEBE" stroke-opacity=".18"/>';
  if (motif === 0) return grid;
  if (motif === 1) return grid + '<rect x="' + (x + 12) + '" y="' + (y + 12) + '" width="40" height="40" fill="' + c + '"/>';
  if (motif === 2) return grid + '<circle cx="' + (x + 32) + '" cy="' + (y + 32) + '" r="20" fill="' + c + '"/>';
  if (motif === 3) {
    return grid + '<polygon points="' + (x + 32) + ',' + (y + 8) + ' ' + (x + 56) + ',' + (y + 32) + ' ' + (x + 32) + ',' + (y + 56) + ' ' + (x + 8) + ',' + (y + 32) + '" fill="' + c + '"/>';
  }
  if (motif === 4) {
    return grid + '<circle cx="' + (x + 32) + '" cy="' + (y + 32) + '" r="20" fill="none" stroke="' + c + '" stroke-width="6"/><circle cx="' + (x + 32) + '" cy="' + (y + 32) + '" r="6" fill="' + c + '"/>';
  }
  return grid + '<rect x="' + (x + 26) + '" y="' + (y + 8) + '" width="12" height="48" fill="' + c + '"/><rect x="' + (x + 8) + '" y="' + (y + 26) + '" width="48" height="12" fill="' + c + '"/>';
}

function lattice(tokenId: number, provenance: string): string {
  const seed = ethers.getBytes(artSeed(tokenId, provenance));
  let out = '';
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 3; col++) {
      const b = seed[(row * 3 + col) % 32];
      const motif = b % 6;
      const c = color((b >> 3) % 5);
      out += cell(col, row, motif, c);
      if (col !== 2) out += cell(4 - col, row, motif, c);
    }
  }
  return out;
}

export function renderVaultNftSvg(input: VaultNftInput): string {
  const id = input.tokenId;
  assertEdition(id);
  const provenance = provenanceOf(input);
  const state = vaultNftState(input);
  const tier = genesisTier(id);
  const tierColor = id <= 3 ? '#E5A93C' : id <= 10 ? '#0D6361' : '#F4AEBE';
  const head =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 600" width="480" height="600" font-family="ui-monospace,Menlo,Consolas,monospace">' +
    '<rect width="480" height="600" fill="#320C1A"/><rect x="12" y="12" width="456" height="576" fill="none" stroke="#F4AEBE" stroke-width="2"/>' +
    '<rect x="20" y="20" width="440" height="560" fill="none" stroke="#F4AEBE" stroke-opacity=".35"/>' +
    '<text x="36" y="58" fill="#FAF0F2" font-size="22" font-weight="700" letter-spacing="1">PQVAULT #' + pad4(id) + ' / 0030</text>' +
    '<rect x="330" y="36" width="114" height="30" fill="' + tierColor + '"/><text x="387" y="56" fill="#320C1A' +
    '" font-size="13" font-weight="700" letter-spacing="1" text-anchor="middle">' + tier + '</text>' +
    '<text x="36" y="80" fill="#F4AEBE" font-size="11" letter-spacing="1">GENESIS 30 \u00b7 POST-QUANTUM AGENTS \u00b7 BNB CHAIN</text>' +
    '<rect x="60" y="96" width="360" height="360" fill="#1B0710" stroke="#F4AEBE" stroke-width="2"/>' +
    '<rect x="68" y="96" width="344" height="360" fill="none" stroke="#F4AEBE" stroke-opacity=".25"/>';
  const foot =
    '<rect x="36" y="476" width="408" height="44" fill="' + vaultNftAccent(state) +
    '"/><text x="240" y="504" fill="#FAF0F2" font-size="15" font-weight="700" letter-spacing="1" text-anchor="middle">' +
    vaultNftStatus(state) + '</text>' +
    '<text x="36" y="552" fill="#F4AEBE" font-size="11" letter-spacing="1">BEP-736 \u00b7 SLH-DSA 0x72 \u00b7 ' + short(provenance) +
    '</text><text x="444" y="552" fill="#F4AEBE" font-size="11" text-anchor="end">pqagents.fun</text>' +
    '<text x="36" y="570" fill="#F4AEBE" font-size="9" letter-spacing="1">100% ON-CHAIN SVG \u00b7 NO IPFS</text></svg>';
  return head + lattice(id, provenance) + foot;
}

export function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export interface VaultNftMetadata {
  name: string;
  description: string;
  image: string;
  attributes: { trait_type: string; value: string }[];
}

export function vaultNftMetadata(input: VaultNftInput, svg = renderVaultNftSvg(input)): VaultNftMetadata {
  const provenance = provenanceOf(input);
  return {
    name: 'PQ Vault Genesis #' + pad4(input.tokenId),
    description:
      'Genesis 30 Post-Quantum NFT on BNB Chain. 100% on-chain Swiss-lattice SVG art with BEP-736 provenance; transfers can be cold-locked behind a 0x72 SLH-DSA key.',
    image: 'data:image/svg+xml;base64,' + base64Utf8(svg),
    attributes: [
      { trait_type: 'Collection', value: 'Genesis 30' },
      { trait_type: 'Edition', value: '#' + pad4(input.tokenId) },
      { trait_type: 'Tier', value: genesisTier(input.tokenId) },
      { trait_type: 'Lock Status', value: vaultNftStatus(vaultNftState(input)) },
      { trait_type: 'Vault Frozen', value: input.frozen ? 'true' : 'false' },
      { trait_type: 'Standard', value: 'BEP-736 0x72' },
      { trait_type: 'Provenance', value: provenance },
    ],
  };
}

export function vaultNftTokenUri(input: VaultNftInput): string {
  return 'data:application/json;base64,' + base64Utf8(JSON.stringify(vaultNftMetadata(input)));
}

export function decodeTokenUri(uri: string): { json: string; meta: VaultNftMetadata; svg: string } {
  const json = new TextDecoder().decode(Uint8Array.from(atob(uri.slice('data:application/json;base64,'.length)), (c) => c.charCodeAt(0)));
  const meta = JSON.parse(json) as VaultNftMetadata;
  const svg = new TextDecoder().decode(Uint8Array.from(atob(meta.image.slice('data:image/svg+xml;base64,'.length)), (c) => c.charCodeAt(0)));
  return { json, meta, svg };
}
