export type OrbitKind =
  | 'fastlane-vault'
  | 'fastlane-swap'
  | 'flap-buy'
  | 'receipt-anchor'
  | 'mua-vault'
  | 'agent-account'
  | 'launchpad'
  | 'token-launch'
  | 'sealed-launch';

export interface OrbitDatum {
  hash: string;
  block: number;
  time: number;
  kind: OrbitKind;
  label: string;
  from: string;
  contract: string;
}

export const KIND_COLORS: Record<OrbitKind, string> = {
  'fastlane-vault': '#E5A93C',
  'fastlane-swap': '#F4AEBE',
  'flap-buy': '#FF7A59',
  'receipt-anchor': '#5FD3CC',
  'mua-vault': '#C9A7FF',
  'agent-account': '#FAF0F2',
  launchpad: '#8FD18A',
  'token-launch': '#F2D38A',
  'sealed-launch': '#7FB2FF',
};

