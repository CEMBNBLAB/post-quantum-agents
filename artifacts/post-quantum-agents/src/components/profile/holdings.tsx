// What this address holds on the launchpad, and the BNB rewards waiting on it.
import { Link } from 'wouter';
import { useNumbers } from '@/components/curve/shared';
import { useLang } from '@/lib/i18n';
import { claimDividend } from '@/lib/onchain/curve';
import { selectedSigner } from '@/lib/onchain/signer';
import type { Profile } from '@/lib/profile-data';
import { tradeLink } from '@/lib/profile-stock';
import { useWalletConnect } from '@/lib/wallet-connect';
import { Amount, TransactionLog, useTransactions } from './common';
import { PairBadge } from './pair';

export function Holdings({ profile, refresh }: { profile: Profile; refresh: () => Promise<unknown> }) {
  const { t } = useLang();
  const { amount } = useNumbers();
  const { isPqSafe } = useWalletConnect();
  const tx = useTransactions(refresh);
  const held = profile.positions.filter((p) => p.balance > 0n || p.rewards?.claimable);
  const owed = held.filter((p) => p.rewards?.claimable);

  const claim = async (tracker: string) => claimDividend(await selectedSigner(), tracker);
  const claimAll = () => tx.run(async (send) => {
    let failed: unknown = null;
    for (const p of owed) {
      try {
        await send(() => claim(p.token.tax!.tracker));
      } catch (e) {
        if ((e as { code?: string }).code === 'ACTION_REJECTED') throw e;
        failed = e;
      }
    }
    if (failed) throw failed;
  });

  return (
    <div className="space-y-4">
      {isPqSafe && <p className="bg-rose p-3 text-sm font-semibold">{t('PQ Safe Wallet cannot call contracts, so it cannot claim here. Balances and rewards are shown for this address.', 'PQ Safe Wallet sözleşme çağıramaz, buradan claim yapamaz. Bakiye ve ödüller bu adres için gösteriliyor.', 'PQ Safe Wallet 无法调用合约，因此无法在此领取。此地址的余额和奖励会显示在这里。')}</p>}
      {!isPqSafe && owed.length > 1 && <button type="button" className="btn btn-ink" disabled={tx.busy} onClick={claimAll}>{t(`Claim All (${owed.length})`, `Tümünü Al (${owed.length})`, `全部领取（${owed.length}）`)}</button>}
      <TransactionLog state={tx} />
      {!held.length && <p className="border-2 border-dashed border-ink p-6 text-center">{t('This address holds no launchpad token.', 'Bu adreste launchpad tokeni yok.', '此地址没有持有发射台代币。')}</p>}
      <ul className="grid gap-4 lg:grid-cols-2">
        {held.map(({ token, balance, rewards, quote }) => (
          <li key={token.address} className="border-2 border-ink bg-card p-4" data-testid={`holding-${token.symbol}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link href={tradeLink(token.address, quote)} className="link display text-xl">{token.name} <span className="mono text-sm">${token.symbol}</span></Link>
              <span className="border-2 border-ink px-1.5 py-0.5 text-xs font-bold">{token.migrated ? t('On PancakeSwap', 'PancakeSwap’te', '在 PancakeSwap 上') : token.graduated ? t('Graduated, awaiting migration', 'Mezun, taşınmayı bekliyor', '已毕业，等待迁移') : t('On the curve', 'Eğride', '在联合曲线上')}</span>
            </div>
            <p className="mt-2 flex flex-wrap items-center gap-2 text-sm"><PairBadge quote={quote} /><span>{t('Balance', 'Bakiye', '余额')}: <span className="mono font-bold">{amount(balance)} {token.symbol}</span></span></p>
            {token.tax && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-sm">
                <p>{t('Claimable dividend', 'Alınabilir temettü', '可领取的分红')}: <Amount wei={rewards ? rewards.claimable : null} /></p>
                {!isPqSafe && <button type="button" className="btn btn-line" disabled={tx.busy || !rewards?.claimable} onClick={() => tx.one(() => claim(token.tax!.tracker))}>{t('Claim BNB', 'BNB al', '领取 BNB')}</button>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
