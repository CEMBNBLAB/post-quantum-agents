import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { useLang, usePageMeta } from '@/lib/i18n';

export default function NotFound() {
  const { t } = useLang();
  const title = t('This thread leads nowhere.', 'Bu ip hiçbir yere bağlı değil.', '这条线索没有通向任何地方。');
  usePageMeta(`${t('Page not found', 'Sayfa bulunamadı', '页面未找到')} | Post-Quantum Agents`, title);
  return (
    <section className="grid min-h-[70dvh] items-center bg-rose">
      <div className="wrap py-20">
        <h1 className="display max-w-[12ch] text-5xl sm:text-8xl">{title}</h1>
        <p className="mt-6 text-lg">{t('The page does not exist or has moved.', 'Sayfa yok veya taşınmış.', '页面不存在或已迁移。')}</p>
        <Link href="/" className="btn btn-ink mt-8" data-testid="link-404-home">
          {t('Go to the home page', 'Ana sayfaya git', '返回首页')} <ArrowRight className="size-5" />
        </Link>
      </div>
    </section>
  );
}
