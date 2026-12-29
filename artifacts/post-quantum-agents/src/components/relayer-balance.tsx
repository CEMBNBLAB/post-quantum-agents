// The gasless relayer's tBNB, with what to do when it runs low.
import { useGetRelayStatus } from '@workspace/api-client-react';
import { formatEther } from 'ethers';
import { localeFor, useLang } from '@/lib/i18n';
import { TESTNET } from '@/lib/onchain/account';

export function RelayerBalance({ className = '' }: { className?: string }) {
  const { t, lang } = useLang();
  const { data } = useGetRelayStatus();
  if (!data?.configured || data.balanceWei === undefined) return null;
  const balance = `${Number(formatEther(data.balanceWei)).toLocaleString(localeFor(lang), { maximumFractionDigits: 4 })} tBNB`;
  return data.low ? (
    <div role="status" className={`border-2 border-ink bg-rose p-4 text-sm ${className}`} data-testid="notice-relayer-low">
      <p className="font-bold">{t(`The gasless relayer is running low (${balance}).`, `Gazsız aktarıcının bakiyesi azaldı (${balance}).`, `免 Gas 中继器余额不足（${balance}）。`)}</p>
      <p>{t('If a gasless send fails, choose Self-Relay and pay the gas from your own wallet.', 'Gazsız gönderim başarısız olursa “Kendin Aktar”ı seç ve gas’ı kendi cüzdanından öde.', '如果免 Gas 发送失败，请选择“自行中继”，并用自己的钱包支付 Gas。')}{' '}
        <a className="link" href={TESTNET.faucet} target="_blank" rel="noopener noreferrer">{t('Get free test BNB', 'Ücretsiz test BNB’si al', '获取免费测试 BNB')}</a></p>
    </div>
  ) : (
    <p className={`text-sm text-muted-foreground ${className}`} data-testid="text-relayer-balance">{t('Gasless relayer balance:', 'Gazsız aktarıcı bakiyesi:', '免 Gas 中继器余额：')} <span className="mono">{balance}</span></p>
  );
}
