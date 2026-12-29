// Live $PQA buyback and burn tracker. The numbers come from BSC Mainnet through /api/token/burns.
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Flame } from 'lucide-react';
import { FlywheelSection } from '@/components/flywheel-section';
import { BURN_ADDRESS, PQA_TOKEN_ADDRESS, fetchBurns, groupDigits, ledgerView } from '@/lib/burns';
import { localeFor, useLang, usePageMeta } from '@/lib/i18n';

const SCAN = 'https://bscscan.com';

export default function BurnsPage() {
  const { t, lang } = useLang();
  usePageMeta(t('$PQA Token & Burns | Post-Quantum Agents', '$PQA Token ve Yakımlar | Post-Quantum Agents', '$PQA 代币与销毁 | Post-Quantum Agents'), t('The $PQA contract address, completed on-chain burns with transaction links, and what is planned next.', '$PQA sözleşme adresi, işlem bağlantılarıyla tamamlanmış zincir üstü yakımlar ve sırada ne planlandığı.', '$PQA 合约地址、附有交易链接的已完成链上销毁，以及后续计划。'));
  const query = useQuery({ queryKey: ['pqa-burns'], queryFn: fetchBurns, refetchInterval: 60_000, retry: 1 });
  const loading = query.isPending;
  const view = query.data ?? ledgerView();
  const source = query.isError && query.data ? 'stale-cache' : view.source;
  const n = (value: string) => groupDigits(value, lang);
  const pct = lang === 'tr' ? `%${n(view.percent)}` : `${n(view.percent)}%`;
  const updated = view.updatedAt && new Date(view.updatedAt).toLocaleString(localeFor(lang), { dateStyle: 'medium', timeStyle: 'medium' });
  const status = loading
    ? { dot: 'bg-ink', text: t('Reading BSC Mainnet…', 'BSC Mainnet okunuyor…', '正在读取 BSC 主网…') }
    : {
      'live': { dot: 'bg-teal', text: t('Live from BSC Mainnet', 'BSC Mainnet’ten canlı', '来自 BSC 主网的实时数据') },
      'stale-cache': { dot: 'bg-saffron', text: t('Cached: BSC Mainnet did not answer the latest read', 'Önbellek: BSC Mainnet son okumaya yanıt vermedi', '缓存数据：BSC 主网未响应最近一次读取请求') },
      'ledger-fallback': { dot: 'bg-madder', text: t('Fallback: figures computed from the burn ledger below, not read live', 'Yedek: rakamlar canlı okunmadı, aşağıdaki yakım defterinden hesaplandı', '备用数据：以下数字根据销毁账本计算，并非实时读取') },
    }[source];

  return (
    <div className="wrap space-y-6 py-8" data-testid="view-burns">
      <header>
        <h1 className="display text-3xl sm:text-5xl">{t('$PQA Token & Burns', '$PQA Token ve Yakımlar', '$PQA 代币与销毁')}</h1>
        <p role="status" className="mt-3 flex flex-wrap items-center gap-2 text-sm font-bold" data-testid="text-burn-status">
          <span className={`size-3 rounded-full ${status.dot}`} aria-hidden="true" />
          {status.text}
          {updated && <span className="font-normal">· {t('Last update', 'Son güncelleme', '最后更新')}: <span className="mono">{updated}</span></span>}
        </p>
      </header>

      <div className="space-y-6" data-testid="section-live">
      <h2 className="display text-3xl sm:text-4xl">{t('Live now', 'Şu an canlı', '当前实时数据')}</h2>
      <section className="border-2 border-ink bg-card p-5">
        <h3 className="font-bold">{t('Contract address (BNB Smart Chain)', 'Sözleşme adresi (BNB Smart Chain)', '合约地址（BNB Smart Chain）')}</h3>
        <p className="mono mt-1 select-all break-all text-sm" data-testid="text-burns-ca">{PQA_TOKEN_ADDRESS}</p>
        <a className="link inline-flex min-h-11 items-center gap-1" href={`${SCAN}/token/${PQA_TOKEN_ADDRESS}`} target="_blank" rel="noopener noreferrer" data-testid="link-burns-token">{t('View token on BscScan', 'Tokenı BscScan’de gör', '在 BscScan 查看代币')}<ArrowUpRight className="size-4" aria-hidden="true" /></a>
      </section>

      <section className="border-2 border-ink bg-ink p-5 text-paper sm:p-8">
        <p className="flex items-center gap-2 font-bold"><Flame className="size-5 text-rose" aria-hidden="true" />{t('Total burned', 'Toplam yakılan', '累计销毁量')}</p>
        <p className="mono mt-2 break-all text-4xl font-bold sm:text-6xl" data-testid="text-total-burned">{loading ? '…' : n(view.burned)} <span className="text-xl">$PQA</span></p>
        <p className="mt-2 text-lg"><span className="mono bg-madder px-2 py-0.5 font-bold" data-testid="text-burn-percent">{loading ? '…' : pct}</span> {t('of the fixed 1,000,000,000 supply', '/ sabit 1.000.000.000 arz', '占固定供应量 1,000,000,000')}</p>
      </section>

      <dl className="grid gap-px border-2 border-ink bg-ink sm:grid-cols-2">
        <div className="bg-rose p-4">
          <dt className="text-sm font-bold">{t('Net remaining supply', 'Kalan net arz', '净剩余供应量')}</dt>
          <dd className="mono break-all text-2xl font-bold" data-testid="text-net-supply">{loading ? '…' : n(view.net)}</dd>
          <dd className="text-xs">{t('Total supply minus the burn address balance', 'Toplam arz eksi yakım adresi bakiyesi', '总供应量减去销毁地址余额')}</dd>
        </div>
        <div className="bg-card p-4">
          <dt className="text-sm font-bold">{t('Total supply (on chain)', 'Toplam arz (zincirde)', '总供应量（链上）')}</dt>
          <dd className="mono break-all text-2xl font-bold">{loading ? '…' : n(view.totalSupply)}</dd>
          <dd className="text-xs">{source === 'ledger-fallback' ? t('Assumed: not read from the chain', 'Varsayım: zincirden okunmadı', '估算值：未从链上读取') : t('Tokens at the burn address still count here', 'Yakım adresindeki tokenlar burada hâlâ sayılır', '销毁地址中的代币仍计入此处')}</dd>
        </div>
      </dl>

      <section className="border-2 border-ink bg-card p-5">
        <h3 className="display text-2xl">{t('What happens to bought-back tokens', 'Geri alınan tokenlara ne olur', '回购的代币如何处理')}</h3>
        <p className="mt-2 max-w-[70ch]">{t('The project’s policy: 100% of the $PQA it buys back is sent to the burn address, where nobody can spend it. This page shows what is already on chain. It does not promise future buybacks or any price, and it is not investment advice.', 'Projenin politikası: geri aldığı $PQA’nın %100’ü yakım adresine gönderilir; oradan kimse harcayamaz. Bu sayfa zincirde zaten olanı gösterir. Gelecekte geri alım ya da fiyat sözü vermez, yatırım tavsiyesi değildir.', '项目政策：回购的 $PQA 将 100% 发送到销毁地址，任何人都无法从中支出。本页面展示链上已有的数据。不承诺未来回购或任何价格，也不构成投资建议。')}</p>
        <p className="mt-3 flex flex-wrap gap-x-5">
          <a className="link inline-flex min-h-11 items-center gap-1" href={`${SCAN}/token/${PQA_TOKEN_ADDRESS}?a=${BURN_ADDRESS}`} target="_blank" rel="noopener noreferrer" data-testid="link-burn-address">{t('Burn address on BscScan', 'BscScan’de yakım adresi', '在 BscScan 查看销毁地址')}<ArrowUpRight className="size-4" aria-hidden="true" /></a>
          <span className="mono inline-flex min-h-11 items-center break-all text-sm">{BURN_ADDRESS}</span>
        </p>
      </section>

      <section className="border-2 border-ink bg-card" data-testid="section-ledger">
        <h3 className="display border-b-2 border-ink bg-rose px-4 py-3 text-2xl">{t('Burn ledger: check each transaction', 'Yakım defteri: her işlemi kontrol et', '销毁账本：逐笔核查交易')}</h3>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead>
              <tr className="border-b-2 border-ink">
                {[t('Burn #', 'Yakım #', '销毁 #'), t('Amount ($PQA)', 'Miktar ($PQA)', '数量（$PQA）'), t('Block', 'Blok', '区块'), t('Date (UTC)', 'Tarih (UTC)', '日期（UTC）'), t('Transaction', 'İşlem', '交易')].map((h) => <th key={h} scope="col" className="px-4 py-3">{h}</th>)}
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
            {view.matches ? t('The listed burns add up exactly to the burn address balance.', 'Listedeki yakımların toplamı yakım adresi bakiyesine tam olarak eşit.', '列出的销毁总额与销毁地址余额完全相符。') : t('The burn address balance differs from the listed total. The ledger may not include the latest transfer.', 'Yakım adresi bakiyesi listedeki toplamdan farklı. Defter son transferi içermiyor olabilir.', '销毁地址余额与列出的总额不一致。账本可能未包含最新转账。')}
          </p>
        )}
      </section>

      </div>

      <FlywheelSection flywheel={view.flywheel} />
    </div>
  );
}
