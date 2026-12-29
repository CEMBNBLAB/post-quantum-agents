// The launchpad board: the leading token, search and filters, and every token as a card.
import { useState } from 'react';
import { Search } from 'lucide-react';
import { useLang } from '@/lib/i18n';
import { marketCap, progress, type Params, type Token } from '@/lib/onchain/curve';
import { Avatar, PqBadge, Progress, tone, useNumbers } from './shared';
import { TaxBadges } from './tax';

type Filter = 'trending' | 'new' | 'soon' | 'graduated' | 'pq';

const byReserve = (a: Token, b: Token) => (b.bnbReserve > a.bnbReserve ? 1 : b.bnbReserve < a.bnbReserve ? -1 : 0);

function King({ params, unit, token, onOpen }: { params: Params; unit: string; token: Token; onOpen: () => void }) {
  const { t } = useLang();
  const { n } = useNumbers();
  const pct = progress(params, token);
  return (
    <section className="border-2 border-ink bg-ink text-paper" data-testid="card-king">
      <div className="selvedge h-3" />
      <div className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:p-7">
        <Avatar token={token} className="size-28 !border-paper" />
        <div className="min-w-0 flex-1">
          <p className="inline-block bg-rose px-2 py-0.5 text-sm font-bold text-ink">{t('Quantum King', 'Kuantum Kralı', '量子之王')}</p>
          <h2 className="display mt-2 break-words text-3xl sm:text-5xl">{token.name} <span className="mono text-lg">${token.symbol}</span></h2>
          <p className="mt-2 flex flex-wrap items-center gap-3 text-sm">
            <span>{t('Market cap', 'Piyasa değeri', '市值')} <span className="mono font-bold">{n(marketCap(params, token))} {unit}</span></span>
            {token.pqVerified && <span className="bg-paper"><PqBadge verified /></span>}
            {token.tax && <TaxBadges tax={token.tax} />}
          </p>
          <p className="mb-1 mt-3 flex justify-between text-sm font-bold"><span>{t('Graduation', 'Mezuniyet', '毕业')}</span><span className="mono">{n(pct)}%</span></p>
          <div className="text-ink"><Progress value={pct} label={t('Graduation progress', 'Mezuniyet ilerlemesi', '毕业进度')} /></div>
        </div>
        <button type="button" className="btn shrink-0 !border-paper bg-paper text-ink hover:bg-rose" onClick={onOpen} data-testid="button-king-trade">{t('Trade', 'İşlem yap', '交易')}</button>
      </div>
    </section>
  );
}

export function Board({ paramsOf, unit = 'tBNB', tokens, onOpen, onCreate }: { paramsOf: (token: Token) => Params; unit?: string; tokens: Token[]; onOpen: (token: Token) => void; onCreate: () => void }) {
  const { t } = useLang();
  const { n } = useNumbers();
  const [filter, setFilter] = useState<Filter>('trending');
  const [query, setQuery] = useState('');
  const open = tokens.filter((x) => !x.graduated);
  const king = [...(open.length ? open : tokens)].sort(byReserve)[0];
  const sorted: Record<Filter, Token[]> = {
    trending: [...tokens].sort((a, b) => b.lastTradeAt - a.lastTradeAt || b.trades - a.trades),
    new: [...tokens].sort((a, b) => b.createdAt - a.createdAt),
    soon: [...open].sort(byReserve),
    graduated: tokens.filter((x) => x.graduated),
    pq: tokens.filter((x) => x.pqVerified),
  };
  const q = query.trim().toLowerCase();
  const shown = sorted[filter].filter((x) => !q || `${x.name} ${x.symbol} ${x.address}`.toLowerCase().includes(q));
  const filters: [Filter, string][] = [['trending', t('Trending', 'Hareketli', '热门')], ['new', t('New', 'Yeni', '最新')], ['soon', t('Graduating Soon', 'Mezuniyete Yakın', '即将毕业')], ['graduated', t('Graduated', 'Mezun', '已毕业')], ['pq', t('PQ-Verified', 'PQ-Verified', '后量子验证')]];

  return (
    <div className="wrap space-y-6 py-8">
      {king && <King params={paramsOf(king)} unit={unit} token={king} onOpen={() => onOpen(king)} />}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <label className="relative block lg:w-72">
          <span className="sr-only">{t('Search tokens', 'Token ara', '搜索代币')}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2" aria-hidden="true" />
          <input className="field !pl-9" type="search" placeholder={t('Search name, ticker, address', 'Ad, kısaltma, adres ara', '搜索名称、代号或地址')} value={query} onChange={(e) => setQuery(e.target.value)} data-testid="input-search" />
        </label>
        <div className="flex flex-1 flex-wrap gap-2" role="group" aria-label={t('Sort and filter', 'Sırala ve filtrele', '排序和筛选')}>
          {filters.map(([key, label]) => <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} data-testid={`filter-${key}`} className={`min-h-11 border-2 border-ink px-3 text-sm font-bold ${filter === key ? 'bg-ink text-paper' : ''}`}>{label}</button>)}
        </div>
        <button type="button" className="btn btn-ink !border-madder !bg-madder" onClick={onCreate} data-testid="button-launch-token">{t('Launch Quantum Token', 'Kuantum Token Başlat', '发射量子代币')}</button>
      </div>
      {shown.length === 0 ? (
        <p className="border-2 border-dashed border-ink p-8 text-center" data-testid="text-no-tokens">{tokens.length ? t('No token matches.', 'Eşleşen token yok.', '没有匹配的代币。') : t('Testnet preview: no tokens launched yet. Yours can be the first.', 'Testnet önizlemesi: henüz token yok. İlki seninki olabilir.', '测试网预览：尚未发射任何代币。你可以成为第一个。')}</p>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="grid-tokens">
          {shown.map((x) => (
            <li key={x.address}>
              <button type="button" onClick={() => onOpen(x)} data-testid={`card-token-${x.symbol}`} className="group flex h-full w-full flex-col border-2 border-ink bg-card text-left transition-transform hover:-translate-y-1">
                <span className={`block h-2 w-full ${tone[x.color]}`} />
                <span className="flex gap-3 p-4">
                  <Avatar token={x} />
                  <span className="min-w-0">
                    <span className="display block break-words text-xl">{x.name}</span>
                    <span className="mono block text-sm">${x.symbol}</span>
                    <span className="mt-1 flex flex-wrap gap-1"><PqBadge verified={x.pqVerified} /><TaxBadges tax={x.tax} /></span>
                  </span>
                </span>
                {x.description && <span className="line-clamp-2 break-words px-4 text-sm text-muted-foreground">{x.description}</span>}
                <span className="mt-auto block w-full p-4">
                  <span className="mb-1 flex justify-between gap-2 text-sm"><span>{t('MC', 'MC', '市值')} <b className="mono">{n(marketCap(paramsOf(x), x))} {unit}</b></span><b className="mono">{x.graduated ? t('Graduated', 'Mezun', '已毕业') : `${n(progress(paramsOf(x), x))}%`}</b></span>
                  <Progress value={progress(paramsOf(x), x)} label={t('Graduation progress', 'Mezuniyet ilerlemesi', '毕业进度')} />
                  <span className="mt-3 block border-2 border-ink py-2 text-center text-sm font-bold group-hover:bg-ink group-hover:text-paper">{x.graduated ? t('View', 'Gör', '查看') : t('Trade', 'İşlem yap', '交易')}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
