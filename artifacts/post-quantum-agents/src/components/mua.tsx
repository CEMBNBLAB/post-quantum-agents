// Mua, the keeper of shared vaults.
import { useEffect, useState } from 'react';
import blink from '@/assets/mua/blink.webp';
import happy from '@/assets/mua/happy.webp';
import hello from '@/assets/mua/hello.webp';
import think from '@/assets/mua/think.webp';
import worried from '@/assets/mua/worried.webp';
import { useLang } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export type MuaMood = 'hello' | 'think' | 'happy' | 'worried';
const FRAMES = { hello, blink, think, happy, worried };

export function Mua({ mood = 'hello', className }: { mood?: MuaMood; className?: string }) {
  const { t } = useLang();
  const [blinking, setBlinking] = useState(false);
  const [hop, setHop] = useState(0);

  useEffect(() => {
    if (mood !== 'hello' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let open: number | undefined;
    const timer = window.setInterval(() => {
      setBlinking(true);
      open = window.setTimeout(() => setBlinking(false), 220);
    }, 3600);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(open);
      setBlinking(false);
    };
  }, [mood]);

  // Tapping her makes her hop and celebrate for a moment.
  useEffect(() => {
    if (!hop) return;
    const timer = window.setTimeout(() => setHop(0), 900);
    return () => window.clearTimeout(timer);
  }, [hop]);

  const frame = hop ? 'happy' : mood === 'hello' && blinking ? 'blink' : mood;

  return (
    <button
      type="button"
      onClick={() => setHop((n) => n + 1)}
      aria-label={t('Mua, the vault keeper. Tap to cheer her up.', 'Kasa bekçisi Mua. Sevindirmek için dokun.', 'Mua，金库守护者。点一下让她开心起来。')}
      className={cn('mua-float block aspect-[7/9] shrink-0', className)}
      data-testid="button-mua"
      data-mood={frame}
    >
      <span className={cn('relative block size-full', hop > 0 && 'mua-hop')}>
        {/* All frames stay mounted so switching never flickers. */}
        {Object.entries(FRAMES).map(([name, src]) => (
          <img key={name} src={src} alt="" width={420} height={540} className={cn('absolute inset-0 size-full', name !== frame && 'opacity-0')} />
        ))}
      </span>
    </button>
  );
}

export function MuaSays({ mood, children }: { mood: MuaMood; children: string }) {
  return (
    <div className="flex items-center gap-2 sm:gap-4">
      <Mua mood={mood} className="w-24 sm:w-36" />
      <p role="status" className="relative min-w-0 flex-1 border-2 border-ink bg-paper p-4 font-semibold leading-relaxed text-ink" data-testid="status-mua">
        <span aria-hidden="true" className="absolute -left-[0.55rem] top-1/2 size-4 -translate-y-1/2 rotate-45 border-b-2 border-l-2 border-ink bg-paper" />
        {children}
      </p>
    </div>
  );
}
