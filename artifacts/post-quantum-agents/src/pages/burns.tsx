// Live $PQA buyback and burn tracker. The numbers come from BSC Mainnet through /api/token/burns.
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Flame } from 'lucide-react';
import { FlywheelSection } from '@/components/flywheel-section';
import { BURN_ADDRESS, PQA_TOKEN_ADDRESS, fetchBurns, groupDigits, ledgerView } from '@/lib/burns';
import { useLang, usePageMeta } from '@/lib/i18n';

const SCAN = 'https://bscscan.com';

export default function BurnsPage() {
  const { t, lang } = useLang();
  usePageMeta(t('$PQA Burn Tracker | Post-Quantum Agents', '$PQA Yakım Takibi | Post-Quantum Agents'), t('Live $PQA buyback and burn figures from BSC Mainnet, with the verified burn ledger.', 'BSC Mainnet’ten canlı $PQA geri alım ve yakım rakamları, doğrulanmış yakım defteriyle.'));
  const query = useQuery({ queryKey: ['pqa-burns'], queryFn: fetchBurns, refetchInterval: 60_000, retry: 1 });
  const loading = query.isPending;
  const view = query.data ?? ledgerView();
  const source = query.isError && query.data ? 'stale-cache' : view.source;
  const n = (value: string) => groupDigits(value, lang);
  const pct = lang === 'tr' ? `%${n(view.percent)}` : `${n(view.percent)}%`;
  const updated = view.updatedAt && new Date(view.updatedAt).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { dateStyle: 'medium', timeStyle: 'medium' });
  const status = loading
    ? { dot: 'bg-ink', text: t('Reading BSC Mainnet…', 'BSC Mainnet okunuyor…') }
    : {
      'live': { dot: 'bg-teal', text: t('Live from BSC Mainnet', 'BSC Mainnet’ten canlı') },
      'stale-cache': { dot: 'bg-saffron', text: t('Cached: BSC Mainnet did not answer the latest read', 'Önbellek: BSC Mainnet son okumaya yanıt vermedi') },
      'ledger-fallback': { dot: 'bg-madder', text: t('Fallback: figures computed from the burn ledger below, not read live', 'Yedek: rakamlar canlı okunmadı, aşağıdaki yakım defterinden hesaplandı') },
    }[source];

  return (
    <div className="wrap space-y-6 py-8" data-testid="view-burns">
      <header>
        <h1 className="display text-3xl sm:text-5xl">{t('Live $PQA Buyback & Burn Tracker', 'Canlı $PQA Geri Alım ve Yakım Takibi')}</h1>
        <p role="status" className="mt-3 flex flex-wrap items-center gap-2 text-sm font-bold" data-testid="text-burn-status">
          <span className={`size-3 rounded-full ${status.dot}`} aria-hidden="true" />
          {status.text}
          {updated && <span className="font-normal">· {t('Last update', 'Son güncelleme')}: <span className="mono">{updated}</span></span>}
        </p>
      </header>

      <section className="border-2 border-ink bg-ink p-5 text-paper sm:p-8">
        <p className="flex items-center gap-2 font-bold"><Flame className="size-5 text-rose" aria-hidden="true" />{t('Total burned', 'Toplam yakılan')}</p>
        <p className="mono mt-2 break-all text-4xl font-bold sm:text-6xl" data-testid="text-total-burned">{loading ? '…' : n(view.burned)} <span className="text-xl">$PQA</span></p>
        <p className="mt-2 text-lg"><span className="mono bg-madder px-2 py-0.5 font-bold" data-testid="text-burn-percent">{loading ? '…' : pct}</span> {t('of the fixed 1,000,000,000 supply', '/ sabit 1.000.000.000 arz')}</p>
      </section>

      <dl className="grid gap-px border-2 border-ink bg-ink sm:grid-cols-2">
        <div className="bg-rose p-4">
          <dt className="text-sm font-bold">{t('Net remaining supply', 'Kalan net arz')}</dt>
          <dd className="mono break-all text-2xl font-bold" data-testid="text-net-supply">{loading ? '…' : n(view.net)}</dd>
          <dd className="text-xs">{t('Total supply minus the burn address balance', 'Toplam arz eksi yakım adresi bakiyesi')}</dd>
        </div>
        <div className="bg-card p-4">
          <dt className="text-sm font-bold">{t('Total supply (on chain)', 'Toplam arz (zincirde)')}</dt>
          <dd className="mono break-all text-2xl font-bold">{loading ? '…' : n(view.totalSupply)}</dd>
          <dd className="text-xs">{source === 'ledger-fallback' ? t('Assumed: not read from the chain', 'Varsayım: zincirden okunmadı') : t('Tokens at the burn address still count here', 'Yakım adresindeki tokenlar burada hâlâ sayılır')}</dd>
        </div>
      </dl>

      <section className="border-2 border-ink bg-card p-5">
        <h2 className="display text-2xl">{t('100% Buyback & Burn Policy', '%100 Geri Alım ve Yakım Politikası')}</h2>
        <p className="mt-2 max-w-[70ch]">{t('The project’s policy: 100% of the $PQA it buys back is sent to the burn address, where nobody can spend it. This page shows what is already on chain. It does not promise future buybacks or any price, and it is not investment advice.', 'Projenin politikası: geri aldığı $PQA’nın %100’ü yakım adresine gönderilir; oradan kimse harcayamaz. Bu sayfa zincirde zaten olanı gösterir. Gelecekte geri alım ya da fiyat sözü vermez, yatırım tavsiyesi değildir.')}</p>
        <p className="mt-3 flex flex-wrap gap-x-5">
          <a className="link inline-flex min-h-11 items-center gap-1" href={`${SCAN}/token/${PQA_TOKEN_ADDRESS}?a=${BURN_ADDRESS}`} target="_blank" rel="noopener noreferrer" data-testid="link-burn-address">{t('Burn address on BscScan', 'BscScan’de yakım adresi')}<ArrowUpRight className="size-4" aria-hidden="true" /></a>
          <span className="mono inline-flex min-h-11 items-center break-all text-sm">{BURN_ADDRESS}</span>
        </p>
      </section>

      <section className="border-2 border-ink bg-card" data-testid="section-ledger">
        <h2 className="display border-b-2 border-ink bg-rose px-4 py-3 text-2xl">{t('Verified Burn Ledger', 'Doğrulanmış Yakım Defteri')}</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead>
              <tr className="border-b-2 border-ink">
                {[t('Burn #', 'Yakım #'), t('Amount ($PQA)', 'Miktar ($PQA)'), t('Block', 'Blok'), t('Date (UTC)', 'Tarih (UTC)'), t('Transaction', 'İşlem')].map((h) => <th key={h} scope="col" className="px-4 py-3">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {view.burns.map((b) => (
                <tr key={b.tx} className="border-b border-ink/20" data-testid={`row-burn-${b.index}`}>
                  <th scope="row" className="mono px-4 py-3">#{b.index}</th>
                  <td className="mono px-4 py-3 font-bold">{n(b.amount)}</td>
                  <td className="mono px-4 py-3">{b.block}</td>
                  <td className="mono whitespace-nowrap px-4 py-3">{b.date}</td>
                  <td className="px-4 py-3"><a className="link mono" href={`${SCAN}/tx/${b.tx}`} target="_blank" rel="noopener noreferrer" data-testid={`link-burn-tx-${b.index}`}>{b.tx.slice(0, 10)}…{b.tx.slice(-6)}</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {view.matches !== null && (
          <p className={`border-t-2 border-ink p-4 text-sm font-bold ${view.matches ? 'text-teal' : 'text-madder'}`} data-testid="text-ledger-match">
            {view.matches ? t('The listed burns add up exactly to the burn address balance.', 'Listedeki yakımların toplamı yakım adresi bakiyesine tam olarak eşit.') : t('The burn address balance differs from the listed total. The ledger may not include the latest transfer.', 'Yakım adresi bakiyesi listedeki toplamdan farklı. Defter son transferi içermiyor olabilir.')}
          </p>
        )}
      </section>

      <FlywheelSection flywheel={view.flywheel} />
    </div>
  );
}
