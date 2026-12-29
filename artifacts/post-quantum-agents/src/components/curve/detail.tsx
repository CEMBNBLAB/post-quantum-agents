import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { useLang } from '@/lib/i18n';
import { TESTNET } from '@/lib/onchain/account';
import { CURVE_SUPPLY, marketCap, progress, readTrades, type Params, type Token } from '@/lib/onchain/curve';
import { BONDING_CURVE } from '@/lib/onchain/bonding-curve-deployment';
import { CurveChart } from './chart';
import { TradePanel } from './trade';
import { RewardsPanel, TaxBadges, TaxCard } from './tax';
import { Avatar, PqBadge, Progress, useNumbers, type WalletState } from './shared';

const link = (path: string, label: string) => (
  <a className="link mono inline-flex min-h-11 items-center gap-1 text-sm" href={`${TESTNET.explorer}/${path}`} target="_blank" rel="noopener noreferrer">{label}<ArrowUpRight className="size-4" aria-hidden="true" /></a>
);

export function Detail({ params, token, state, onBack, onTraded }: { params: Params; token: Token; state: WalletState; onBack: () => void; onTraded: () => void }) {
  const { t } = useLang();
  const { n, bnb, amount, date } = useNumbers();
  const trades = useQuery({ queryKey: ['trades', token.address], queryFn: () => readTrades(BONDING_CURVE.address, token.address, BONDING_CURVE.deployBlock), refetchInterval: 20_000 });
  const pct = progress(params, token);
  const stats: [string, string][] = [
    [t('Market cap', 'Piyasa değeri', '市值'), `${n(marketCap(params, token))} tBNB`],
    [t('tBNB reserve', 'tBNB rezervi', 'tBNB 储备'), bnb(token.bnbReserve)],
    [t('Left on curve', 'Eğride kalan', '曲线剩余'), amount(CURVE_SUPPLY - token.tokensSold)],
    [t('Volume', 'Hacim', '交易量'), `${bnb(token.volume)} tBNB`],
    [t('Trades', 'İşlem', '交易笔数'), n(token.trades)],
    [t('Created', 'Oluşturulma', '创建时间'), date(token.createdAt)],
  ];
  return (
    <div className="wrap py-8" data-testid="view-token">
      <button type="button" className="link inline-flex min-h-11 items-center gap-2" onClick={onBack} data-testid="button-back"><ArrowLeft className="size-4" /> {t('All tokens', 'Tüm tokenlar', '所有代币')}</button>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <Avatar token={token} className="size-20" />
        <div className="min-w-0">
          <h2 className="display break-words text-3xl sm:text-4xl">{token.name} <span className="mono text-lg">${token.symbol}</span></h2>
          <div className="mt-2 flex flex-wrap items-center gap-2"><PqBadge verified={token.pqVerified} /><TaxBadges tax={token.tax} /><span className="border-2 border-ink px-1.5 py-0.5 text-xs font-bold">{t('No owner · fixed supply', 'Sahipsiz · sabit arz', '无所有者 · 固定供应量')}</span><span className="border-2 border-ink px-1.5 py-0.5 text-xs font-bold">{token.migrated ? t('Transfers open', 'Transfer açık', '开放转账') : t('Wallet transfers locked until DEX migration', 'DEX’e taşınana kadar cüzdanlar arası transfer kilitli', '迁移至 DEX 前，钱包间转账将被锁定')}</span><span className="mono text-xs">BSC Testnet</span></div>
        </div>
      </div>
      {token.description && <p className="mt-4 max-w-[70ch] break-words">{token.description}</p>}
      <div className="flex flex-wrap gap-x-5">
        {link(`token/${token.address}`, `${t('Token', 'Token', '代币')} ${token.address.slice(0, 8)}…${token.address.slice(-6)}`)}
        {link(`address/${BONDING_CURVE.address}`, t('Curve contract', 'Eğri sözleşmesi', '曲线合约'))}
        {link(`address/${token.creator}`, `${t('Creator', 'Kurucu', '创建者')} ${token.creator.slice(0, 8)}…`)}
      </div>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[1fr_24rem]">
        <div className="min-w-0 space-y-5">
          <CurveChart params={params} token={token} />
          <div>
            <p className="mb-1 flex justify-between text-sm font-bold"><span>{t('Graduation progress', 'Mezuniyet ilerlemesi', '毕业进度')}</span><span className="mono">{n(pct)}%</span></p>
            <Progress value={pct} label={t('Graduation progress', 'Mezuniyet ilerlemesi', '毕业进度')} />
          </div>
        </div>
        <div className="space-y-5 lg:row-span-2"><TradePanel curve={BONDING_CURVE.address} params={params} token={token} state={state} onDone={() => { onTraded(); void trades.refetch(); }} />{token.tax && <RewardsPanel token={token} state={state} />}</div>
        <div className="min-w-0 space-y-5">
          <dl className="grid grid-cols-2 gap-px border-2 border-ink bg-ink sm:grid-cols-3">
            {stats.map(([k, v]) => <div key={k} className="bg-card p-3"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="mono text-sm font-bold">{v}</dd></div>)}
          </dl>
          {token.tax && <TaxCard tax={token.tax} />}
          <section className="border-2 border-ink bg-card" data-testid="feed-trades">
            <h3 className="display border-b-2 border-ink bg-rose px-4 py-3 text-xl">{t('Recent trades', 'Son işlemler', '近期交易')}</h3>
            {trades.isPending ? <p role="status" className="p-4 text-sm">{t('Reading trades…', 'İşlemler okunuyor…', '正在读取交易…')}</p>
              : trades.isError ? <p role="status" className="p-4 text-sm">{t('The trade feed did not answer. Balances and prices above are read separately.', 'İşlem akışı yanıt vermedi. Yukarıdaki bakiye ve fiyatlar ayrıca okunur.', '交易动态未响应。上方的余额和价格分别读取。')}</p>
                : trades.data.length === 0 ? <p className="p-4 text-sm">{t('No trades in the recent blocks.', 'Son bloklarda işlem yok.', '最近区块中没有交易。')}</p>
                  : (
                    <ul>
                      {trades.data.map((x) => (
                        <li key={x.key} className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/20 px-4 py-2 text-sm">
                          <span className={`font-bold ${x.isBuy ? 'text-teal' : 'text-madder'}`}>{x.isBuy ? t('Buy', 'Alım', '买入') : t('Sell', 'Satış', '卖出')}</span>
                          <span className="mono">{x.trader.slice(0, 6)}…{x.trader.slice(-4)}</span>
                          <span className="mono">{amount(x.tokens)} · {bnb(x.bnb)} tBNB</span>
                          <a className="link text-xs" href={`${TESTNET.explorer}/tx/${x.hash}`} target="_blank" rel="noopener noreferrer">{date(x.time)}</a>
                        </li>
                      ))}
                    </ul>
                  )}
          </section>
        </div>
      </div>
    </div>
  );
}
