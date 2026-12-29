// Deterministic TypeScript twin of the SVG and tokenURI that PQAgentPassport.sol draws on chain.
// Keep every literal here identical to _svgHead / _svgBody / _svgFoot in contracts/bnb/PQAgentPassport.sol.

export const PASSPORT_MAX_LABEL_BYTES = 32;
export const PASSPORT_PALETTE = {
  plum: '#320C1A',
  blush: '#FAF0F2',
  rose: '#F4AEBE',
  teal: '#0D6361',
  amber: '#C87A19',
  madder: '#CC3419',
} as const;

export type PassportState = 'clean' | 'warning' | 'frozen' | 'revoked';

export interface PassportInput {
  tokenId: number | bigint;
  label: string;
  vault: string;
  keyHash: string;
  strikes: number | bigint;
  maxStrikes: number | bigint;
  frozen: boolean;
  active: boolean;
}

export type LabelProblem = 'empty' | 'too-long' | 'unsafe';

const LABEL_RE = /^[A-Za-z0-9 ._\-]+$/;

/** Same rule as PQAgentPassport._checkLabel: 1..32 bytes, only A-Z a-z 0-9 - _ . and space. */
export function labelProblem(label: string): LabelProblem | null {
  const bytes = new TextEncoder().encode(label).length;
  if (bytes === 0) return 'empty';
  if (bytes > PASSPORT_MAX_LABEL_BYTES) return 'too-long';
  if (!LABEL_RE.test(label)) return 'unsafe';
  return null;
}

export const isValidLabel = (label: string) => labelProblem(label) === null;

export function isAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value.trim());
}

export function isKeyHash(value: string): boolean {
  return /^0x[0-9a-fA-F]{64}$/.test(value.trim());
}

export function passportState(input: Pick<PassportInput, 'frozen' | 'active' | 'strikes'>): PassportState {
  if (input.frozen) return 'frozen';
  if (!input.active) return 'revoked';
  if (BigInt(input.strikes) !== 0n) return 'warning';
  return 'clean';
}

export function passportStatus(state: PassportState): string {
  if (state === 'frozen') return 'CIRCUIT BREAKER FROZEN';
  if (state === 'revoked') return 'AGENT REVOKED';
  if (state === 'warning') return 'ACTIVE \u00b7 WARNING';
  return 'ACTIVE \u00b7 CLEAN';
}

export function passportAccent(state: PassportState): string {
  if (state === 'frozen') return PASSPORT_PALETTE.madder;
  if (state === 'warning' || state === 'revoked') return PASSPORT_PALETTE.amber;
  return PASSPORT_PALETTE.teal;
}

const pad4 = (v: number | bigint) => {
  const d = BigInt(v).toString();
  return d.length >= 4 ? d : d.padStart(4, '0');
};

/** 0xabcd...1234, lower-case like the contract's hex. */
export function shortHex(value: string): string {
  const full = value.trim().toLowerCase();
  return full.slice(0, 6) + '...' + full.slice(-4);
}

