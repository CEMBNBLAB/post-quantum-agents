// The four steps from nothing to a verified post-quantum transfer on testnet.
import { Link } from 'wouter';
import { ArrowUpRight } from 'lucide-react';
import { useLang } from '@/lib/i18n';
import { TESTNET } from '@/lib/onchain/account';

export function QuickStart() {
  const { t } = useLang();
  const action = 'btn btn-line mt-auto';
  const steps = [
    {
      title: t('Get free test BNB', 'Ücretsiz test BNB’si al'),
      body: t('From the BNB Chain testnet faucet. The faucet sets its own conditions.', 'BNB Chain testnet faucet’inden. Faucet’in kendi koşulları vardır.'),
      action: <a className={action} href={TESTNET.faucet} target="_blank" rel="noopener noreferrer" data-testid="link-step-faucet">{t('Open the faucet', 'Faucet’i aç')} <ArrowUpRight className="size-4" /></a>,
    },
    {
      title: t('Create your PQ Safe Wallet', 'PQ Safe Wallet’ını oluştur'),
      body: t('An ML-DSA-65 key, made in your browser: on /wallet or in the extension.', 'Tarayıcında üretilen ML-DSA-65 anahtarı: /wallet’ta ya da eklentide.'),
      action: <Link className={action} href="/wallet" data-testid="link-step-wallet">/wallet</Link>,
    },
    {
      title: t('Send a post-quantum transfer', 'Post-quantum transfer gönder'),
      body: t('A real BSC Testnet transaction, gasless through the relayer or paid by your own wallet.', 'Gerçek bir BSC Testnet işlemi; aktarıcıyla gazsız ya da kendi cüzdanından.'),
      action: <Link className={action} href="/wallet">{t('Send', 'Gönder')}</Link>,
    },
    {
      title: t('Verify it yourself', 'Kendin doğrula'),
      body: t('Check the 3,309-byte ML-DSA-65 signature on /verify, and the transaction on BscScan.', '3.309 baytlık ML-DSA-65 imzasını /verify’da, işlemi BscScan’de kontrol et.'),
      action: <Link className={action} href="/verify" data-testid="link-step-verify">/verify</Link>,
    },
  ];
  return (
    <section className="border-y-2 border-ink bg-ink text-paper" data-testid="section-quickstart">
      <div className="wrap py-10">
        <h2 className="display text-3xl sm:text-5xl">{t('Try it in 60 seconds', '60 saniyede dene')}</h2>
        <p className="mt-2 text-sm text-paper/80">{t('Testnet only, unaudited. The time depends on the faucet and the chain.', 'Yalnızca testnet, denetlenmedi. Süre faucet’e ve zincire bağlıdır.')}</p>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.title} className="flex flex-col gap-3 border-2 border-paper bg-paper p-4 text-ink">
              <span className="display grid size-12 place-items-center bg-madder text-2xl text-paper">{i + 1}</span>
              <h3 className="display text-xl">{s.title}</h3>
              <p className="text-sm leading-relaxed">{s.body}</p>
              {s.action}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
