import { useLang } from '@/lib/i18n';
import { mainnetTarget, pairLabel } from '@/lib/profile-stock';

export function PairBadge({ quote }: { quote?: string }) {
  const { t } = useLang();
  const target = mainnetTarget(quote);
  return (
    <span className={`mono border-2 border-ink px-1.5 py-0.5 text-xs font-bold ${quote ? 'bg-rose' : ''}`} data-testid="badge-pair"
      title={target ? t(`Testnet mock token. ${target} on mainnet is not live on this launchpad yet.`, `Testnet test tokenı. Mainnet’teki ${target} bu launchpad’de henüz yayında değil.`, `测试网模拟代币。主网上的 ${target} 尚未在此发射台上线。`) : undefined}>
      {t(`${pairLabel(quote)} pair`, `${pairLabel(quote)} paritesi`, `${pairLabel(quote)} 交易对`)}{target && <span className="font-normal"> {t(`(Mainnet target: ${target})`, `(Mainnet hedefi: ${target})`, `（主网目标：${target}）`)}</span>}
    </span>
  );
}
