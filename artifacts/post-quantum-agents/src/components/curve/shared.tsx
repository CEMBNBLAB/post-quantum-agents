import { formatEther, keccak256 } from 'ethers';
import { ShieldCheck } from 'lucide-react';
import { Cloth } from '@/components/cloth';
import { localeFor, useLang } from '@/lib/i18n';
import type { Color, Token } from '@/lib/onchain/curve';
import { useWalletConnect } from '@/lib/wallet-connect';

export const tone: Record<Color, string> = { madder: 'bg-madder', teal: 'bg-teal', ink: 'bg-ink', rose: 'bg-rose' };

export function useNumbers() {
  const { lang } = useLang();
  const locale = localeFor(lang);
  const n = (value: number, digits = 4) => value.toLocaleString(locale, { maximumSignificantDigits: digits });
  return {
    n,
    bnb: (wei: bigint) => n(Number(formatEther(wei))),
    amount: (wei: bigint) => Number(formatEther(wei)).toLocaleString(locale, { notation: 'compact', maximumFractionDigits: 2 }),
    date: (seconds: number) => new Date(seconds * 1000).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }),
  };
}

/** A woven square made from the token's address. */
export function Avatar({ token, className = 'size-16' }: { token: Pick<Token, 'address' | 'color' | 'symbol'>; className?: string }) {
  const first = keccak256(token.address);
  const bytes = Uint8Array.from((first + keccak256(first).slice(2)).slice(2).match(/../g)!, (h) => parseInt(h, 16));
  return (
    <span className={`block shrink-0 border-2 border-ink ${className}`}>
      <Cloth bytes={bytes} cols={8} label={token.symbol} />
      <span className={`block h-1.5 ${tone[token.color]}`} />
    </span>
  );
}

export function PqBadge({ verified }: { verified: boolean }) {
  const { t } = useLang();
  if (!verified) return null;
  return (
    <span className="inline-flex items-center gap-1 border-2 border-teal px-1.5 py-0.5 text-xs font-bold text-teal" data-testid="badge-pq"
      title={t('The creator signed this launch with an ML-DSA-65 key, checked on chain. It does not show who they are.', 'Kurucu bu lansmanı zincirde doğrulanan bir ML-DSA-65 anahtarıyla imzaladı. Kim olduğunu göstermez.', '创建者使用 ML-DSA-65 密钥签署了此次发射，并经链上验证。这不会表明其身份。')}>
      <ShieldCheck className="size-3.5" aria-hidden="true" /> {t('PQ-Verified', 'PQ-Verified', '后量子验证')}
    </span>
  );
}

export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={0} aria-valuemax={100} className="h-4 border-2 border-ink bg-paper">
      <div className="selvedge h-full transition-[width] duration-700" style={{ width: `${Math.min(100, value)}%` }} />
    </div>
  );
}

export interface Wallet { address: string; kind: 'browser' | 'pqsafe' }

/** The site-wide wallet as the launchpad sees it. A PQ Safe connection cannot call contracts, so it cannot trade. */
export function useWallet() {
  const { address, walletKind } = useWalletConnect();
  const wallet: Wallet | null = address ? { address, kind: walletKind === 'evm' ? 'browser' : 'pqsafe' } : null;
  return { wallet };
}
export type WalletState = ReturnType<typeof useWallet>;

export function useProblem() {
  const { t } = useLang();
  return (error: unknown) => {
    const e = error as { message?: string; code?: string; revert?: { name?: string } };
    if (e.message === 'NO_WALLET') return t('Connect a standard wallet first.', 'Önce standart bir cüzdan bağla.', '请先连接标准钱包。');
    if (e.message === 'OTHER_ACCOUNT') return t('Your wallet’s active account differs from the one shown. Switch accounts and retry.', 'Cüzdanındaki etkin hesap burada gösterilenden farklı. Hesap değiştirip yeniden dene.', '钱包当前账户与此处显示的账户不同。请切换账户后重试。');
    if (e.code === 'ACTION_REJECTED') return t('Cancelled in the wallet.', 'Cüzdanda iptal edildi.', '已在钱包中取消。');
    if (e.revert?.name === 'Slippage') return t('The price moved past your slippage limit. Try again.', 'Fiyat kayma limitini aştı. Yeniden dene.', '价格变动超出你的滑点限额。请重试。');
    if (e.revert?.name === 'QuotePaused') return t('This quote token is paused: no new launches or buys. Selling still works.', 'Bu parite duraklatıldı: yeni lansman ve alım yok. Satış çalışır.', '此报价代币已暂停：无法发射新代币或买入，但仍可卖出。');
    if (e.revert?.name === 'QuoteNotWhitelisted') return t('This quote token is not on the whitelist.', 'Bu parite beyaz listede değil.', '此报价代币不在白名单中。');
    if (e.revert?.name === 'FaucetCooldown') return t('The faucet gives once an hour per address. Try later.', 'Musluk adres başına saatte bir verir. Sonra dene.', '每个地址每小时可从水龙头领取一次。请稍后再试。');
    if (e.revert?.name === 'Graduated') return t('This token has graduated; curve trading is closed.', 'Bu token mezun oldu; eğri üzerinde işlem kapandı.', '此代币已毕业，曲线交易已关闭。');
    return t('That did not go through. Check your wallet, tBNB balance and network.', 'İşlem tamamlanmadı. Cüzdanını, tBNB bakiyeni ve ağı kontrol et.', '交易未能完成。请检查钱包、tBNB 余额和网络。');
  };
}

/** Opens the site's connect dialog when there is no wallet that can sign transactions. */
export function Connect() {
  const { t } = useLang();
  const { address, isPqSafe, openConnectModal } = useWalletConnect();
  return address && !isPqSafe ? null : (
    <button type="button" className="btn btn-ink w-full" onClick={openConnectModal} data-testid="button-connect-browser">
      {isPqSafe ? t('Connect a standard wallet', 'Standart cüzdan bağla', '连接标准钱包') : t('Connect wallet', 'Cüzdan bağla', '连接钱包')}
    </button>
  );
}
