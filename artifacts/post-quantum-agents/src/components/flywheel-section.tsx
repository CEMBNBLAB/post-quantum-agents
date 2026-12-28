// /burns: how protocol revenue is meant to reach the burn address, through PQABuybackSplitter.
import { ArrowUpRight } from 'lucide-react';
import { REVENUE_SOURCES, fromWei, groupDigits, type Flywheel, type RevenueTag } from '@/lib/burns';
import { useLang } from '@/lib/i18n';

export function FlywheelSection({ flywheel }: { flywheel: Flywheel }) {
  const { t, lang } = useLang();
  const live = flywheel.status === 'live';
  const { buybackBps, devBps, relayerBps } = flywheel.split;
  const pct = (bps: number) => (lang === 'tr' ? `%${bps / 100}` : `${bps / 100}%`);
  const shares = [
    { key: 'buyback', bps: buybackBps, color: 'bg-madder text-paper', label: t('Buyback & burn $PQA', '$PQA geri alım ve yakım') },
    { key: 'dev', bps: devBps, color: 'bg-ink text-paper', label: t('Development treasury', 'Geliştirme hazinesi') },
    { key: 'relayer', bps: relayerBps, color: 'bg-teal text-paper', label: t('Relayer pool', 'Aktarıcı havuzu') },
  ];
  const sources: Record<RevenueTag, { name: string; text: string }> = {
    LAUNCHPAD: { name: 'Quantum Launchpad', text: t('Platform fees from token launches and curve trades.', 'Token lansmanı ve eğri işlemlerinden platform ücretleri.') },
    PQ_NFT: { name: t('Post-Quantum NFTs', 'Post-Quantum NFT’ler'), text: t('Fees from post-quantum NFT mints and sales.', 'Post-quantum NFT basım ve satış ücretleri.') },
    PRO_API: { name: 'Agent Studio Pro', text: t('Paid Agent Studio and API plans.', 'Ücretli Agent Studio ve API planları.') },
    B2B_AUDIT: { name: t('B2B Quantum Audits', 'Kurumsal kuantum denetimleri'), text: t('Quantum-risk audits for businesses.', 'İşletmeler için kuantum riski denetimleri.') },
  };
  const invariants = [
    t('25% Min Burn Floor', 'En az %25 yakım tabanı'),
    t('24h Bounded Timelock', '24 saatlik sınırlı zaman kilidi'),
    t('2-Step Ownership', '2 adımlı sahiplik devri'),
    t('Fee-on-Transfer Safe', 'Transfer ücretli tokenla güvenli'),
  ];
  const n = (value: string) => groupDigits(value, lang);
  const stats = [
    [t('Buybacks', 'Geri alım sayısı'), n(flywheel.onChainStats.epochs)],
    [t('BNB received', 'Gelen BNB'), n(fromWei(flywheel.onChainStats.totalBnbProcessed, 4))],
    [t('BNB spent on buyback', 'Geri alıma giden BNB'), n(fromWei(flywheel.onChainStats.totalBuybackBnb, 4))],
    [t('$PQA burned by splitter', 'Splitter’ın yaktığı $PQA'), n(fromWei(flywheel.onChainStats.totalPqaBurned, 2))],
  ];

  return (
    <section className="border-2 border-ink bg-paper" data-testid="section-flywheel">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink bg-rose px-4 py-3">
        <h2 className="display text-2xl">{t('Protocol Revenue Flywheel (PQABuybackSplitter)', 'Protokol Gelir Çarkı (PQABuybackSplitter)')}</h2>
        <p className={`border-2 border-ink px-3 py-1 text-sm font-bold ${live ? 'bg-teal text-paper' : 'bg-paper'}`} data-testid="pill-flywheel">
          {live ? t('Live On-Chain', 'Zincirde canlı') : t('Staged · Verified', 'Hazırda · Doğrulandı')}
        </p>
      </div>

      <div className="space-y-4 p-4">
        {live && flywheel.splitterAddress ? (
          <a className="link mono inline-flex min-h-11 items-center gap-1 break-all text-sm" href={`https://bscscan.com/address/${flywheel.splitterAddress}`} target="_blank" rel="noopener noreferrer" data-testid="link-splitter">
            {flywheel.splitterAddress}<ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
          </a>
        ) : (
          <p className="max-w-[75ch] text-sm font-bold" data-testid="text-flywheel-staged">
            {t('The contract is not deployed and no revenue flows through it yet. “Verified” means it passes this project’s own tests; it has not been audited.', 'Sözleşme henüz dağıtılmadı ve içinden gelir geçmiyor. “Doğrulandı”, projenin kendi testlerinden geçtiği anlamına gelir; bağımsız denetimden geçmedi.')}
          </p>
        )}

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

      <h3 className="border-t-2 border-ink px-4 pt-3 font-bold">{live ? t('Revenue sources', 'Gelir kaynakları') : t('Planned revenue sources', 'Planlanan gelir kaynakları')}</h3>
      <ul className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        {REVENUE_SOURCES.map(({ tag }) => (
          <li key={tag} className="border-2 border-ink bg-card p-3" data-testid={`card-source-${tag}`}>
            <p className="font-bold">{sources[tag].name}</p>
            <p className="mt-1 text-sm">{sources[tag].text}</p>
          </li>
        ))}
      </ul>

      <ul className="flex flex-wrap gap-px border-t-2 border-ink bg-ink" data-testid="strip-invariants">
        {invariants.map((text) => <li key={text} className="flex-1 basis-48 bg-rose px-4 py-3 text-center text-sm font-bold">{text}</li>)}
      </ul>
    </section>
  );
}
