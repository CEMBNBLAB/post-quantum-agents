import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { useLang, usePageMeta } from '@/lib/i18n';

export default function NotFound() {
  const { t } = useLang();
  const title = t('This thread leads nowhere.', 'Bu ip hiçbir yere bağlı değil.');
  usePageMeta(`${t('Page not found', 'Sayfa bulunamadı')} | Post-Quantum Agents`, title);
  return (
    <section className="grid min-h-[70dvh] items-center bg-rose">
      <div className="wrap py-20">
        <h1 className="display max-w-[12ch] text-5xl sm:text-8xl">{title}</h1>
        <p className="mt-6 text-lg">{t('The page does not exist or has moved.', 'Sayfa yok veya taşınmış.')}</p>
        <Link href="/" className="btn btn-ink mt-8" data-testid="link-404-home">
          {t('Go to the home page', 'Ana sayfaya git')} <ArrowRight className="size-5" />
        </Link>
      </div>
    </section>
  );
}
