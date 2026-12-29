// What is and is not protected, stated plainly next to the slogan.
import { Check, X } from 'lucide-react';
import { useLang } from '@/lib/i18n';

export function ProtectionStatus() {
  const { t } = useLang();
  const yes = [
    t('Spending from a PQ Safe Wallet needs an ML-DSA-65 signature, checked on chain', 'PQ Safe Wallet’tan harcama, zincirde kontrol edilen ML-DSA-65 imzası ister', '从 PQ Safe Wallet 支出需要 ML-DSA-65 签名，并由链上验证'),
    t('Per-payment limit and a 24 hour cap, enforced by the contract', 'İşlem başı limit ve 24 saatlik tavanı sözleşme uygular', '合约强制执行单笔限额和 24 小时上限'),
    t('Optional guardian recovery with a waiting period you can cancel', 'İptal edebildiğin bekleme süreli, isteğe bağlı vasi kurtarma', '可选的守护人恢复功能，设有可取消的等待期'),
  ];
  const no = [
    t('BNB Smart Chain mainnet: it cannot check post-quantum signatures until BEP-736, BNB Chain’s post-quantum signature standard, is active there', 'BNB Smart Chain ana ağı: BNB Chain’in post-quantum imza standardı BEP-736 etkinleşmeden post-quantum imzaları kontrol edemez', 'BNB Smart Chain 主网：在 BNB Chain 的后量子签名标准 BEP-736 于该网络启用前，无法验证后量子签名'),
    t('The wallet paying gas and the chain’s consensus are still classical', 'Gas ödeyen cüzdan ve zincirin mutabakatı hâlâ klasik', '支付 Gas 的钱包和链的共识机制仍是经典密码学'),
    t('Your existing BNB wallet and mainnet funds are not changed', 'Mevcut BNB cüzdanın ve ana ağdaki paran değişmez', '你现有的 BNB 钱包和主网资金不会改变'),
    t('The contract is unaudited: test money only', 'Sözleşme denetlenmedi: yalnızca test parası', '合约未经审计：仅使用测试资金'),
  ];
  return (
    <div className="border-2 border-ink bg-paper" data-testid="status-protection">
      <p className="display bg-ink px-4 py-3 text-lg text-paper">{t('Live on BSC Testnet · not on Mainnet yet', 'BSC Testnet’te çalışıyor · Ana ağda henüz değil', '已在 BSC 测试网上线 · 尚未在主网上线')}</p>
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <div>
          <h3 className="font-bold">{t('Protected today, on testnet', 'Bugün korunan (testnet)', '今日受保护（测试网）')}</h3>
          <ul className="mt-2 space-y-2 text-sm">{yes.map((x) => <li key={x} className="flex gap-2"><Check className="size-4 shrink-0 text-teal" aria-hidden="true" />{x}</li>)}</ul>
        </div>
        <div>
          <h3 className="font-bold">{t('Not protected', 'Korunmayan', '未受保护')}</h3>
          <ul className="mt-2 space-y-2 text-sm">{no.map((x) => <li key={x} className="flex gap-2"><X className="size-4 shrink-0 text-madder" aria-hidden="true" />{x}</li>)}</ul>
        </div>
      </div>
    </div>
  );
}
