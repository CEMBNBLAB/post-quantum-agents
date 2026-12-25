import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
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
