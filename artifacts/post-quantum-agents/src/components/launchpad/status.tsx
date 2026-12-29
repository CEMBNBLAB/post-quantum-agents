// What a Pre-Sale card shows: how far it is toward its caps, and which phase it is in.
import { formatEther } from 'ethers';
import { useLang } from '@/lib/i18n';

export type Phase = 'soon' | 'commit' | 'reveal' | 'settle' | 'done';

export function Stepper({ phase }: { phase: Phase }) {
  const { t } = useLang();
  const steps = [['commit', t('Commit', 'Taahhüt', '提交')], ['reveal', t('Reveal', 'Açıklama', '揭示')], ['settle', t('Settle', 'Sonuç', '结算')]] as const;
  const at = phase === 'soon' ? -1 : phase === 'commit' ? 0 : phase === 'reveal' ? 1 : phase === 'settle' ? 2 : 3;
  return (
    <ol className="grid grid-cols-3 border-2 border-ink" data-testid="stepper">
      {steps.map(([key, label], i) => (
        <li key={key} aria-current={i === at ? 'step' : undefined} className={`flex min-h-11 items-center justify-center gap-2 px-1 text-sm font-bold ${i > 0 ? 'border-l-2 border-ink' : ''} ${i === at ? 'bg-ink text-paper' : i < at ? 'bg-teal text-paper' : ''}`}>
          <span className="mono">{i < at ? '✓' : i + 1}</span>{label}
        </li>
      ))}
    </ol>
  );
}

/** While bids are sealed only the escrow is known: the most that could count. `raised` is what has been revealed. */
export function CapBar({ soft, hard, raised, ceiling }: { soft: bigint; hard: bigint; raised: bigint; ceiling: bigint }) {
  const { t } = useLang();
  const pct = (v: bigint) => Math.min(100, Number((v * 1000n) / hard) / 10);
  return (
    <div data-testid="cap-bar">
      <div className="relative h-5 border-2 border-ink bg-paper" role="img"
        aria-label={t(`Revealed ${formatEther(raised)} of hard cap ${formatEther(hard)} BNB; soft cap ${formatEther(soft)}`, `Üst hedef ${formatEther(hard)} BNB, açıklanan ${formatEther(raised)}; alt hedef ${formatEther(soft)}`, `已揭示 ${formatEther(raised)}，硬顶为 ${formatEther(hard)} BNB；软顶为 ${formatEther(soft)}`)}>
        <div className="absolute inset-y-0 left-0 bg-rose" style={{ width: `${pct(ceiling)}%` }} />
        <div className="selvedge absolute inset-y-0 left-0" style={{ width: `${pct(raised)}%` }} />
        <div className="absolute -inset-y-1.5 w-0.5 bg-madder" style={{ left: `${pct(soft)}%` }} />
      </div>
      <div className="mono mt-2 flex flex-wrap justify-between gap-2 text-xs">
        <span>{t('Revealed', 'Açıklanan', '已揭示')} {formatEther(raised)}</span>
        <span className="text-madder">{t('Soft cap', 'Alt hedef', '软顶')} {formatEther(soft)}</span>
        <span>{t('Hard cap', 'Üst hedef', '硬顶')} {formatEther(hard)} BNB</span>
      </div>
    </div>
  );
}
