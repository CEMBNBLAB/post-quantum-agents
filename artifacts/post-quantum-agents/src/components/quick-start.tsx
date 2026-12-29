// The four steps from nothing to a verified post-quantum transfer on testnet, shown inside /wallet.
import { Link } from 'wouter';
import { ArrowUpRight } from 'lucide-react';
import { useLang } from '@/lib/i18n';
import { TESTNET } from '@/lib/onchain/account';

export function QuickStart() {
  const { t } = useLang();
  const action = 'btn btn-line mt-auto';
  const steps = [
    {
      title: t('Get free test BNB', 'Ücretsiz test BNB’si al', '获取免费测试 BNB'),
      body: t('From the BNB Chain testnet faucet. The faucet sets its own conditions.', 'BNB Chain testnet faucet’inden. Faucet’in kendi koşulları vardır.', '来自 BNB Chain 测试网水龙头。水龙头有自己的条件。'),
      action: <a className={action} href={TESTNET.faucet} target="_blank" rel="noopener noreferrer" data-testid="link-step-faucet">{t('Open the faucet', 'Faucet’i aç', '打开水龙头')} <ArrowUpRight className="size-4" /></a>,
    },
    {
      title: t('Create your PQ Safe Wallet', 'PQ Safe Wallet’ını oluştur', '创建你的 PQ Safe Wallet'),
      body: t('A post-quantum (ML-DSA-65) key is made in your browser, on this page or in the extension.', 'Post-quantum (ML-DSA-65) anahtarın tarayıcında, bu sayfada ya da eklentide üretilir.', '后量子（ML-DSA-65）密钥会在你的浏览器中生成，可以在此页面或扩展程序中生成。'),
      action: <a className={action} href="#your-wallet" data-testid="link-step-wallet">{t('Go to wallet creation', 'Cüzdan oluşturmaya git', '前往创建钱包')}</a>,
    },
    {
      title: t('Send a post-quantum transfer', 'Post-quantum transfer gönder', '发送后量子转账'),
      body: t('A real BSC Testnet transaction, gasless through the relayer or paid by your own wallet.', 'Gerçek bir BSC Testnet işlemi; aktarıcıyla gazsız ya da kendi cüzdanından.', '这是一笔真实的 BSC 测试网交易，可通过中继器免 Gas 发送，也可由你自己的钱包支付 Gas。'),
      action: <a className={action} href="#your-wallet">{t('Go to your wallet', 'Cüzdanına git', '前往你的钱包')}</a>,
    },
    {
      title: t('Verify it yourself', 'Kendin doğrula', '自行验证'),
      body: t('Check the post-quantum signature on the Verify page, and the transaction on BscScan.', 'Post-quantum imzayı Doğrula sayfasında, işlemi BscScan’de kontrol et.', '在“验证”页面检查后量子签名，并在 BscScan 上检查交易。'),
      action: <Link className={action} href="/verify" data-testid="link-step-verify">{t('Verify a transfer', 'Bir transferi doğrula', '验证一笔转账')}</Link>,
    },
  ];
  return (
    <div data-testid="section-quickstart">
      <p className="text-sm">{t('Testnet only, unaudited. The time depends on the faucet and the chain.', 'Yalnızca testnet, denetlenmedi. Süre faucet’e ve zincire bağlıdır.', '仅限测试网，未经审计。所需时间取决于水龙头和区块链。')}</p>
      <ol className="mt-4 grid gap-4 sm:grid-cols-2">
        {steps.map((s, i) => (
          <li key={s.title} className="flex flex-col gap-3 border-2 border-ink bg-paper p-4">
            <span className="display grid size-10 place-items-center bg-madder text-xl text-paper">{i + 1}</span>
            <h3 className="display text-xl">{s.title}</h3>
            <p className="text-sm leading-relaxed">{s.body}</p>
            {s.action}
          </li>
        ))}
      </ol>
    </div>
  );
}
