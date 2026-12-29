// A collapsed section for secondary or technical content.
import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';

export function Disclosure({ title, hint, children, className, testId }: { title: string; hint?: string; children: ReactNode; className?: string; testId: string }) {
  return (
    <details className={cn('group border-2 border-ink bg-card text-ink', className)} data-testid={testId}>
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="display block text-xl">{title}</span>
          {hint && <span className="block text-sm">{hint}</span>}
        </span>
        <Plus className="size-5 shrink-0 group-open:rotate-45" aria-hidden="true" />
      </summary>
      <div className="space-y-4 border-t-2 border-ink p-4">{children}</div>
    </details>
  );
}
