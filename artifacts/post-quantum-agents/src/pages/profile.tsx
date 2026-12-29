// The connected wallet's own page: what it launched, holds, can claim and has bid.
import { useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowUpRight, ShieldCheck } from 'lucide-react';
import { CopyAddress, useBalanceText } from '@/components/connect-modal';
import { useNumbers } from '@/components/curve/shared';
import { reader } from '@/components/profile/common';
import { Holdings } from '@/components/profile/holdings';
import { Launches } from '@/components/profile/launches';
import { PqSafeTab, Rewards, useBid } from '@/components/profile/pq-safe';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useLang, usePageMeta } from '@/lib/i18n';
import { TESTNET } from '@/lib/onchain/account';
import { BONDING_CURVE } from '@/lib/onchain/bonding-curve-deployment';
import { readBoard, tokenBalance } from '@/lib/onchain/curve';
import { readStockBoard } from '@/lib/onchain/stock-curve';
import { STOCK_CURVE } from '@/lib/onchain/stock-curve-deployment';
import { readProfile } from '@/lib/profile-data';
import { mergeProfile, stockPositions } from '@/lib/profile-stock';
import { useWalletConnect } from '@/lib/wallet-connect';

const tab = 'min-h-11 flex-1 whitespace-nowrap rounded-none px-3 font-bold text-ink data-[state=active]:bg-ink data-[state=active]:text-paper data-[state=active]:shadow-none';

function Connected({ address, open, onOpen }: { address: string; open: string; onOpen: (tab: string) => void }) {
  const { t } = useLang();
  const { bnb } = useNumbers();
  const balanceText = useBalanceText();
  const { balance, chainId, isPqSafe, walletName, switchToBscTestnet } = useWalletConnect();
  const params = useQuery({ queryKey: ['curve', BONDING_CURVE.address], queryFn: () => readBoard(reader, BONDING_CURVE.address) });
  const profile = useQuery({ queryKey: ['profile', address], queryFn: () => readProfile(reader, BONDING_CURVE.address, address), refetchInterval: 30_000, placeholderData: keepPreviousData });
  // Read on its own, so a problem with the bStock curve never hides the BNB tokens.
  const stock = useQuery({
    queryKey: ['stock-profile', address],
    enabled: !!STOCK_CURVE.address,
    queryFn: async () => stockPositions(await readStockBoard(reader, STOCK_CURVE.address!), address, STOCK_CURVE.quotes, (token) => tokenBalance(reader, token, address)),
    refetchInterval: 30_000,
  });
  const bid = useBid(address);
  // Another account's figures are never shown while this one loads.
  const data = profile.isPlaceholderData || !profile.data ? undefined : mergeProfile(profile.data, stock.data);
  // Counts wait for the first answer from both curves.
  const counted = stock.isLoading ? undefined : data;
  const refresh = () => Promise.all([profile.refetch(), params.refetch(), ...(STOCK_CURVE.address ? [stock.refetch()] : [])]);
  const claimable = data?.positions.reduce((sum, p) => sum + (p.rewards?.claimable ?? 0n), 0n);
  const kpis: [string, string][] = [
    [t('Tokens Launched', 'Açılan Token', '已发射代币'), counted ? String(counted.positions.filter((p) => p.launched).length) : '…'],
    [t('Tokens Held', 'Tutulan Token', '持有代币'), counted ? String(counted.positions.filter((p) => p.balance > 0n).length) : '…'],
    [t('Claimable BNB Dividends', 'Alınabilir BNB Temettü', '可领取的 BNB 分红'), claimable === undefined ? '…' : `${bnb(claimable)} tBNB`],
    [t('Pre-Sale Bids', 'Ön Satış Teklifi', '预售出价'), bid.data === undefined ? (bid.isError ? '—' : '…') : bid.data ? '1' : '0'],
  ];
  const panel = (content: (d: NonNullable<typeof data>) => ReactNode) => (data && params.data ? content(data)
    : <p role="status" className="border-2 border-dashed border-ink p-6 text-center">{profile.isError ? t('BSC Testnet did not answer. Retrying…', 'BSC Testnet yanıt vermedi. Yeniden deneniyor…', 'BSC 测试网 未响应。正在重试…') : t('Reading from BSC Testnet…', 'BSC Testnet’ten okunuyor…', '正在从 BSC 测试网读取…')}</p>);

  return (
    <>
      <Rewards address={address} />
      <section className="border-2 border-ink bg-card p-5" data-testid="card-profile">
        <p className="mono break-all font-bold" data-testid="text-profile-address">{address}</p>
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm">
          <span>{walletName}</span>
          <span className="mono font-bold">{balanceText(balance)}</span>
          <span className="inline-flex items-center gap-2"><span className={`size-2.5 rounded-full ${chainId === 97 ? 'bg-teal' : 'bg-madder'}`} aria-hidden="true" />{chainId === 97 ? 'BSC Testnet 97' : t('Wrong network', 'Yanlış ağ', '网络错误')}</span>
          {isPqSafe && <span className="inline-flex items-center gap-1 border-2 border-teal px-1.5 py-0.5 text-xs font-bold text-teal"><ShieldCheck className="size-3.5" aria-hidden="true" />PQ Safe Wallet · ML-DSA-65</span>}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <CopyAddress address={address} />
          {chainId !== 97 && <button type="button" className="btn btn-ink" onClick={() => void switchToBscTestnet()}>{t('Switch to BSC Testnet', 'BSC Testnet’e geç', '切换至 BSC 测试网')}</button>}
          <a className="link inline-flex min-h-11 items-center gap-1" href={`${TESTNET.explorer}/address/${address}`} target="_blank" rel="noopener noreferrer">BscScan<ArrowUpRight className="size-4" aria-hidden="true" /></a>
        </div>
      </section>
      <dl className="grid gap-px border-2 border-ink bg-ink sm:grid-cols-2 lg:grid-cols-4" data-testid="strip-kpi">
        {kpis.map(([k, v]) => <div key={k} className="bg-rose p-4"><dt className="text-sm font-bold">{k}</dt><dd className="mono text-2xl font-bold">{v}</dd></div>)}
      </dl>
      {(profile.isError || !!data?.missing) && (
        <p role="status" className="border-2 border-madder p-3 text-sm">{t('Some reads did not answer, so figures may be incomplete.', 'Bazı okumalar yanıt vermedi, rakamlar eksik olabilir.', '部分读取请求未收到响应，因此数据可能不完整。')} <button type="button" className="link min-h-11" onClick={() => void refresh()}>{t('Retry', 'Yeniden dene', '重试')}</button></p>
      )}
      {stock.isLoading && <p role="status" className="text-sm font-bold">{t('Reading bStock-paired tokens…', 'bStock pariteli tokenlar okunuyor…', '正在读取与 bStock 配对的代币…')}</p>}
      {(stock.isError || !!stock.data?.missing) && (
        <p role="status" className="border-2 border-madder p-3 text-sm" data-testid="notice-stock-error">{t('bStock-paired tokens could not all be read, so lists and counts may be incomplete.', 'bStock pariteli tokenların tümü okunamadı, listeler ve sayılar eksik olabilir.', '未能读取所有与 bStock 配对的代币，因此列表和数量可能不完整。')} <button type="button" className="link min-h-11" onClick={() => void stock.refetch()}>{t('Retry', 'Yeniden dene', '重试')}</button></p>
      )}
      <Tabs value={open} onValueChange={onOpen}>
        <TabsList className="flex h-auto w-full flex-wrap rounded-none border-2 border-ink bg-paper p-0">
          <TabsTrigger value="launches" className={tab} data-testid="tab-launches">{t('My Launches', 'Lansmanlarım', '我的发射')}</TabsTrigger>
          <TabsTrigger value="holdings" className={tab} data-testid="tab-holdings">{t('Holdings & Dividends', 'Varlıklar ve Temettü', '持仓与分红')}</TabsTrigger>
          <TabsTrigger value="pqsafe" className={tab} data-testid="tab-pqsafe">{t('Pre-Sale & PQ Safe Wallet', 'Ön Satış ve PQ Safe Wallet', '预售与 PQ Safe Wallet')}</TabsTrigger>
        </TabsList>
        <TabsContent value="launches" className="mt-4">{panel((d) => <Launches profile={d} params={params.data!.params} address={address} refresh={refresh} />)}</TabsContent>
        <TabsContent value="holdings" className="mt-4">{panel((d) => <Holdings profile={d} refresh={refresh} />)}</TabsContent>
        <TabsContent value="pqsafe" className="mt-4"><PqSafeTab address={address} /></TabsContent>
      </Tabs>
      <p className="text-xs">{t('Lists cover the newest 200 tokens of the current BNB curve and the newest 200 of the bStock curve.', 'Listeler güncel BNB eğrisinin en yeni 200 tokenini ve bStock eğrisinin en yeni 200 tokenini kapsar.', '列表涵盖当前 BNB 联合曲线中最新的 200 个代币，以及 bStock 曲线中最新的 200 个代币。')}</p>
    </>
  );
}