export function renderPassportSvg(input: PassportInput): string {
  if (!isValidLabel(input.label)) throw new Error('Invalid agent label');
  if (!isAddress(input.vault)) throw new Error('Invalid vault address');
  if (!isKeyHash(input.keyHash)) throw new Error('Invalid key hash');
  const state = passportState(input);
  const accent = passportAccent(state);
  const label = input.label;
  const head =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 360" width="600" height="360" font-family="ui-monospace,Menlo,Consolas,monospace">' +
    '<rect width="600" height="360" fill="#320C1A"/><rect x="12" y="12" width="576" height="336" fill="none" stroke="#F4AEBE" stroke-width="2"/>' +
    '<rect x="20" y="20" width="560" height="320" fill="none" stroke="#F4AEBE" stroke-opacity=".35"/>' +
    '<g fill="#F4AEBE"><rect x="36" y="34" width="10" height="10"/><rect x="50" y="34" width="10" height="10"/><rect x="64" y="34" width="10" height="10"/>' +
    '<rect x="36" y="48" width="10" height="10"/><rect x="64" y="48" width="10" height="10"/><rect x="36" y="62" width="10" height="10"/>' +
    '<rect x="50" y="62" width="10" height="10"/><rect x="64" y="62" width="10" height="10"/></g><rect x="50" y="48" width="10" height="10" fill="' +
    accent +
    '"/>' +
    '<text x="88" y="50" fill="#FAF0F2" font-size="20" font-weight="700" letter-spacing="2">PQ AGENT PASSPORT</text>' +
    '<text x="88" y="68" fill="#F4AEBE" font-size="11" letter-spacing="1">POST-QUANTUM AGENTS \u00b7 BNB CHAIN</text>' +
    '<text x="564" y="52" fill="#FAF0F2" font-size="22" font-weight="700" text-anchor="end">#' +
    pad4(input.tokenId) +
    '</text>' +
    '<line x1="36" y1="86" x2="564" y2="86" stroke="#F4AEBE" stroke-opacity=".6"/>' +
    '<text x="36" y="124" fill="#FAF0F2" font-size="30" font-weight="700">' +
    label +
    '</text>' +
    '<text x="36" y="150" fill="#F4AEBE" font-size="13" letter-spacing="1">BEP-736 0x71 ML-DSA-65 \u00b7 SOULBOUND</text>';
  const body =
    '<text x="36" y="190" fill="#F4AEBE" font-size="11" letter-spacing="1">VAULT</text><text x="120" y="190" fill="#FAF0F2" font-size="15">' +
    shortHex(input.vault) +
    '</text><text x="36" y="216" fill="#F4AEBE" font-size="11" letter-spacing="1">KEY HASH</text><text x="120" y="216" fill="#FAF0F2" font-size="15">0x71 \u00b7 ' +
    shortHex(input.keyHash) +
    '</text>' +
    '<text x="36" y="242" fill="#F4AEBE" font-size="11" letter-spacing="1">STRIKES</text><text x="120" y="242" fill="#FAF0F2" font-size="15">STRIKES: ' +
    BigInt(input.strikes).toString() +
    ' / ' +
    BigInt(input.maxStrikes).toString() +
    '</text><text x="300" y="242" fill="#F4AEBE" font-size="13">' +
    (input.active ? 'KEY ACTIVE' : 'KEY REVOKED') +
    '</text>';
  const foot =
    '<rect x="36" y="266" width="528" height="44" fill="' +
    accent +
    '"/><text x="300" y="294" fill="#FAF0F2" font-size="18" font-weight="700" letter-spacing="2" text-anchor="middle">' +
    passportStatus(state) +
    '</text>' +
    '<text x="36" y="330" fill="#F4AEBE" font-size="10" letter-spacing="1">100% ON-CHAIN SVG \u00b7 NO IPFS \u00b7 LIVE VAULT STATE</text>' +
    '<text x="564" y="330" fill="#F4AEBE" font-size="10" text-anchor="end">pqagents.fun</text></svg>';
  return head + body + foot;
}

export function base64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

export interface PassportMetadata {
  name: string;
  description: string;
  image: string;
  attributes: { trait_type: string; value: string | number }[];
}

export function passportMetadata(input: PassportInput, svg = renderPassportSvg(input)): PassportMetadata {
  const state = passportState(input);
  return {
    name: 'PQ Agent Passport #' + pad4(input.tokenId),
    description:
      'Soulbound, 100% on-chain dynamic SVG identity of a Post-Quantum AI agent on BNB Chain. Drawn live from its PQ Safe vault: circuit breaker, strikes and key status.',
    image: 'data:image/svg+xml;base64,' + base64Utf8(svg),
    attributes: [
      { trait_type: 'Standard', value: 'BEP-736 0x71' },
      { trait_type: 'Status', value: passportStatus(state) },
      { trait_type: 'Vault Frozen', value: input.frozen ? 'true' : 'false' },
      { trait_type: 'Agent Active', value: input.active ? 'true' : 'false' },
      { trait_type: 'Strikes', value: Number(BigInt(input.strikes)) },
      { trait_type: 'Max Strikes', value: Number(BigInt(input.maxStrikes)) },
      { trait_type: 'Vault', value: input.vault.trim().toLowerCase() },
      { trait_type: 'Key Hash', value: input.keyHash.trim().toLowerCase() },
      { trait_type: 'Agent Label', value: input.label },
    ],
  };
}

/** The exact string tokenURI returns: data:application/json;base64,... */
export function passportTokenUri(input: PassportInput): string {
  return 'data:application/json;base64,' + base64Utf8(JSON.stringify(passportMetadata(input)));
}

export function svgDataUri(svg: string): string {
  return 'data:image/svg+xml;base64,' + base64Utf8(svg);
}
