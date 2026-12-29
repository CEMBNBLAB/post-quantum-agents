import { Link } from 'wouter';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { CHAINS, CHECKED_ON } from '@/lib/pqa/index';
import { ReadinessThread } from '@/components/shell';
import { AllDocs } from '@/components/all-docs';
import { TestnetContractCard } from '@/components/testnet-contract';
import { TESTNET_CONTRACTS } from '@/lib/testnet-contracts';
import { localeFor, useLang, usePageMeta } from '@/lib/i18n';

export default function Chains() {
  const { t, pick, num, lang } = useLang();
  usePageMeta(
    t('Network support | Post-Quantum Agents', 'Ağ desteği | Post-Quantum Agents', '网络支持 | Post-Quantum Agents'),
    t(
      'BNB Chain support for post-quantum signatures: working on testnet, not on mainnet yet. With sources.',
      'BNB Chain’de post-quantum imza desteği: testnette çalışıyor, mainnet’te henüz yok. Kaynaklarıyla.',
      'BNB Chain 后量子签名支持：目前可在测试网上使用，主网尚不可用。附有来源。',
    ),
  );
  const checked = new Date(`${CHECKED_ON}T00:00:00Z`).toLocaleDateString(localeFor(lang, 'en-GB'), {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });

  return (
    <>
      <section className="bg-rose">
        <div className="wrap grid gap-8 py-14 lg:grid-cols-[1.4fr_1fr] lg:items-end lg:py-20">
          <AllDocs className="lg:col-span-2" />
          <h1 className="display text-5xl sm:text-7xl">{t('Network support', 'Ağ desteği', '网络支持')}</h1>
          <div>
            <p className="max-w-[50ch] text-lg leading-relaxed">
              {t(
                'BSC testnet has been able to check post-quantum signatures on chain since 21 December 2026 (the Hooke upgrade). Mainnet cannot yet: there is no confirmed date. BNB Chain docs target mid to late January 2027; its PQC tracker says TBD.',
                'BSC testneti 21 Aralık 2026’dan beri (Hooke güncellemesi) post-quantum imzaları zincir üstünde kontrol edebiliyor. Mainnet henüz edemiyor: kesin tarih yok. BNB Chain belgeleri Ocak 2027 ortası–sonunu hedefliyor; PQC takip sitesi “belirlenecek” diyor.',
                '自 2026 年 12 月 21 日（Hooke 升级）起，BSC 测试网已能在链上验证后量子签名。主网目前还不能：尚无确定日期。BNB Chain 文档的目标时间为 2027 年 1 月中下旬；其 PQC 跟踪器标注为待定。',
              )}
            </p>
            <p className="mt-4 font-bold" data-testid="text-checked-on">
              {t('Facts checked on ', 'Bilgilerin kontrol tarihi: ', '信息核查日期：')}<time dateTime={CHECKED_ON}>{checked}</time>
            </p>
          </div>
        </div>
      </section>

      <section className="border-y-2 border-ink" aria-label="BNB Chain">
        {[CHAINS.bnb].map((c) => (
          <article key={c.id} className="grid lg:grid-cols-2" data-testid={`card-chain-${c.id}`}>
            <header className="bg-teal px-5 pb-8 pt-8 text-paper sm:px-8 lg:col-span-2 lg:px-10">
              <h2 className="display text-4xl">{c.name}</h2>
              <p className="mt-1 text-sm">{c.network}</p>
              <ReadinessThread readiness={c.readiness} className="mt-10" />
              <p className="display mt-3 text-2xl" data-testid={`status-readiness-${c.id}`}>{pick(c.readinessLabel)}</p>
            </header>
            <div className="px-5 pt-8 sm:px-8 lg:px-10">
              <h3 className="font-bold">{t('On the chain today', 'Zincirde bugün', '当前链上状态')}</h3>
              <p className="mt-2 max-w-[60ch] leading-relaxed">{pick(c.today)}</p>
            </div>
            <div className="px-5 pt-7 sm:px-8 lg:px-10">
              <h3 className="font-bold">{t('In this project', 'Bu projede', '在本项目中')}</h3>
              <p className="mt-2 max-w-[60ch] leading-relaxed">{pick(c.verification)}</p>
            </div>
            <dl className="mx-5 mt-8 border-t-2 border-ink sm:mx-8 lg:mx-10">
              {[
                [t('Algorithm used', 'Kullanılan algoritma', '使用的算法'), c.algorithm],
                [t('Public key', 'Açık anahtar', '公钥'), t(`${num(c.publicKeyBytes)} bytes`, `${num(c.publicKeyBytes)} bayt`, `${num(c.publicKeyBytes)} 字节`)],
                [t('Signature', 'İmza', '签名'), t(`${num(c.signatureBytes)} bytes`, `${num(c.signatureBytes)} bayt`, `${num(c.signatureBytes)} 字节`)],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 border-b border-ink/25 py-3">
                  <dt>{k}</dt>
                  <dd className="mono text-right text-sm font-semibold leading-6">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="px-5 pt-7 sm:px-8 lg:px-10">
              <h3 className="font-bold">{t('Sources', 'Kaynaklar', '来源')}</h3>
              <ul className="mt-1">
                {c.sources.map((s, n) => (
                  <li key={s.url}>
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="link inline-flex min-h-11 items-center gap-1.5" data-testid={`link-source-${c.id}-${n}`}>
                      {s.label} <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <div className="h-10" aria-hidden="true" />
          </article>
        ))}
      </section>

      <section aria-labelledby="testnet-contracts" className="wrap pt-12 lg:pt-16" data-testid="section-testnet-contracts">
        <h2 id="testnet-contracts" className="display text-3xl sm:text-4xl">{t('BSC testnet contracts (chain ID 97)', 'BSC testnet sözleşmeleri (zincir kimliği 97)', 'BSC 测试网合约（链 ID 97）')}</h2>
        <p className="mt-2 max-w-[70ch] leading-relaxed">{t('Testnet only; mainnet will come later. NFT and passport minting through the website is not open yet.', 'Yalnızca testnet; mainnet daha sonra gelecek. Web sitesi üzerinden NFT ve pasaport basımı henüz açık değil.', '仅限测试网；主网版本将在之后推出。NFT 和 Passport 的网站铸造功能尚未开放。')}</p>
        <div className="mt-5 grid gap-4 lg:grid-cols-3">
          {[TESTNET_CONTRACTS.vault, TESTNET_CONTRACTS.passport, TESTNET_CONTRACTS.splitter].map((contract) => (
            <TestnetContractCard key={contract.id} contract={contract} />
          ))}
        </div>
      </section>

      <section className="wrap grid gap-8 py-16 lg:grid-cols-[1fr_auto] lg:items-center lg:py-24">
        <p className="display max-w-[32ch] text-3xl sm:text-4xl">
          {t('Deploy your own agent to BSC testnet and see the chain check it.', 'Kendi ajanını BSC testnetine yükle ve zincirin kontrol edişini gör.', '将你自己的代理部署到 BSC 测试网，看看链如何验证它。')}
        </p>
        <Link href="/agent" className="btn btn-ink justify-self-start" data-testid="link-chains-agent">
          {t('Create your agent', 'Ajanını oluştur', '创建你的代理')} <ArrowRight className="size-5" />
        </Link>
      </section>
    </>
  );
}
