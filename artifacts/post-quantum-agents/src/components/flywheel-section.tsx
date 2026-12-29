// /burns: how protocol revenue is meant to reach the burn address, through PQABuybackSplitter.
import { ArrowUpRight } from 'lucide-react';
import { Disclosure } from '@/components/disclosure';
import { TestnetContractCard } from '@/components/testnet-contract';
import { REVENUE_SOURCES, fromWei, groupDigits, type Flywheel, type RevenueTag } from '@/lib/burns';
import { useLang } from '@/lib/i18n';
import { TESTNET_CONTRACTS, testnetScanUrl } from '@/lib/testnet-contracts';

export function FlywheelSection({ flywheel }: { flywheel: Flywheel }) {
  const { t, lang } = useLang();
  const live = flywheel.status === 'live';
  const { buybackBps, devBps, relayerBps } = flywheel.split;
  const pct = (bps: number) => (lang === 'tr' ? `%${bps / 100}` : `${bps / 100}%`);
  const shares = [
    { key: 'buyback', bps: buybackBps, color: 'bg-madder text-paper', label: t('Buyback & burn $PQA', '$PQA geri alım ve yakım', '回购并销毁 $PQA') },
    { key: 'dev', bps: devBps, color: 'bg-ink text-paper', label: t('Development treasury', 'Geliştirme hazinesi', '开发金库') },
    { key: 'relayer', bps: relayerBps, color: 'bg-teal text-paper', label: t('Relayer pool', 'Aktarıcı havuzu', '中继器资金池') },
  ];
  const sources: Record<RevenueTag, { name: string; text: string }> = {
    LAUNCHPAD: { name: 'Quantum Launchpad', text: t('Platform fees from token launches and curve trades.', 'Token lansmanı ve eğri işlemlerinden platform ücretleri.', '代币发射和曲线交易产生的平台费用。') },
    PQ_NFT: { name: t('Post-Quantum NFTs', 'Post-Quantum NFT’ler', '后量子 NFT'), text: t('Fees from post-quantum NFT mints and sales.', 'Post-quantum NFT basım ve satış ücretleri.', '后量子 NFT 铸造和销售费用。') },
    PRO_API: { name: 'Agent Studio Pro', text: t('Paid Agent Studio and API plans.', 'Ücretli Agent Studio ve API planları.', '付费 Agent Studio 和 API 方案。') },
    B2B_AUDIT: { name: t('B2B Quantum Audits', 'Kurumsal kuantum denetimleri', '企业级量子审计'), text: t('Quantum-risk audits for businesses.', 'İşletmeler için kuantum riski denetimleri.', '为企业提供量子风险审计。') },
  };
  const rules = [
    [t('25% minimum burn share', 'En az %25 yakım payı', '至少 25% 用于销毁'), t('The share used for buyback and burn can be changed, but never set below 25%.', 'Geri alım ve yakıma ayrılan pay değiştirilebilir ama %25’in altına indirilemez.', '用于回购和销毁的份额可以调整，但不得低于 25%。')],
    [t('24-hour waiting period (timelock)', '24 saatlik bekleme süresi (zaman kilidi)', '24 小时等待期（时间锁）'), t('Changes are announced on chain and wait, 24 hours by default, before they can take effect. The wait itself can be set between 1 hour and 7 days.', 'Değişiklikler zincirde duyurulur ve yürürlüğe girmeden önce bekler; varsayılan süre 24 saattir. Bu süre 1 saat ile 7 gün arasında ayarlanabilir.', '变更会在链上公告，并需等待后才能生效，默认等待 24 小时。等待时间可设为 1 小时至 7 天。')],
    [t('Two-step ownership', 'İki adımlı sahiplik devri', '两步所有权转移'), t('A new owner has to accept, so control cannot be handed to a mistyped address.', 'Yeni sahibin kabul etmesi gerekir; böylece yetki yanlış yazılmış bir adrese geçmez.', '新所有者必须接受，避免控制权转移到误输入的地址。')],
    [t('Works with transfer-fee tokens', 'Transfer ücretli tokenla çalışır', '支持收取转账费的代币'), t('The buyback still completes if the token takes a fee on each transfer.', 'Token her transferde ücret kesse de geri alım tamamlanır.', '即使代币每次转账都会收取费用，回购仍会完成。')],
  ];
  const n = (value: string) => groupDigits(value, lang);
  const stats = [
    [t('Buybacks', 'Geri alım sayısı', '回购次数'), n(flywheel.onChainStats.epochs)],
    [t('BNB received', 'Gelen BNB', '收到的 BNB'), n(fromWei(flywheel.onChainStats.totalBnbProcessed, 4))],
    [t('BNB spent on buyback', 'Geri alıma giden BNB', '用于回购的 BNB'), n(fromWei(flywheel.onChainStats.totalBuybackBnb, 4))],
    [t('$PQA burned by splitter', 'Splitter’ın yaktığı $PQA', 'Splitter 销毁的 $PQA'), n(fromWei(flywheel.onChainStats.totalPqaBurned, 2))],
  ];

  return (
    <section className="border-2 border-ink bg-paper" data-testid="section-flywheel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink bg-rose px-4 py-3">
        <h2 className="display text-3xl">{live ? t('Automated buyback splitter', 'Otomatik geri alım dağıtıcısı', '自动回购分配器') : t('Buyback splitter on BSC testnet', 'BSC testnet’te geri alım dağıtıcısı', 'BSC 测试网上的回购分配器')}</h2>
        <p className={`border-2 border-ink px-3 py-1 text-sm font-bold ${live ? 'bg-teal text-paper' : 'bg-paper'}`} data-testid="pill-flywheel">
          {live ? t('Live on chain', 'Zincirde canlı', '已在链上运行') : t('Testnet only, not on mainnet', 'Yalnızca testnet, mainnet’te değil', '仅限测试网，未上主网')}
        </p>
      </div>

      <div className="space-y-4 p-4">
        {live && flywheel.splitterAddress ? (
          <a className="link mono inline-flex min-h-11 items-center gap-1 break-all text-sm" href={`https://bscscan.com/address/${flywheel.splitterAddress}`} target="_blank" rel="noopener noreferrer" data-testid="link-splitter">
            {flywheel.splitterAddress}<ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
          </a>
        ) : (
          <div className="space-y-3">
            <p className="max-w-[75ch] text-sm font-bold" data-testid="text-flywheel-staged">
              {t('The PQABuybackSplitter contract is deployed on BSC testnet, not on mainnet. No mainnet protocol revenue flows through it, and live $PQA burns stay on BNB Smart Chain mainnet. It has not been audited.', 'PQABuybackSplitter sözleşmesi BSC testnet’te dağıtıldı, mainnet’te değil. İçinden hiçbir mainnet protokol geliri geçmiyor; canlı $PQA yakımları BNB Smart Chain mainnet’te kalıyor. Denetimden geçmedi.', 'PQABuybackSplitter 合约已部署到 BSC 测试网，未部署到主网。没有主网协议收入经由该合约流转，实际的 $PQA 销毁仍在 BNB Smart Chain 主网上进行。该合约未经审计。')}
            </p>
            <TestnetContractCard contract={TESTNET_CONTRACTS.splitter} className="max-w-xl" />
            <p className="max-w-xl border-2 border-dashed border-ink p-3 text-sm" data-testid="note-tpqa">
              {t('The testnet splitter uses tPQA, a testnet stand-in for $PQA with no value. It is not the $PQA token.', 'Testnet dağıtıcısı, $PQA’nın değeri olmayan testnet temsili tPQA’yı kullanır. tPQA, $PQA tokenı değildir.', '测试网分配器使用 tPQA，它是 $PQA 在测试网上的替代代币，没有任何价值，并非 $PQA 代币。')}{' '}
              <a className="link inline-flex min-h-11 items-center gap-1" href={testnetScanUrl(TESTNET_CONTRACTS.tpqa.address)} target="_blank" rel="noopener noreferrer" title={TESTNET_CONTRACTS.tpqa.address} data-testid="link-tpqa">
                {t('tPQA on BscScan (testnet)', 'BscScan’de tPQA (testnet)', '在 BscScan（测试网）查看 tPQA')}<ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
              </a>
            </p>
          </div>
        )}

        <p className="max-w-[75ch] text-lg font-bold" data-testid="text-split-explained">
          {live
            ? t(`${pct(buybackBps)} of protocol revenue goes to buying back $PQA, and 100% of every bought-back token is permanently burned.`, `Protokol gelirinin ${pct(buybackBps)}’si $PQA geri alımına ayrılır ve geri alınan tokenların %100’ü kalıcı olarak yakılır.`, `协议收入的 ${pct(buybackBps)} 用于回购 $PQA，所有回购的代币（100%）都会被永久销毁。`)
            : t('50% of planned protocol revenue goes to buying back $PQA, and 100% of every bought-back token is permanently burned.', 'Planlanan protokol gelirinin %50’si $PQA geri alımına ayrılır ve geri alınan tokenların %100’ü kalıcı olarak yakılır.', '计划中的协议收入有 50% 用于回购 $PQA，所有回购的代币（100%）都会被永久销毁。')}
        </p>
        <div className="flex h-10 border-2 border-ink" aria-hidden="true">
          {shares.map((s) => <div key={s.key} className={`mono flex items-center justify-center overflow-hidden text-sm font-bold ${s.color}`} style={{ width: `${s.bps / 100}%` }}>{pct(s.bps)}</div>)}
        </div>
        <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm" data-testid="list-split">
          {shares.map((s) => (
            <li key={s.key} className="flex items-center gap-2"><span className={`size-3 ${s.color}`} aria-hidden="true" /><span className="mono font-bold">{pct(s.bps)}</span>{s.label}</li>
          ))}
        </ul>

        {live && (
          <dl className="grid gap-px border-2 border-ink bg-ink sm:grid-cols-4" data-testid="stats-flywheel">
            {stats.map(([label, value]) => (
              <div key={label} className="bg-card p-3"><dt className="text-xs font-bold">{label}</dt><dd className="mono break-all text-lg font-bold">{value}</dd></div>
            ))}
          </dl>
        )}
      </div>

      <h3 className="border-t-2 border-ink px-4 pt-3 font-bold">{live ? t('Revenue sources', 'Gelir kaynakları', '收入来源') : t('Planned revenue sources', 'Planlanan gelir kaynakları', '计划收入来源')}</h3>
      <ul className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        {REVENUE_SOURCES.map(({ tag }) => (
          <li key={tag} className="border-2 border-ink bg-card p-3" data-testid={`card-source-${tag}`}>
            <p className="font-bold">{sources[tag].name}</p>
            <p className="mt-1 text-sm">{sources[tag].text}</p>
          </li>
        ))}
      </ul>

      <div className="border-t-2 border-ink p-4">
        <Disclosure testId="details-splitter" title={t('Technical details', 'Teknik ayrıntılar', '技术详情')} hint={t('Safety rules written into the PQABuybackSplitter contract.', 'PQABuybackSplitter sözleşmesine yazılan güvenlik kuralları.', '写入 PQABuybackSplitter 合约的安全规则。')}>
          <dl className="space-y-3 text-sm" data-testid="strip-invariants">
            {rules.map(([term, text]) => (
              <div key={term}><dt className="font-bold">{term}</dt><dd>{text}</dd></div>
            ))}
          </dl>
        </Disclosure>
      </div>
    </section>
  );
}
