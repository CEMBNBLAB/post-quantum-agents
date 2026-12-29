// Buy and sell a stock-paired token: approve, then trade.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatEther, parseEther } from 'ethers';
import { useLang } from '@/lib/i18n';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';
import { tokenBalance, withSlippage } from '@/lib/onchain/curve';
import type { QuotePair } from '@/lib/onchain/quote-pairs';
import { selectedSigner } from '@/lib/onchain/signer';
import { approveExact, stockBuy, stockMigrate, stockQuoteBuy, stockQuoteSell, stockSell, type QuoteState, type StockToken } from '@/lib/onchain/stock-curve';
import { Connect, useNumbers, useProblem, type WalletState } from '../shared';
import { useStockWallet } from './faucet';

const reader = testnetProvider();
const chip = 'min-h-11 flex-1 border-2 border-ink px-2 text-sm font-bold';

export function StockTradePanel({ curve, pair, quoteState, token, state, onDone }: { curve: string; pair: QuotePair; quoteState: QuoteState | undefined; token: StockToken; state: WalletState; onDone: () => void }) {
  const { t } = useLang();
  const { bnb: units, amount, n } = useNumbers();
  const problem = useProblem();
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [text, setText] = useState('1');
  const [slippage, setSlippage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);
  const { wallet } = state;
  const funds = useStockWallet(pair, wallet?.address);
  const symbol = pair.symbol;
  const paused = !!quoteState && (quoteState.paused || !quoteState.enabled);

  let value = 0n;
  try {
    value = parseEther(text.trim().replace(',', '.') || '0');
  } catch {
    // Not a number yet.
  }
  const held = useQuery({ queryKey: ['held', token.address, wallet?.address], enabled: !!wallet, queryFn: () => tokenBalance(reader, token.address, wallet!.address), refetchInterval: 15_000 });
  const quote = useQuery({
    queryKey: ['stock-price', token.address, side, value.toString(), token.bnbReserve.toString()],
    enabled: value > 0n && !token.graduated,
    queryFn: async () => (side === 'buy' ? { buy: await stockQuoteBuy(reader, curve, token.address, value) } : { sell: await stockQuoteSell(reader, curve, token.address, value) }),
  });
  const bought = quote.data?.buy;
  const sold = quote.data?.sell;
  const out = bought?.tokensOut ?? sold?.quoteOut ?? 0n;
  const have = side === 'buy' ? funds.data?.balance : held.data;
  const tooMany = !!wallet && have !== undefined && value > have;
  const blocked = side === 'buy' && paused;

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      const hash = await work();
      setTx(hash);
      await confirm(reader, hash);
      await Promise.all([held.refetch(), funds.refetch()]);
      onDone();
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = () => run(async () => {
    const signer = await selectedSigner();
    await approveExact(signer, side === 'buy' ? token.quoteToken : token.address, curve, value);
    // Priced after the approval, so the slippage limit is measured from the moment of trading.
    return side === 'buy'
      ? stockBuy(signer, curve, token.address, token.quoteToken, value, withSlippage((await stockQuoteBuy(reader, curve, token.address, value)).tokensOut, slippage))
      : stockSell(signer, curve, token.address, value, withSlippage((await stockQuoteSell(reader, curve, token.address, value)).quoteOut, slippage));
  });

  const pausedNotice = paused && <p className="bg-saffron p-3 text-sm font-semibold" data-testid="notice-paused">{t(`${symbol} is paused: no new buys or launches. Selling still works.`, `${symbol} duraklatıldı: yeni alım ve lansman yok. Satış çalışır.`, `${symbol} 已暂停：无法买入或发射新代币，但仍可卖出。`)}</p>;

  if (token.graduated) {
    return (
      <div className="border-2 border-ink bg-card p-4" data-testid="panel-graduated">
        <p className="display text-2xl">{t('Graduated', 'Mezun oldu', '已毕业')}</p>
        <p className="mt-2 text-sm">{token.migrated ? t(`Liquidity moved to a PancakeSwap V2 ${token.symbol}/${symbol} pool on testnet and the LP tokens were burned.`, `Likidite testnette PancakeSwap V2 ${token.symbol}/${symbol} havuzuna taşındı, LP tokenları yakıldı.`, `流动性已迁移至测试网上的 PancakeSwap V2 ${token.symbol}/${symbol} 资金池，LP 代币已销毁。`) : t(`Curve trading is closed. Anyone can move the ${symbol} reserve and unsold tokens to PancakeSwap.`, `Eğri işlemleri kapandı. ${symbol} rezervini ve satılmayan tokenları herkes PancakeSwap’a taşıyabilir.`, `曲线交易已关闭。任何人都可以将 ${symbol} 储备和未售出的代币迁移至 PancakeSwap。`)}</p>
        {!token.migrated && (wallet?.kind === 'browser'
          ? <button type="button" className="btn btn-ink mt-3" disabled={busy} onClick={() => run(async () => stockMigrate(await selectedSigner(), curve, token.address))} data-testid="button-stock-migrate">{busy ? t('Waiting for the chain…', 'Zincir bekleniyor…', '正在等待区块链…') : t('Migrate liquidity', 'Likiditeyi taşı', '迁移流动性')}</button>
          : <div className="mt-3"><Connect /></div>)}
        {error && <p role="alert" className="mt-3 bg-madder p-3 text-sm font-semibold text-paper">{error}</p>}
      </div>
    );
  }

  return (
    <div className="border-2 border-ink bg-card" data-testid="panel-trade">
      <div className="grid grid-cols-2 border-b-2 border-ink">
        {(['buy', 'sell'] as const).map((s) => (
          <button key={s} type="button" aria-pressed={side === s} data-testid={`tab-${s}`} className={`display min-h-12 text-lg ${side === s ? (s === 'buy' ? 'bg-teal text-paper' : 'bg-madder text-paper') : ''}`}
            onClick={() => { setSide(s); setText(s === 'buy' ? '1' : ''); setError(null); }}>{s === 'buy' ? t('Buy', 'Al', '买入') : t('Sell', 'Sat', '卖出')}</button>
        ))}
      </div>
      <div className="space-y-3 p-4">
        {pausedNotice}
        <label className="block text-sm font-bold">{side === 'buy' ? t(`You pay (${symbol})`, `Ödediğin (${symbol})`, `你支付（${symbol}）`) : `${t('You sell', 'Sattığın', '你卖出')} (${token.symbol})`}
          <input className="field mono mt-1" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} data-testid="input-trade-amount" />
        </label>
        <div className="flex gap-2">
          {side === 'buy'
            ? ['1', '5', '10', '25'].map((v) => <button key={v} type="button" className={chip} onClick={() => setText(v)}>{v}</button>)
            : [25n, 50n, 75n, 100n].map((p) => <button key={String(p)} type="button" className={`${chip} disabled:opacity-40`} disabled={!held.data} onClick={() => setText(formatEther((held.data! * p) / 100n))} data-testid={`preset-${p}`}>{String(p)}%</button>)}
        </div>
        {wallet && funds.data && held.data !== undefined && <p className="text-sm">{t('You hold', 'Elindeki', '你的持仓')}: <span className="mono">{amount(funds.data.balance)} {symbol} · {amount(held.data)} {token.symbol}</span></p>}
        <fieldset className="flex items-center gap-2">
          <legend className="mb-1 text-sm font-bold">{t('Slippage tolerance', 'Kayma toleransı', '滑点容差')}</legend>
          {[0.5, 1, 3, 5].map((s) => <button key={s} type="button" aria-pressed={slippage === s} className={`${chip} ${slippage === s ? 'bg-ink text-paper' : ''}`} onClick={() => setSlippage(s)}>{n(s)}%</button>)}
        </fieldset>
        <dl className="space-y-1 border-y-2 border-ink py-3 text-sm" data-testid="quote">
          <div className="flex justify-between gap-3"><dt>{t('You receive (estimate)', 'Alacağın (tahmini)', '你将收到（预估）')}</dt><dd className="mono font-bold">{out ? (side === 'buy' ? `${amount(out)} ${token.symbol}` : `${units(out)} ${symbol}`) : '—'}</dd></div>
          <div className="flex justify-between gap-3"><dt>{t('Minimum after slippage', 'Kayma sonrası en az', '滑点后的最低数量')}</dt><dd className="mono">{out ? (side === 'buy' ? amount(withSlippage(out, slippage)) : `${units(withSlippage(out, slippage))} ${symbol}`) : '—'}</dd></div>
          <div className="flex justify-between gap-3"><dt>{t('Fee', 'Ücret', '费用')} ({n(token.params.feeBps / 100)}%)</dt><dd className="mono">{quote.data ? `${units((bought ?? sold)!.fee)} ${symbol}` : '—'}</dd></div>
          {bought?.graduates && <p className="font-bold text-madder">{t(`This buy graduates the token. ${units(bought.refund)} ${symbol} comes back to you.`, `Bu alım tokeni mezun eder. ${units(bought.refund)} ${symbol} sana geri döner.`, `此次买入将使代币毕业。你会收到 ${units(bought.refund)} ${symbol} 退款。`)}</p>}
        </dl>
        {error && <p role="alert" className="bg-madder p-3 text-sm font-semibold text-paper" data-testid="status-trade-error">{error}</p>}
        {wallet?.kind === 'pqsafe' && <p className="bg-rose p-3 text-sm font-semibold">{t('PQ Safe Wallet cannot call contracts, so it cannot trade here. Connect a standard wallet.', 'PQ Safe Wallet sözleşme çağıramaz, burada işlem yapamaz. Standart bir cüzdan bağla.', 'PQ Safe Wallet 无法调用合约，因此无法在此交易。请连接标准钱包。')}</p>}
        {wallet?.kind === 'browser'
          ? <button type="button" className="btn btn-ink w-full" disabled={busy || !out || tooMany || blocked} onClick={() => void submit()} data-testid="button-trade">{busy ? t('Waiting for your wallet and the chain…', 'Cüzdanın ve zincir bekleniyor…', '正在等待你的钱包和区块链…') : blocked ? t('Buys are paused', 'Alımlar duraklatıldı', '买入已暂停') : tooMany ? t('More than you hold', 'Elindekinden fazla', '数量超过你的持仓') : side === 'buy' ? t(`Approve and buy ${token.symbol}`, `Onayla ve ${token.symbol} al`, `批准并买入 ${token.symbol}`) : t(`Approve and sell ${token.symbol}`, `Onayla ve ${token.symbol} sat`, `批准并卖出 ${token.symbol}`)}</button>
          : <Connect />}
        <p className="text-xs">{t('Your wallet may ask twice: first to approve exactly this amount, then to trade.', 'Cüzdanın iki kez sorabilir: önce tam bu tutarı onaylamak, sonra işlem için.', '钱包可能会提示两次：先批准此确切数量，然后进行交易。')}</p>
        {tx && <p className="text-sm">{t('Transaction', 'İşlem', '交易')}: <a className="link mono" href={`${TESTNET.explorer}/tx/${tx}`} target="_blank" rel="noopener noreferrer">{tx.slice(0, 10)}…</a></p>}
      </div>
    </div>
  );
}
