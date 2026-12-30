import { Link, useLocation } from 'wouter';
import { CheckSquare, FlaskConical, Shield } from 'lucide-react';
import { useLang } from '@/lib/i18n';

export function LaunchSubnav() {
  const [location] = useLocation();
  const { t } = useLang();

  const items = [
    {
      href: '/launch',
      label: t('Overview', 'Genel Bakış', '概览'),
      icon: <Shield className="size-4" aria-hidden="true" />,
    },
    {
      href: '/launch/sandbox',
      label: t('60s Judge Sandbox', '60 sn Jüri Sandbox', '60秒评委沙盒'),
      icon: <FlaskConical className="size-4" aria-hidden="true" />,
    },
    {
      href: '/launch/judges',
      label: t('Judges Proof', 'Jüri Kanıtları', '评委证明'),
      icon: <CheckSquare className="size-4" aria-hidden="true" />,
    },
  ];

  return (
    <div className="border-b-[1.5px] border-[#320C1A] bg-[#FAF0F2]/95">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 sm:px-6">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 bg-[#320C1A] px-2 py-0.5 font-mono text-[11px] font-bold uppercase tracking-wider text-[#FAF0F2]">
            PQ Sealed Launch
          </span>
          <span className="hidden font-mono text-xs text-[#320C1A]/70 sm:inline">
            Flap Pool Launch · Zama FHE · BEP-736 ML-DSA-65
          </span>
        </div>
        <nav className="flex flex-wrap items-center gap-1.5" aria-label={t('Sealed Launch navigation', 'Gizli Lansman menüsü', '隐私发射导航')}>
          {items.map((item) => {
            const active = location === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                data-testid={`link-launch-subnav-${item.href.replace(/^\/launch\/?/, '') || 'home'}`}
                className={`inline-flex items-center gap-1.5 border-[1.5px] px-3 py-1.5 text-xs font-bold transition-colors sm:text-sm ${
                  active
                    ? 'border-[#320C1A] bg-[#320C1A] text-[#FAF0F2]'
                    : 'border-transparent text-[#320C1A] hover:border-[#320C1A]/40 hover:bg-[#F4AEBE]/40'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
