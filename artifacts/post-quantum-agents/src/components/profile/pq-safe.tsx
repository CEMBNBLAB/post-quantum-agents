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
        <p className="text-sm">{t('The rewards list is for PQ Safe Wallets. Switch to your PQ Safe Wallet, then press “Verify & Join Rewards List” here.', 'Ödül listesi PQ Safe Wallet içindir. PQ Safe Wallet’a geç, sonra burada “Doğrula ve Ödül Listesine Katıl”a bas.', '奖励名单面向 PQ Safe Wallet。请切换到你的 PQ Safe Wallet，然后在这里点击“验证并加入奖励名单”。')}</p>
        <button type="button" className="btn btn-ink" onClick={() => void connect('pq-web')} data-testid="button-switch-pqsafe">{t('Switch to PQ Safe Wallet', 'PQ Safe Wallet’a geç', '切换到 PQ Safe Wallet')}</button>
      </div>
    );
  }
  const extensionNote = t(
    'The PQ Safe Wallet extension cannot sign a message with its ML-DSA key yet, so connecting it alone does not register you. You can join only if the built-in web wallet in this browser holds the same wallet: import that wallet’s backup on the Wallet page.',
    'PQ Safe Wallet eklentisi henüz ML-DSA anahtarıyla mesaj imzalayamıyor, bu yüzden yalnızca bağlanmak kaydetmez. Ancak bu tarayıcıdaki yerleşik web cüzdanı aynı cüzdanı tutuyorsa katılabilirsin: Cüzdan sayfasında o cüzdanın yedeğini içe aktar.',
    'PQ Safe Wallet 扩展程序目前还不能使用其 ML-DSA 密钥签署消息，因此仅连接扩展程序不会为你登记。只有当此浏览器内置的网页钱包持有同一个钱包时，你才能加入：请在钱包页面导入该钱包的备份。',
  );

  const join = async () => {
    setBusy(true);
    setProblem(null);
    try {
      if (keystore.status() === 'none') return setProblem(walletKind === 'pq-extension' ? extensionNote : t('No key in this browser. Open the Wallet page first.', 'Bu tarayıcıda anahtar yok. Önce Cüzdan sayfasını aç.', '此浏览器中没有密钥。请先打开钱包页面。'));
      if (!(await unlock())) return;
      const record = storedSafe();
      if (!record || validAddress(record.address) !== address) return setProblem(walletKind === 'pq-extension' ? extensionNote : t('The key in this browser belongs to another wallet.', 'Bu tarayıcıdaki anahtar başka bir cüzdana ait.', '此浏览器中的密钥属于另一个钱包。'));
      const { nonce, message } = await getNonce(address, 'checkin');
      await checkin(address, walletKind as 'pq-extension' | 'pq-web', nonce, pqProof(record.seed, message));
      await status.refetch();
    } catch (e) {
      const code = e instanceof RegistryError ? e.message : '';
      setProblem(code === 'not_the_owner' ? t('This wallet’s key on chain differs from the one in this browser.', 'Bu cüzdanın zincirdeki anahtarı tarayıcıdakinden farklı.', '此钱包的链上密钥与此浏览器中的密钥不同。')
        : code === 'not_a_pq_account' ? t('This address is not a published PQ Safe Wallet contract on BSC Testnet.', 'Bu adres BSC Testnet’te yayımlanmış bir PQ Safe Wallet sözleşmesi değil.', '此地址不是已在 BSC 测试网上发布的 PQ Safe Wallet 合约。')
          : code === 'rate_limited' ? t('Too many attempts. Wait a minute.', 'Çok fazla deneme. Bir dakika bekle.', '尝试次数过多。请等待一分钟。')
            : t('The rewards list did not answer. Try again.', 'Ödül listesi yanıt vermedi. Yeniden dene.', '奖励名单未响应。请重试。'));
    } finally {
      setBusy(false);
    }
  };

  if (status.data?.registered && status.data.verified) {
    return (
      <div className="flex items-center gap-3 border-2 border-teal bg-card p-4" data-testid="card-adopter">
        <ShieldCheck className="size-8 text-teal" aria-hidden="true" />
        <p className="font-bold">{t(`PQ Safe Wallet Early Adopter #${status.data.adopterNumber} — Reward Eligible`, `PQ Safe Wallet Erken Kullanıcı #${status.data.adopterNumber} — Ödüle Uygun`, `PQ Safe Wallet 早期用户 #${status.data.adopterNumber} — 符合奖励资格`)}</p>
      </div>
    );
  }
  return (
    <div className="space-y-3 border-2 border-ink p-4" data-testid="card-join">
      <p className="text-sm">{t('Sign a one-time message with your ML-DSA-65 key to join the list for a possible future reward. Nothing is promised, and nothing is sent on chain.', 'Gelecekteki olası bir ödül listesine katılmak için tek seferlik bir mesajı ML-DSA-65 anahtarınla imzala. Bir vaat değildir; zincire bir şey gönderilmez.', '使用你的 ML-DSA-65 密钥签署一条一次性消息，即可加入未来可能发放奖励的名单。奖励并无保证，也不会向链上发送任何内容。')}</p>
      <button type="button" className="btn btn-ink" disabled={busy} onClick={join} data-testid="button-join-rewards">{busy ? t('Working…', 'İşleniyor…', '处理中…') : t('Verify & Join Rewards List', 'Doğrula ve Ödül Listesine Katıl', '验证并加入奖励名单')}</button>
      {walletKind === 'pq-extension' && !problem && <p className="text-xs">{extensionNote}</p>}
      {problem && <p role="alert" className="bg-madder p-3 text-sm font-semibold text-paper">{problem}</p>}
      {status.isError && <p role="status" className="text-sm">{t('Your registration could not be checked just now.', 'Kaydın şu an kontrol edilemedi.', '目前无法检查你的登记状态。')}</p>}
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
        <h3 className="display text-xl">{t('Pre-Sale bid (featured sale)', 'Ön Satış teklifi (öne çıkan satış)', '预售出价（精选销售）')}</h3>
        <p className="mt-2 text-sm">{bid.isPending ? t('Reading…', 'Okunuyor…', '正在读取…') : bid.isError ? t('BSC Testnet did not answer.', 'BSC Testnet yanıt vermedi.', 'BSC 测试网未响应。')
          : !bid.data ? t('No bid from this address.', 'Bu adresten teklif yok.', '此地址没有出价。')
            : bid.data.refunded ? t('Refunded.', 'İade edildi.', '已退款。') : <>{t('Sealed bid on chain.', 'Gizli teklif zincirde.', '密封出价已上链。')} {bid.data.amount > 0n && <>{t('Revealed:', 'Açıklanan:', '已揭示：')} <Amount wei={bid.data.amount} /></>}</>}</p>
        <Link href="/presale" className="link mt-2 inline-flex min-h-11 items-center">{t('Open Pre-Sale', 'Ön Satışı aç', '打开预售')}</Link>
      </section>
      <section className="border-2 border-ink bg-card p-4">
        <h3 className="display text-xl">PQ Safe Wallet</h3>
        <dl className="mt-2 space-y-1 text-sm">
          <div className="flex justify-between gap-3"><dt>{t('Keys in this browser', 'Bu tarayıcıdaki anahtarlar', '此浏览器中的密钥')}</dt><dd className="font-bold">{status === 'none' ? t('none', 'yok', '无') : status === 'locked' ? t('locked', 'kilitli', '已锁定') : t('unlocked', 'açık', '已解锁')}</dd></div>
          <div className="flex justify-between gap-3"><dt>{t('Built-in wallet', 'Yerleşik cüzdan', '内置钱包')}</dt><dd className="mono break-all text-right">{status === 'locked' ? t('unlock to see', 'görmek için kilidi aç', '解锁后查看') : walletAddress ?? (record ? t('not deployed yet', 'henüz kurulmadı', '尚未部署') : t('none', 'yok', '无'))}</dd></div>
        </dl>
        <Link href="/wallet" className="link mt-2 inline-flex min-h-11 items-center">{t('Open Wallet page', 'Cüzdan sayfasını aç', '打开钱包页面')}</Link>
      </section>
    </div>
  );
}
