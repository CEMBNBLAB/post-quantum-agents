import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { useLang } from '@/lib/i18n';
import { TESTNET } from '@/lib/onchain/account';

export function Explorer({ path, value }: { path: 'tx' | 'address'; value: string }) {
  return (
    <a className="link mono inline-flex min-h-11 items-center gap-1 text-sm" href={`${TESTNET.explorer}/${path}/${value}`} target="_blank" rel="noopener noreferrer">
      {value.slice(0, 8)}…{value.slice(-6)} <ArrowUpRight className="size-4" aria-hidden="true" />
    </a>
  );
}

export function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t-2 border-ink py-8">
      <h2 className="display text-2xl sm:text-3xl">{title}</h2>
      <div className="mt-5">{children}</div>
    </section>
  );
}

/** How long a payment can still be signed and sent, by the chain's clock. */
export function TimeLeft({ seconds }: { seconds: number }) {
  const { t } = useLang();
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.max(1, Math.floor(seconds / 60));
  return (
    <span className="text-sm text-muted-foreground">
      {hours ? t(`Expires in ${hours} h`, `${hours} saat içinde süresi dolar`, `将在 ${hours} 小时后过期`) : t(`Expires in ${minutes} min`, `${minutes} dakika içinde süresi dolar`, `将在 ${minutes} 分钟后过期`)}
    </span>
  );
}
