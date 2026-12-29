// The way back from a docs page to the docs hub.
import { Link } from 'wouter';
import { ArrowLeft } from 'lucide-react';
import { useLang } from '@/lib/i18n';

export function AllDocs({ className = '' }: { className?: string }) {
  const { t } = useLang();
  return (
    <div className={className}>
      <Link href="/docs" className="link inline-flex min-h-11 items-center gap-1 text-sm font-bold" data-testid="link-all-docs">
        <ArrowLeft className="size-4" aria-hidden="true" /> {t('All Docs', 'Tüm Dokümanlar', '所有文档')}
      </Link>
    </div>
  );
}
