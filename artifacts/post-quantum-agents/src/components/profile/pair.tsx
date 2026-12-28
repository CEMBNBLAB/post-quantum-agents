import { useLang } from '@/lib/i18n';
import { pairLabel } from '@/lib/profile-stock';

export function PairBadge({ quote }: { quote?: string }) {
  const { t } = useLang();
  return <span className={`mono border-2 border-ink px-1.5 py-0.5 text-xs font-bold ${quote ? 'bg-rose' : ''}`} data-testid="badge-pair">{t(`${pairLabel(quote)} pair`, `${pairLabel(quote)} paritesi`)}</span>;
}
