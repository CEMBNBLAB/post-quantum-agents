// The signed rewards list card, the pre-sale bid and the PQ Safe wallets in this browser.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { Link } from 'wouter';
import { useLang } from '@/lib/i18n';
import { keystore, useKeys } from '@/lib/keys';
import { parseSafe } from '@/lib/onchain/safe';
import { readLaunch } from '@/lib/onchain/launchpad';
import { LAUNCHPAD } from '@/lib/onchain/launchpad-deployment';
import { useWalletConnect } from '@/lib/wallet-connect';
import { validAddress } from '@/lib/wallet-discovery';
import { RegistryError, checkin, getNonce, myStatus, pqProof } from '@/lib/wallet-registry';
import { reader, Amount } from './common';

/** The built-in wallet in this browser, readable only while the keystore is open. */
export function storedSafe() {
  if (keystore.status() !== 'unlocked') return null;
  try {
    const json = keystore.get('safe');
    return json ? parseSafe(json) : null;
  } catch {
    return null;
  }
}

export const useBid = (address: string) => useQuery({
  queryKey: ['profile-bid', address],
  queryFn: async () => (await readLaunch(reader, LAUNCHPAD.address, LAUNCHPAD.featured, address)).bid,
});

export function Rewards({ address }: { address: string }) {
  const { t } = useLang();
  const { unlock } = useKeys();
  const { walletKind, connect } = useWalletConnect();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const status = useQuery({ queryKey: ['adopter', address], queryFn: () => myStatus(address), enabled: walletKind !== 'evm', retry: false });

  if (walletKind === 'evm') {
    return (
      <div className="space-y-3 border-2 border-ink p-4" data-testid="card-switch-pqsafe">
        <p className="text-sm">{t('The rewards list is for PQ Safe wallets. Switch to your PQ Safe wallet, then press “Verify & Join Rewards List” here.', 'Ödül listesi PQ Safe cüzdanları içindir. PQ Safe cüzdanına geç, sonra burada “Doğrula ve Ödül Listesine Katıl”a bas.')}</p>
        <button type="button" className="btn btn-ink" onClick={() => void connect('pq-web')} data-testid="button-switch-pqsafe">{t('Switch to PQ Safe', 'PQ Safe’e geç')}</button>
      </div>
    );
  }
  const extensionNote = t(
    'The PQ Safe extension cannot sign a message with its ML-DSA key yet, so connecting it alone does not register you. You can join only if the built-in web wallet in this browser holds the same wallet: import that wallet’s backup on the Wallet page.',
    'PQ Safe eklentisi henüz ML-DSA anahtarıyla mesaj imzalayamıyor, bu yüzden yalnızca bağlanmak kaydetmez. Ancak bu tarayıcıdaki yerleşik web cüzdanı aynı cüzdanı tutuyorsa katılabilirsin: Cüzdan sayfasında o cüzdanın yedeğini içe aktar.',
  );

  const join = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (keystore.status() === 'none') return setProblem(walletKind === 'pq-extension' ? extensionNote : t('No key in this browser. Open the Wallet page first.', 'Bu tarayıcıda anahtar yok. Önce Cüzdan sayfasını aç.'));
      if (!(await unlock())) return;
      const record = storedSafe();
      if (!record || validAddress(record.address) !== address) return setProblem(walletKind === 'pq-extension' ? extensionNote : t('The key in this browser belongs to another wallet.', 'Bu tarayıcıdaki anahtar başka bir cüzdana ait.'));
      const { nonce, message } = await getNonce(address, 'checkin');
      await checkin(address, walletKind as 'pq-extension' | 'pq-web', nonce, pqProof(record.seed, message));
      await status.refetch();
    } catch (e) {
      const code = e instanceof RegistryError ? e.message : '';
      setProblem(code === 'not_the_owner' ? t('This wallet’s key on chain differs from the one in this browser.', 'Bu cüzdanın zincirdeki anahtarı tarayıcıdakinden farklı.')
        : code === 'not_a_pq_account' ? t('This address is not a published PQ Safe contract on BSC Testnet.', 'Bu adres BSC Testnet’te yayımlanmış bir PQ Safe sözleşmesi değil.')
          : code === 'rate_limited' ? t('Too many attempts. Wait a minute.', 'Çok fazla deneme. Bir dakika bekle.')
            : t('The rewards list did not answer. Try again.', 'Ödül listesi yanıt vermedi. Yeniden dene.'));
    } finally {
      setBusy(false);
    }
  };

  if (status.data?.registered && status.data.verified) {
    return (
      <div className="flex items-center gap-3 border-2 border-teal bg-card p-4" data-testid="card-adopter">
        <ShieldCheck className="size-8 text-teal" aria-hidden="true" />
        <p className="font-bold">{t(`PQ Safe Early Adopter #${status.data.adopterNumber} — Reward Eligible`, `PQ Safe Erken Kullanıcı #${status.data.adopterNumber} — Ödüle Uygun`)}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3 border-2 border-ink p-4" data-testid="card-join">
      <p className="text-sm">{t('Sign a one-time message with your ML-DSA-65 key to join the list for a possible future reward. Nothing is promised, and nothing is sent on chain.', 'Gelecekteki olası bir ödül listesine katılmak için tek seferlik bir mesajı ML-DSA-65 anahtarınla imzala. Bir vaat değildir; zincire bir şey gönderilmez.')}</p>
      <button type="button" className="btn btn-ink" disabled={busy} onClick={join} data-testid="button-join-rewards">{busy ? t('Working…', 'İşleniyor…') : t('Verify & Join Rewards List', 'Doğrula ve Ödül Listesine Katıl')}</button>
      {walletKind === 'pq-extension' && !problem && <p className="text-xs">{extensionNote}</p>}
      {problem && <p role="alert" className="bg-madder p-3 text-sm font-semibold text-paper">{problem}</p>}
      {status.isError && <p role="status" className="text-sm">{t('Your registration could not be checked just now.', 'Kaydın şu an kontrol edilemedi.')}</p>}
    </div>
  );
}

