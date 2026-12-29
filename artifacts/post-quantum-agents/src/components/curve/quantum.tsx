// The Quantum Launchpad tab: board, token view (?token=0x…) and the launch dialog.
import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useLocation, useSearch } from 'wouter';
import { useLang } from '@/lib/i18n';
import { testnetProvider } from '@/lib/onchain/account';
import { BONDING_CURVE } from '@/lib/onchain/bonding-curve-deployment';
import { readBoard } from '@/lib/onchain/curve';
import { quotePair, type QuoteSymbol } from '@/lib/onchain/quote-pairs';
import { Board } from './board';
import { CreateDialog } from './create';
import { Detail } from './detail';
import { useWallet } from './shared';
import { StockLaunchpad } from './stock/launchpad';
import { QuoteBar, QuoteSelector } from './stock/selector';

const reader = testnetProvider();

export function Quantum() {
  const { t } = useLang();
  const [, navigate] = useLocation();
  const search = new URLSearchParams(useSearch());
  const selected = search.get('token')?.toLowerCase();
  const pair = quotePair(search.get('quote'));
  const [creating, setCreating] = useState(false);
  const wallet = useWallet();
  const board = useQuery({ queryKey: ['curve', BONDING_CURVE.address], queryFn: () => readBoard(reader, BONDING_CURVE.address), refetchInterval: 12_000, placeholderData: keepPreviousData });
  const open = (address: string) => {
    navigate(`/launchpad?token=${address}`);
    window.scrollTo({ top: 0 });
  };
  const token = board.data?.tokens.find((x) => x.address.toLowerCase() === selected);
  const chooseQuote = (symbol: QuoteSymbol) => navigate(symbol === 'BNB' ? '/launchpad' : `/launchpad?quote=${symbol}`);
  // A bStock pair has its own contract and views; BNB stays as it was.
  if (pair.symbol !== 'BNB') return <StockLaunchpad key={pair.symbol} pair={pair} state={wallet} creating={creating} setCreating={setCreating} onQuote={chooseQuote} />;

  return (
    <>
      {!token && <QuoteBar value="BNB" onChange={chooseQuote} />}
      {!board.data ? (
        <div className="wrap py-8">
          <p role="status" className="border-2 border-dashed border-ink p-8 text-center" data-testid="text-board-status">
            {board.isError ? t('Testnet preview: BSC Testnet did not answer, so no tokens are shown. Retrying…', 'Testnet önizlemesi: BSC Testnet yanıt vermedi, token gösterilemiyor. Yeniden deneniyor…', '测试网预览：BSC 测试网 未响应，因此未显示代币。正在重试…') : t('Reading tokens from BSC Testnet…', 'Tokenlar BSC Testnet’ten okunuyor…', '正在从 BSC 测试网 读取代币…')}
          </p>
        </div>
      ) : token ? (
        <Detail key={token.address} params={board.data.params} token={token} state={wallet} onBack={() => navigate('/launchpad')} onTraded={() => void board.refetch()} />
      ) : (
        <Board paramsOf={() => board.data!.params} tokens={board.data.tokens} onOpen={(x) => open(x.address)} onCreate={() => setCreating(true)} />
      )}
      <CreateDialog selector={<QuoteSelector value="BNB" onChange={chooseQuote} />} wallet={wallet.wallet?.kind === 'browser' ? wallet.wallet.address : null} open={creating} onClose={() => setCreating(false)} onCreated={(address) => { void board.refetch().then(() => open(address)); }} />
    </>
  );
}
