// Display-only: addresses shown on the website. Nothing here is used to send transactions or to configure
// the mainnet burn tracker.

export interface TestnetContract {
  id: 'vault' | 'passport' | 'splitter' | 'tpqa';
  name: string;
  address: string;
}

/** BSC testnet, chain ID 97. */
export const TESTNET_CONTRACTS = {
  vault: { id: 'vault', name: 'PQVaultNFT', address: '0x1514500c1a907145A229697D356b4275E5E392cb' },
  passport: { id: 'passport', name: 'PQAgentPassport', address: '0x92D90Bb6F266BbA33a3ff4330deBf1313F063F37' },
  splitter: { id: 'splitter', name: 'PQABuybackSplitter', address: '0xb85180dEAC0Fde1C06193084cF62f058c1b73f2c' },
  /** A stand-in for $PQA on testnet only, with no value. */
  tpqa: { id: 'tpqa', name: 'MockPQATestnet (tPQA)', address: '0x3ce5Ef0D1F9cd92898087367e2d1AB8E12BBf2DA' },
} as const satisfies Record<string, TestnetContract>;

export const testnetScanUrl = (address: string) => `https://testnet.bscscan.com/address/${address}`;
export const sourcifyUrl = (address: string) => `https://repo.sourcify.dev/97/${address}`;
export const shortContract = (address: string) => `${address.slice(0, 6)}…${address.slice(-6)}`;
