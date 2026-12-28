// The launchpad for one bStock quote: faucet, board, token view and the launch dialog.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocation, useSearch } from 'wouter';
import { useLang } from '@/lib/i18n';
import { testnetProvider } from '@/lib/onchain/account';
import type { QuotePair, QuoteSymbol } from '@/lib/onchain/quote-pairs';
import { readQuoteState, readStockBoard } from '@/lib/onchain/stock-curve';
import { STOCK_CURVE } from '@/lib/onchain/stock-curve-deployment';
import { Board } from '../board';
import type { WalletState } from '../shared';
import { StockCreateDialog } from './create';
import { StockDetail } from './detail';
import { Faucet } from './faucet';
import { QuoteBar, QuoteSelector } from './selector';

const reader = testnetProvider();

export function StockLaunchpad({ pair, state, creating, setCreating, onQuote }: { pair: QuotePair; state: WalletState; creating: boolean; setCreating: (open: boolean) => void; onQuote: (symbol: QuoteSymbol) => void }) {
  const { t } = useLang();
  const [, navigate] = useLocation();
  const selected = new URLSearchParams(useSearch()).get('token')?.toLowerCase();
  const curve = STOCK_CURVE.address;
  const quoteToken = pair.chapelTestnet;
  const deployed = !!curve && !!quoteToken;
  const board = useQuery({ queryKey: ['stock-board', curve], enabled: deployed, queryFn: () => readStockBoard(reader, curve!), refetchInterval: 12_000, placeholderData: keepPreviousData });
  const quoteState = useQuery({ queryKey: ['stock-quote', curve, quoteToken], enabled: deployed, queryFn: () => readQuoteState(reader, curve!, quoteToken!), refetchInterval: 20_000 });
  const tokens = board.data?.filter((x) => x.quoteToken.toLowerCase() === quoteToken?.toLowerCase());
  const token = tokens?.find((x) => x.address.toLowerCase() === selected);
  const open = (address: string) => {
    navigate(`/launchpad?quote=${pair.symbol}&token=${address}`);
    window.scrollTo({ top: 0 });
  };
  const paused = !!quoteState.data && (quoteState.data.paused || !quoteState.data.enabled);

  return (
    <>
      {token ? (
        <StockDetail key={token.address} pair={pair} quoteState={quoteState.data} token={token} state={state} onBack={() => navigate(`/launchpad?quote=${pair.symbol}`)} onTraded={() => void board.refetch()} />
      ) : (
        <>
          <QuoteBar value={pair.symbol} onChange={onQuote} />
          {!deployed ? (
            <div className="wrap py-8">
              <p role="status" className="border-2 border-dashed border-ink p-8 text-center" data-testid="text-stock-not-deployed">{t(`${pair.symbol} pairs are not deployed on BSC Chapel yet, so nothing can be launched or traded here. BNB pairs work as before.`, `${pair.symbol} pariteleri henüz BSC Chapel’a kurulmadı; burada lansman ya da işlem yapılamaz. BNB pariteleri eskisi gibi çalışır.`)}</p>
              <button type="button" className="btn btn-line mt-4" onClick={() => setCreating(true)} data-testid="button-stock-preview">{t('See the launch form', 'Lansman formunu gör')}</button>
            </div>
          ) : (
            <>
              <div className="wrap space-y-3 pt-4">
                {paused && <p className="bg-saffron p-3 text-sm font-semibold" data-testid="notice-paused">{t(`${pair.symbol} is paused: no new launches or buys. Selling still works.`, `${pair.symbol} duraklatıldı: yeni lansman ve alım yok. Satış çalışır.`)}</p>}
                <Faucet pair={pair} state={state} />
              </div>
              {tokens ? (
                <Board paramsOf={(x) => tokens.find((s) => s.address === x.address)!.params} unit={pair.symbol} tokens={tokens} onOpen={(x) => open(x.address)} onCreate={() => setCreating(true)} />
              ) : (
                <div className="wrap py-8"><p role="status" className="border-2 border-dashed border-ink p-8 text-center">{board.isError ? t('BSC Testnet did not answer. Retrying…', 'BSC Testnet yanıt vermedi. Yeniden deneniyor…') : t('Reading tokens from BSC Testnet…', 'Tokenlar BSC Testnet’ten okunuyor…')}</p></div>
              )}
            </>
          )}
        </>
      )}
      <StockCreateDialog open={creating} pair={pair} quoteState={quoteState.data} selector={<QuoteSelector value={pair.symbol} onChange={onQuote} />} onClose={() => setCreating(false)} onCreated={(address) => { void board.refetch().then(() => open(address)); }} />
    </>
  );
}
