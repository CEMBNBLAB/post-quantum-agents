// The Pre-Sale tab: the sealed sale on PQLaunchpad and founders' listed proposals.
import { Block } from '@/components/mua-shared';
import { useLang } from '@/lib/i18n';
import { KeysPanel } from '@/lib/keys';
import { Builder } from './builder';
import { Sale } from './sale';

export function Presale() {
  const { t } = useLang();
  return (
    <div className="wrap max-w-[64rem] py-6">
      <p className="max-w-[68ch] py-3">{t('Bids stay sealed until the sale closes (commit-reveal, not FHE). The raise can only be paid to a Mua vault that needs several ML-DSA-65 signatures. Agent release caps are planned, not enforced.', 'Teklifler satış kapanana kadar gizli kalır (commit-reveal; FHE değil). Toplanan para yalnızca birden çok ML-DSA-65 imzası isteyen bir Mua kasasına ödenebilir. Ajan ödeme tavanları planlanıyor, henüz zorunlu değil.', '出价会一直密封到销售结束（提交-揭示，并非 FHE）。募资款只能支付到需要多个 ML-DSA-65 签名的 Mua 金库。代理付款上限目前仅为计划，尚未强制执行。')}</p>
      <Sale />
      <KeysPanel className="mt-4" />
      <Block title={t('Propose a Pre-Sale', 'Ön satış öner', '提出预售')}>
        <Builder />
      </Block>
    </div>
  );
}
