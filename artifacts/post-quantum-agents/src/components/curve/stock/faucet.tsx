// Test bStock for the connected wallet, once an hour.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Droplets } from 'lucide-react';
import { localeFor, useLang } from '@/lib/i18n';
import { confirm, testnetProvider } from '@/lib/onchain/account';
import type { QuotePair } from '@/lib/onchain/quote-pairs';
import { selectedSigner } from '@/lib/onchain/signer';
import { callFaucet, readStockWallet } from '@/lib/onchain/stock-curve';
import { Connect, useNumbers, useProblem, type WalletState } from '../shared';

const reader = testnetProvider();

export const useStockWallet = (pair: QuotePair, owner: string | undefined) => useQuery({
  queryKey: ['stock-wallet', pair.chapelTestnet, owner],
  enabled: !!owner && !!pair.chapelTestnet,
  queryFn: () => readStockWallet(reader, pair.chapelTestnet!, owner!),
  refetchInterval: 15_000,
});

export function Faucet({ pair, state }: { pair: QuotePair; state: WalletState }) {
  const { t, lang } = useLang();
  const { amount } = useNumbers();
  const problem = useProblem();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const wallet = useStockWallet(pair, state.wallet?.address);
  const until = (wallet.data?.nextFaucetAt ?? 0) * 1000;
  const cooling = until > Date.now();

  const claim = async () => {
    setBusy(true);
    setError(null);
    try {
      await confirm(reader, await callFaucet(await selectedSigner(), pair.chapelTestnet!));
      await wallet.refetch();
    } catch (e) {
      setError(problem(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-wrap items-center gap-3 border-2 border-ink bg-rose p-4" data-testid="panel-faucet">
      <Droplets className="size-6" aria-hidden="true" />
      <p className="min-w-0 flex-1 text-sm font-bold">
        {t('Testnet bStock Faucet', 'Testnet bStock Musluğu', '测试网 bStock 水龙头')}: <span className="mono">{pair.symbol}</span>
        {wallet.data && <span className="block font-normal">{t('You have', 'Bakiyen', '你的余额')} <span className="mono">{amount(wallet.data.balance)} {pair.symbol}</span></span>}
        {cooling && <span className="block font-normal" role="status" data-testid="text-cooldown">{t('Available again at', 'Tekrar alabileceğin saat', '下次可领取时间')} {new Date(until).toLocaleTimeString(localeFor(lang), { hour: '2-digit', minute: '2-digit' })}</span>}
      </p>
      {state.wallet?.kind === 'browser'
        ? <button type="button" className="btn btn-ink" disabled={busy || cooling || !wallet.data} onClick={() => void claim()} data-testid="button-faucet">{busy ? t('Waiting for the chain…', 'Zincir bekleniyor…', '正在等待区块链…') : t(`Get 100 ${pair.symbol}`, `100 ${pair.symbol} al`, `领取 100 ${pair.symbol}`)}</button>
        : <div><Connect /></div>}
      {(error || wallet.isError) && <p role="alert" className="w-full bg-madder p-3 text-sm font-semibold text-paper">{error ?? t('Your balance could not be read.', 'Bakiyen okunamadı.', '无法读取你的余额。')}</p>}
    </section>
  );
}
