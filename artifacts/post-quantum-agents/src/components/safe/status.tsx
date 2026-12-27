// What is and is not protected, stated plainly next to the slogan.
import { Check, X } from 'lucide-react';
import { useLang } from '@/lib/i18n';

export function ProtectionStatus() {
  const { t } = useLang();
  const yes = [
    t('Spending from a PQ Safe Wallet needs an ML-DSA-65 signature, checked on chain', 'PQ Safe Wallet’tan harcama, zincirde kontrol edilen ML-DSA-65 imzası ister'),
    t('Per-payment limit and a 24 hour cap, enforced by the contract', 'İşlem başı limit ve 24 saatlik tavanı sözleşme uygular'),
    t('Optional guardian recovery with a waiting period you can cancel', 'İptal edebildiğin bekleme süreli, isteğe bağlı vasi kurtarma'),
  ];
  const no = [
    t('BNB Smart Chain mainnet: it cannot verify ML-DSA until BEP-736 activates there', 'BNB Smart Chain ana ağı: BEP-736 etkinleşmeden ML-DSA doğrulayamaz'),
    t('The wallet paying gas and the chain’s consensus are still classical', 'Gas ödeyen cüzdan ve zincirin mutabakatı hâlâ klasik'),
    t('Your existing BNB wallet and mainnet funds are not changed', 'Mevcut BNB cüzdanın ve ana ağdaki paran değişmez'),
    t('The contract is unaudited: test money only', 'Sözleşme denetlenmedi: yalnızca test parası'),
  ];
  return (
    <div className="border-2 border-ink bg-paper" data-testid="status-protection">
      <p className="display bg-ink px-4 py-3 text-lg text-paper">{t('Live on BSC Testnet · not on Mainnet yet', 'BSC Testnet’te çalışıyor · Ana ağda henüz değil')}</p>
      <div className="grid gap-4 p-4 sm:grid-cols-2">
        <div>
          <h3 className="font-bold">{t('Protected today, on testnet', 'Bugün korunan (testnet)')}</h3>
          <ul className="mt-2 space-y-2 text-sm">{yes.map((x) => <li key={x} className="flex gap-2"><Check className="size-4 shrink-0 text-teal" aria-hidden="true" />{x}</li>)}</ul>
        </div>
        <div>
          <h3 className="font-bold">{t('Not protected', 'Korunmayan')}</h3>
          <ul className="mt-2 space-y-2 text-sm">{no.map((x) => <li key={x} className="flex gap-2"><X className="size-4 shrink-0 text-madder" aria-hidden="true" />{x}</li>)}</ul>
        </div>
      </div>
    </div>
  );
}
