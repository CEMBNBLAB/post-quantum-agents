import { useLang } from '@/lib/i18n';
import { mainnetTarget, pairLabel } from '@/lib/profile-stock';

export function PairBadge({ quote }: { quote?: string }) {
  const { t } = useLang();
  const target = mainnetTarget(quote);
  return (
    <span className={`mono border-2 border-ink px-1.5 py-0.5 text-xs font-bold ${quote ? 'bg-rose' : ''}`} data-testid="badge-pair"
      title={target ? t(`Testnet mock token. ${target} on mainnet is not live on this launchpad yet.`, `Testnet test tokenı. Mainnet’teki ${target} bu launchpad’de henüz yayında değil.`) : undefined}>
      {t(`${pairLabel(quote)} pair`, `${pairLabel(quote)} paritesi`)}{target && <span className="font-normal"> {t(`(Mainnet target: ${target})`, `(Mainnet hedefi: ${target})`)}</span>}
    </span>
  );
}