export default function ProfilePage() {
  const { t } = useLang();
  const { address, openConnectModal } = useWalletConnect();
  const [open, setOpen] = useState('launches');
  usePageMeta(t('Profile | Post-Quantum Agents', 'Profil | Post-Quantum Agents', '个人资料 | Post-Quantum Agents'), t('Your launches, holdings, rewards and PQ Safe Wallet status on BSC Testnet.', 'BSC Testnet’teki lansmanların, varlıkların, ödüllerin ve PQ Safe Wallet durumun.', '你在 BSC 测试网上的发射、持仓、奖励和 PQ Safe Wallet 状态。'));
  return (
    <div className="wrap space-y-5 py-8">
      <h1 className="display text-3xl sm:text-5xl">{t('Profile', 'Profil', '个人资料')}</h1>
      {address ? <Connected key={address} address={address} open={open} onOpen={setOpen} /> : (
        <section className="border-2 border-dashed border-ink p-8 text-center" data-testid="profile-empty">
          <p className="mx-auto max-w-[56ch]">{t('Connect a wallet to see the tokens you launched and hold, your claimable BNB dividends and creator fees, your pre-sale bid and your PQ Safe Wallet identity.', 'Açtığın ve tuttuğun tokenları, alınabilir BNB temettünü ve kurucu ücretlerini, ön satış teklifini ve PQ Safe Wallet kimliğini görmek için cüzdan bağla.', '连接钱包，即可查看你发射和持有的代币、可领取的 BNB 分红和创作者费用、预售出价以及 PQ Safe Wallet 身份。')}</p>
          <p className="mx-auto mt-3 max-w-[56ch] font-bold">{t('PQ Safe Wallets can also join the Early Adopter list here.', 'PQ Safe Wallet sahipleri Erken Kullanıcı listesine de buradan katılır.', 'PQ Safe Wallet 持有者也可以在此加入早期用户名单。')}</p>
          <button type="button" className="btn btn-ink mt-5" onClick={openConnectModal} data-testid="button-profile-connect">{t('Connect Wallet', 'Cüzdan Bağla', '连接钱包')}</button>
        </section>
      )}
    </div>
  );
}