export function PqSafeTab({ address }: { address: string }) {
  const { t } = useLang();
  const { status } = useKeys();
  const bid = useBid(address);
  const record = storedSafe();
  const walletAddress = validAddress(record?.address);
  return (
    <div className="space-y-4">
      <section className="border-2 border-ink bg-card p-4">
        <h3 className="display text-xl">{t('Pre-Sale bid (featured sale)', 'Ön Satış teklifi (öne çıkan satış)')}</h3>
        <p className="mt-2 text-sm">{bid.isPending ? t('Reading…', 'Okunuyor…') : bid.isError ? t('BSC Testnet did not answer.', 'BSC Testnet yanıt vermedi.')
          : !bid.data ? t('No bid from this address.', 'Bu adresten teklif yok.')
            : bid.data.refunded ? t('Refunded.', 'İade edildi.') : <>{t('Sealed bid on chain.', 'Gizli teklif zincirde.')} {bid.data.amount > 0n && <>{t('Revealed:', 'Açıklanan:')} <Amount wei={bid.data.amount} /></>}</>}</p>
        <Link href="/presale" className="link mt-2 inline-flex min-h-11 items-center">{t('Open Pre-Sale', 'Ön Satışı aç')}</Link>
      </section>
      <section className="border-2 border-ink bg-card p-4">
        <h3 className="display text-xl">PQ Safe</h3>
        <dl className="mt-2 space-y-1 text-sm">
          <div className="flex justify-between gap-3"><dt>{t('Keys in this browser', 'Bu tarayıcıdaki anahtarlar')}</dt><dd className="font-bold">{status === 'none' ? t('none', 'yok') : status === 'locked' ? t('locked', 'kilitli') : t('unlocked', 'açık')}</dd></div>
          <div className="flex justify-between gap-3"><dt>{t('Built-in wallet', 'Yerleşik cüzdan')}</dt><dd className="mono break-all text-right">{status === 'locked' ? t('unlock to see', 'görmek için kilidi aç') : walletAddress ?? (record ? t('not deployed yet', 'henüz kurulmadı') : t('none', 'yok'))}</dd></div>
        </dl>
        <Link href="/wallet" className="link mt-2 inline-flex min-h-11 items-center">{t('Open Wallet page', 'Cüzdan sayfasını aç')}</Link>
      </section>
    </div>
  );
}
