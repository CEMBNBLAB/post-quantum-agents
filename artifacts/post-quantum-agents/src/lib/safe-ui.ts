// Small things the wallet screens share.
import { formatEther, parseEther } from 'ethers';
import { useLang } from '@/lib/i18n';
import { contractError } from '@/lib/onchain/safe';

export const toWei = (text: string): bigint | null => {
  try {
    const wei = parseEther(text.trim().replace(',', '.'));
    return wei > 0n ? wei : null;
  } catch {
    return null;
  }
};
export const bnb = (wei: bigint) => `${formatEther(wei)} tBNB`;
export const short = (hex: string) => `${hex.slice(0, 8)}…${hex.slice(-6)}`;
export const code = (keyHash: string) => keyHash.slice(2, 18).toUpperCase().replace(/(.{4})(?!$)/g, '$1 ');

/** Turns a wallet, chain or contract failure into a sentence. */
export function useExplain() {
  const { t } = useLang();
  return (e: unknown) => {
    const err = e as { code?: string | number; message?: string; info?: { error?: { code?: number } } };
    if (err.message === 'NO_WALLET') return t('No browser wallet found. Open this page in a browser with MetaMask or Binance Wallet.', 'Tarayıcı cüzdanı bulunamadı. Sayfayı MetaMask veya Binance Wallet olan bir tarayıcıda aç.');
    if (err.code === 'ACTION_REJECTED' || err.code === 4001 || err.info?.error?.code === 4001) return t('You cancelled the request in your wallet.', 'Cüzdandaki isteği iptal ettin.');
    if (err.message === 'WRONG_NETWORK') return t('Switch your wallet to BSC testnet.', 'Cüzdanında BSC testnetine geç.');
    if (err.code === 'INSUFFICIENT_FUNDS') return t('Not enough tBNB in the connected wallet. Get some from the faucet.', 'Bağlı cüzdanda yeterli tBNB yok. Faucet’ten al.');
    const api = e as { name?: string; data?: { error?: string; reason?: string } | null };
    if (api.name === 'ApiError') {
      const code = api.data?.error;
      if (code === 'rate_limited' || code === 'daily_limit') return t('The gasless relayer’s limit is reached. Wait, or switch to Self-Relay.', 'Gazsız aktarıcının sınırı doldu. Bekle ya da Kendin Aktar’a geç.');
      if (code === 'rejected') return t(`The contract would reject it (${api.data?.reason}). Nothing was sent.`, `Sözleşme reddederdi (${api.data?.reason}). Hiçbir şey gönderilmedi.`);
      if (code === 'already_submitted') return t('This was already submitted. Wait for it to confirm.', 'Bu zaten gönderildi. Onaylanmasını bekle.');
      return t('The gasless relayer could not send it. Switch to Self-Relay, or try again.', 'Gazsız aktarıcı gönderemedi. Kendin Aktar’a geç ya da yeniden dene.');
    }
    const name = contractError(e);
    if (name === 'VaultFrozen') return t('The vault is frozen by its circuit breaker, so it pays nothing. Unfreeze it first.', 'Kasa devre kesici tarafından donduruldu, ödeme yapmaz. Önce dondurmayı kaldır.');
    if (name === 'ColdKeyRequired') return t('This needs a signature from the SLH-DSA cold key. Your owner key can only tighten the breaker or request an unfreeze.', 'Bunun için SLH-DSA soğuk anahtarının imzası gerekir. Sahip anahtarın yalnızca devre kesiciyi sıkılaştırabilir ya da dondurmayı kaldırma talebi açabilir.');
    if (name === 'ColdKeyAlreadySet') return t('A cold key is already set. Only that key can replace or remove it.', 'Soğuk anahtar zaten ayarlı. Onu yalnızca o anahtar değiştirebilir ya da kaldırabilir.');
    if (name === 'OverLimit') return t('Over the per-payment limit. The contract rejects it.', 'İşlem başı limitin üstünde. Sözleşme reddediyor.');
    if (name === 'OverPeriodLimit') return t('This would pass the 24 hour cap. The contract rejects it.', '24 saatlik tavan aşılır. Sözleşme reddediyor.');
    if (name) return t(`The contract rejected it (${name}).`, `Sözleşme reddetti (${name}).`);
    return t('That did not go through. Check your wallet and tBNB balance, then try again.', 'İşlem tamamlanmadı. Cüzdanını ve tBNB bakiyeni kontrol edip yeniden dene.');
  };
}
