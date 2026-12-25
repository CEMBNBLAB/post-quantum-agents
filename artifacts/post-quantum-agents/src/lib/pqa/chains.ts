export type ChainId = 'solana' | 'bnb' | 'robinhood';
export type Lang = 'tr' | 'en';
export type Text = Record<Lang, string>;
export type Readiness = 'draft' | 'testnet' | 'planned';

export interface Chain {
  id: ChainId;
  name: string;
  network: string;
  unit: string;
  decimals: number;
  algorithm: 'ML-DSA-44' | 'ML-DSA-65';
  publicKeyBytes: number;
  signatureBytes: number;
  readiness: Readiness;
  readinessLabel: Text;
  today: Text;
  verification: Text;
  sources: { label: string; url: string }[];
}

/** Facts checked on 24 December 2026. Re-check the sources before relying on them. */
export const CHECKED_ON = '2026-12-24';

export const CHAINS: Record<ChainId, Chain> = {
  solana: {
    id: 'solana', name: 'Solana', network: 'devnet', unit: 'SOL', decimals: 9,
    algorithm: 'ML-DSA-44', publicKeyBytes: 1312, signatureBytes: 2420, readiness: 'draft',
    readinessLabel: { tr: 'Taslak öneri', en: 'Draft proposal' },
    today: {
      tr: 'SIMD-0772, Alpenglow için ML-DSA-44 ile isteğe bağlı post-quantum kesinlik önerir. SIMD-0759 ise işlemlerde ML-DSA-44 imzacı önerir. İkisi de taslaktır; normal işlemler bugün Ed25519 ile imzalanır.',
      en: 'SIMD-0772 proposes opt-in post-quantum finality for Alpenglow using ML-DSA-44. SIMD-0759 proposes ML-DSA-44 transaction signers. Both are drafts; transactions are signed with Ed25519 today.',
    },
    verification: {
      tr: 'Bu projede imza tarayıcıda doğrulanır. Zincir üstü doğrulama için ayrı bir Solana programı gerekir; bu depoda yoktur.',
      en: 'This project verifies the signature in your browser. On-chain verification needs a separate Solana program, which is not part of this repository.',
    },
    sources: [
      { label: 'SIMD-0772', url: 'https://github.com/solana-foundation/solana-improvement-documents/pull/772' },
      { label: 'Post-Quantum Transaction Signing', url: 'https://solana.com/upgrades/post-quantum-transaction-signing' },
    ],
  },
  bnb: {
    id: 'bnb', name: 'BNB Chain', network: 'BSC Chapel testnet (97)', unit: 'tBNB', decimals: 18,
    algorithm: 'ML-DSA-65', publicKeyBytes: 1952, signatureBytes: 3309, readiness: 'testnet',
    readinessLabel: { tr: 'Testnette', en: 'On testnet' },
    today: {
      tr: 'Hooke güncellemesi (BEP-736) BSC testnetine ML-DSA-65 doğrulayıcısını 0x71 adresinde ekledi. BNB Chain, 80M gas limitinde ML-DSA-65 ile yaklaşık 700 TPS, ECDSA ile yaklaşık 8.000 TPS tahmin ediyor; bunlar stres testi sonucu değil. Mainnet’te post-quantum imzalar isteğe bağlı olacak; tarih henüz açıklanmadı.',
      en: 'The Hooke upgrade (BEP-736) added an ML-DSA-65 verifier at address 0x71 on BSC testnet. BNB Chain estimates about 700 TPS with ML-DSA-65 versus 8,000 with ECDSA at an 80M gas limit; these are not stress-test results. Post-quantum signatures will stay opt-in on mainnet, with no date announced.',
    },
    verification: {
      tr: 'Depodaki PQAgentAccount sözleşmesi imzayı 0x71 ile zincir üstünde doğrular. BSC testnetindeki bir örnek hesap, ML-DSA-65 imzalı bir transferi zincir üstünde gerçekleştirdi; sözleşme denetlenmedi. Ajan laboratuvarı işlem göndermez; Ajanım sayfasında kendi ajanını testnete yükleyebilirsin.',
      en: 'The PQAgentAccount contract in this repository verifies signatures on-chain through 0x71. A sample account on BSC testnet has executed an ML-DSA-65 signed transfer on-chain; the contract is unaudited. The agent lab sends no transactions; on My agent you can deploy your own to testnet.',
    },
    sources: [
      { label: 'Our signed transfer (testnet)', url: 'https://testnet.bscscan.com/tx/0x35fcc5897b57afe1c6bbb363654b60f5df81c72473e1b166c68c95fbfc9ad306' },
      { label: 'BSC testnet findings', url: 'https://www.bnbchain.org/en/blog/building-post-quantum-security-on-bsc-what-weve-learned-on-testnet' },
      { label: 'BEP-736', url: 'https://github.com/bnb-chain/BEPs/blob/master/BEPs/BEP-736.md' },
      { label: 'Hooke hard fork', url: 'https://www.bnbchain.org/en/blog/introducing-hooke-hardfork-testnet-changes-post-quantum-security' },
    ],
  },
  robinhood: {
    id: 'robinhood', name: 'Robinhood Chain', network: 'testnet (46630)', unit: 'ETH', decimals: 18,
    algorithm: 'ML-DSA-65', publicKeyBytes: 1952, signatureBytes: 3309, readiness: 'planned',
    readinessLabel: { tr: 'Yerel destek yok', en: 'No native support' },
    today: {
      tr: 'Robinhood Chain bir Arbitrum Layer-2 ağıdır ve yerleşik bir post-quantum doğrulayıcısı yoktur. Offchain Labs, Arbitrum için 2027 hedefli bir yol haritası önerdi.',
      en: 'Robinhood Chain is an Arbitrum Layer-2 with no built-in post-quantum verifier. Offchain Labs has proposed an Arbitrum roadmap targeting 2027.',
    },
    verification: {
      tr: 'İmza yalnızca zincir dışında (tarayıcıda) doğrulanır. BNB sözleşmesi burada çalışmaz: Arbitrum ağlarında 0x71 adresi başka bir sistem sözleşmesine aittir.',
      en: 'Signatures are verified off-chain (in the browser) only. The BNB contract does not work here: on Arbitrum chains, address 0x71 belongs to a different system contract.',
    },
    sources: [
      { label: 'Robinhood Chain docs', url: 'https://docs.robinhood.com/chain/connecting' },
      { label: 'Arbitrum post-quantum roadmap', url: 'https://blog.arbitrum.io/post-quantum-roadmap-2027' },
    ],
  },
};
