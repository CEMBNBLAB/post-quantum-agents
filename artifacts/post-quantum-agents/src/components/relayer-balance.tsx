// The gasless relayer's tBNB, with what to do when it runs low.
import { useGetRelayStatus } from '@workspace/api-client-react';
import { formatEther } from 'ethers';
import { useLang } from '@/lib/i18n';
import { TESTNET } from '@/lib/onchain/account';

export function RelayerBalance({ className = '' }: { className?: string }) {
  const { t, lang } = useLang();
  const { data } = useGetRelayStatus();
  if (!data?.configured || data.balanceWei === undefined) return null;
  const balance = `${Number(formatEther(data.balanceWei)).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 4 })} tBNB`;
  return data.low ? (
    <div role="status" className={`border-2 border-ink bg-rose p-4 text-sm ${className}`} data-testid="notice-relayer-low">
      <p className="font-bold">{t(`The gasless relayer is running low (${balance}).`, `Gazsız aktarıcının bakiyesi azaldı (${balance}).`)}</p>
      <p>{t('If a gasless send fails, choose Self-Relay and pay the gas from your own wallet.', 'Gazsız gönderim başarısız olursa “Kendin Aktar”ı seç ve gas’ı kendi cüzdanından öde.')}{' '}
        <a className="link" href={TESTNET.faucet} target="_blank" rel="noopener noreferrer">{t('Get free test BNB', 'Ücretsiz test BNB’si al')}</a></p>
    </div>
  ) : (
    <p className={`text-sm text-muted-foreground ${className}`} data-testid="text-relayer-balance">{t('Gasless relayer balance:', 'Gazsız aktarıcı bakiyesi:')} <span className="mono">{balance}</span></p>
  );
}
