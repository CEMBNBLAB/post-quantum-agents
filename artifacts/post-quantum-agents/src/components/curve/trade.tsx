// Instant buy and sell against the curve.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatEther, parseEther } from 'ethers';
import { useLang } from '@/lib/i18n';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';
import { TAX_PROTOCOL_BPS, buy, migrate, quoteBuy, quoteSell, sell, tokenBalance, withSlippage, type Params, type Token } from '@/lib/onchain/curve';
import { selectedSigner } from '@/lib/onchain/signer';
import { Connect, useNumbers, useProblem, type WalletState } from './shared';

const reader = testnetProvider();
const chip = 'min-h-11 flex-1 border-2 border-ink px-2 text-sm font-bold';

export function TradePanel({ curve, params, token, state, onDone }: { curve: string; params: Params; token: Token; state: WalletState; onDone: () => void }) {
  const { t } = useLang();
  const { bnb, amount, n } = useNumbers();
  const problem = useProblem();
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [text, setText] = useState('0.05');
  const [slippage, setSlippage] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);
  const { wallet } = state;

  let value = 0n;
  try {
    value = parseEther(text.trim().replace(',', '.') || '0');
  } catch {
    // Not a number yet.
  }
  const held = useQuery({ queryKey: ['held', token.address, wallet?.address], enabled: !!wallet, queryFn: () => tokenBalance(reader, token.address, wallet!.address), refetchInterval: 15_000 });
  const quote = useQuery({
    queryKey: ['quote', token.address, side, value.toString(), token.bnbReserve.toString()],
    enabled: value > 0n && !token.graduated,
    queryFn: async () => (side === 'buy' ? { buy: await quoteBuy(reader, curve, token.address, value) } : { sell: await quoteSell(reader, curve, token.address, value) }),
  });
  const bought = quote.data?.buy;
  const sold = quote.data?.sell;
  const out = bought?.tokensOut ?? sold?.bnbOut ?? 0n;
  const pqSafe = wallet?.kind === 'pqsafe';
  const taxBps = (side === 'buy' ? token.tax?.buyBps : token.tax?.sellBps) ?? 0;
  const feePercent = (params.feeBps + (taxBps ? taxBps + TAX_PROTOCOL_BPS : 0)) / 100;
  const tooMany = side === 'sell' && !!wallet && held.data !== undefined && value > held.data;

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setError(null);
    try {
      const hash = await work();
      setTx(hash);
      await confirm(reader, hash);
      await held.refetch();
      onDone();
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  };

  const submit = () => run(async () => {
    const signer = await selectedSigner();
    // Quote again at the moment of signing, so the slippage limit is measured from now.
    return side === 'buy'
      ? buy(signer, curve, token.address, value, withSlippage((await quoteBuy(reader, curve, token.address, value)).tokensOut, slippage))
      : sell(signer, curve, token.address, value, withSlippage((await quoteSell(reader, curve, token.address, value)).bnbOut, slippage));
  });

  if (token.graduated) {
    return (
      <div className="border-2 border-ink bg-card p-4" data-testid="panel-graduated">
        <p className="display text-2xl">{t('Graduated', 'Mezun oldu', '已毕业')}</p>
        <p className="mt-2 text-sm">{token.migrated ? t('Liquidity moved to PancakeSwap V2 on testnet and the LP tokens were burned.', 'Likidite testnet PancakeSwap V2’ye taşındı, LP tokenları yakıldı.', '流动性已迁移至测试网上的 PancakeSwap V2，LP 代币已销毁。') : t('Curve trading is closed. Anyone can move the reserve and unsold tokens to PancakeSwap.', 'Eğri işlemleri kapandı. Rezervi ve satılmayan tokenları herkes PancakeSwap’a taşıyabilir.', '曲线交易已关闭。任何人都可以将储备和未售出的代币迁移至 PancakeSwap。')}</p>
        {!token.migrated && (wallet?.kind === 'browser'
          ? <button type="button" className="btn btn-ink mt-3" disabled={busy} onClick={() => run(async () => migrate(await selectedSigner(), curve, token.address))}>{t('Migrate liquidity', 'Likiditeyi taşı', '迁移流动性')}</button>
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
            onClick={() => { setSide(s); setText(s === 'buy' ? '0.05' : ''); setError(null); }}>{s === 'buy' ? t('Buy', 'Al', '买入') : t('Sell', 'Sat', '卖出')}</button>
        ))}
      </div>
      <div className="space-y-3 p-4">
        <label className="block text-sm font-bold">{side === 'buy' ? t('You pay (tBNB)', 'Ödediğin (tBNB)', '你支付（tBNB）') : `${t('You sell', 'Sattığın', '你卖出')} (${token.symbol})`}
          <input className="field mono mt-1" inputMode="decimal" value={text} onChange={(e) => setText(e.target.value)} data-testid="input-trade-amount" />
        </label>
        <div className="flex gap-2">
          {side === 'buy'
            ? ['0.05', '0.1', '0.5', '1'].map((v) => <button key={v} type="button" className={chip} onClick={() => setText(v)} data-testid={`preset-${v}`}>{v}</button>)
            : [25n, 50n, 75n, 100n].map((p) => <button key={String(p)} type="button" className={`${chip} disabled:opacity-40`} disabled={!held.data} onClick={() => setText(formatEther((held.data! * p) / 100n))} data-testid={`preset-${p}`}>{String(p)}%</button>)}
        </div>
        {wallet && held.data !== undefined && <p className="text-sm">{t('You hold', 'Elindeki', '你的持仓')}: <span className="mono">{amount(held.data)} {token.symbol}</span></p>}
        <fieldset className="flex items-center gap-2">
          <legend className="mb-1 text-sm font-bold">{t('Slippage tolerance', 'Kayma toleransı', '滑点容差')}</legend>
          {[0.5, 1, 3, 5].map((s) => <button key={s} type="button" aria-pressed={slippage === s} className={`${chip} ${slippage === s ? 'bg-ink text-paper' : ''}`} onClick={() => setSlippage(s)}>{n(s)}%</button>)}
        </fieldset>
        <dl className="space-y-1 border-y-2 border-ink py-3 text-sm" data-testid="quote">
          <div className="flex justify-between gap-3"><dt>{t('You receive (estimate)', 'Alacağın (tahmini)', '你将收到（预估）')}</dt><dd className="mono font-bold">{out ? (side === 'buy' ? `${amount(out)} ${token.symbol}` : `${bnb(out)} tBNB`) : '—'}</dd></div>
          <div className="flex justify-between gap-3"><dt>{t('Minimum after slippage', 'Kayma sonrası en az', '滑点后的最低数量')}</dt><dd className="mono">{out ? (side === 'buy' ? amount(withSlippage(out, slippage)) : `${bnb(withSlippage(out, slippage))} tBNB`) : '—'}</dd></div>
          <div className="flex justify-between gap-3"><dt>{taxBps ? t(`Fee and tax (${n(params.feeBps / 100)}% + ${n(TAX_PROTOCOL_BPS / 100)}% + ${n(taxBps / 100)}%)`, `Ücret ve vergi (%${n(params.feeBps / 100)} + %${n(TAX_PROTOCOL_BPS / 100)} + %${n(taxBps / 100)})`, `费用和税费（${n(params.feeBps / 100)}% + ${n(TAX_PROTOCOL_BPS / 100)}% + ${n(taxBps / 100)}%）`) : `${t('Fee', 'Ücret', '费用')} (${n(feePercent)}%)`}</dt><dd className="mono">{quote.data ? `${bnb((bought ?? sold)!.fee)} tBNB` : '—'}</dd></div>
          {bought?.graduates && <p className="font-bold text-madder">{t(`This buy graduates the token. ${bnb(bought.refund)} tBNB comes back to you.`, `Bu alım tokeni mezun eder. ${bnb(bought.refund)} tBNB sana geri döner.`, `此次买入将使代币毕业。你会收到 ${bnb(bought.refund)} tBNB 退款。`)}</p>}
        </dl>
        {error && <p role="alert" className="bg-madder p-3 text-sm font-semibold text-paper" data-testid="status-trade-error">{error}</p>}
        {pqSafe && <p className="bg-rose p-3 text-sm font-semibold" data-testid="notice-pqsafe">{t('PQ Safe Wallet only sends tBNB and BEP-20 transfers, so it cannot trade on the curve. Use a browser wallet.', 'PQ Safe Wallet yalnızca tBNB ve BEP-20 transferi gönderir; eğride işlem yapamaz. Tarayıcı cüzdanı kullan.', 'PQ Safe Wallet 仅支持发送 tBNB 和 BEP-20 转账，因此无法在曲线上交易。请使用浏览器钱包。')}</p>}
        {wallet?.kind === 'browser'
          ? <button type="button" className="btn btn-ink w-full" disabled={busy || !out || tooMany} onClick={submit} data-testid="button-trade">{busy ? t('Waiting for the chain…', 'Zincir bekleniyor…', '正在等待区块链…') : tooMany ? t('More than you hold', 'Elindekinden fazla', '数量超过你的持仓') : side === 'buy' ? t(`Buy ${token.symbol}`, `${token.symbol} al`, `${token.symbol} 买入`) : t(`Sell ${token.symbol}`, `${token.symbol} sat`, `${token.symbol} 卖出`)}</button>
          : <Connect />}
        {tx && <p className="text-sm">{t('Transaction', 'İşlem', '交易')}: <a className="link mono" href={`${TESTNET.explorer}/tx/${tx}`} target="_blank" rel="noopener noreferrer">{tx.slice(0, 10)}…</a></p>}
      </div>
    </div>
  );
}
