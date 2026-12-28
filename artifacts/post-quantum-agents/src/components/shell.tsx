import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { Flame, Menu, ShieldCheck, X } from 'lucide-react';
import { WalletButton } from '@/components/wallet-button';
import type { Lang, Readiness } from '@/lib/pqa/index';
import { useLang } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function Mark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" shapeRendering="crispEdges">
      <path fill="#320c1c" d="M12 0h8v4h4v4h4v4h4v8h-4v4h-4v4h-4v4h-8v-4H8v-4H4v-4H0v-8h4V8h4V4h4z" />
      <path fill="#cc3a19" d="M12 8h8v4h4v8h-4v4h-8v-4H8v-8h4z" />
      <path fill="#faeff2" d="M14 14h4v4h-4z" />
    </svg>
  );
}

/** Woven edge used where two fields of colour meet. */
export function Selvedge({ from, to, thread }: { from: string; to: string; thread: string }) {
  const id = `s${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return (
    <svg className="block h-6 w-full" aria-hidden="true" shapeRendering="crispEdges">
      <defs>
        <pattern id={id} width="48" height="24" patternUnits="userSpaceOnUse">
          <path fill={from} d="M0 0h48v24H0z" />
          <path fill={to} d="M0 24v-6h6v-6h6V6h6V0h12v6h6v6h6v6h6v6z" />
          <path fill={thread} d="M18 18v-6h12v6h6v6H12v-6z" />
        </pattern>
      </defs>
      <rect width="100%" height="24" fill={`url(#${id})`} />
    </svg>
  );
}

/** How far native support has come: solid is live, dashed is proposed, dotted is absent. */
export function ReadinessThread({ readiness, className }: { readiness: Readiness; className?: string }) {
  const end = readiness === 'testnet' ? 66 : readiness === 'draft' ? 33 : 0;
  return (
    <svg className={cn('block h-4 w-full', className)} aria-hidden="true">
      <line x1="0" x2="100%" y1="8" y2="8" stroke="currentColor" strokeWidth="2" strokeDasharray="2 8" opacity="0.55" />
      {end > 0 && (
        <line x1="0" x2={`${end}%`} y1="8" y2="8" stroke="currentColor" strokeWidth="8" strokeDasharray={readiness === 'draft' ? '14 7' : undefined} />
      )}
    </svg>
  );
}

const REPO = 'https://github.com/CEMBNBLAB/post-quantum-agents';

function RepoLink({ testId, className }: { testId: string; className?: string }) {
  const { t } = useLang();
  return (
    <a href={REPO} target="_blank" rel="noopener noreferrer" className={cn('inline-flex min-h-11 items-center gap-2 text-sm font-bold', className)} data-testid={testId}>
      <ShieldCheck className="size-4" aria-hidden="true" />
      <span>{t('Open source', 'Açık kaynak')}</span><span className="link">GitHub</span>
    </a>
  );
}

function LanguageToggle() {
  const { lang, setLang, t } = useLang();
  const options: { id: Lang; label: string; name: string }[] = [
    { id: 'en', label: 'EN', name: 'English' },
    { id: 'tr', label: 'TR', name: 'Türkçe' },
  ];
  return (
    <div role="group" aria-label={t('Language', 'Dil')} className="flex border-2 border-ink">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          lang={o.id}
          aria-label={o.name}
          aria-pressed={lang === o.id}
          onClick={() => setLang(o.id)}
          data-testid={`button-lang-${o.id}`}
          className={cn(
            'h-10 w-9 text-sm font-bold transition-colors sm:w-11',
            lang === o.id ? 'bg-ink text-paper' : 'hover:bg-ink/10',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Credit({ testId, className }: { testId: string; className?: string }) {
  const { t } = useLang();
  return (
    <span className={className}>
      {t('Developed by ', 'Geliştiren: ')}
      <a href="https://x.com/CemBNB" target="_blank" rel="noopener noreferrer" className="link" data-testid={testId}>
        @CemBNB
      </a>
    </span>
  );
}

const DONATION_WALLETS = [
  { id: 'solana', name: 'Solana', address: 'ACRPB8JvHBjVYcsJxwEmqGegdd8uuwnZKoruaoMVdbpq' },
  { id: 'bnb', name: 'BNB Smart Chain', address: '0x844ABF9b1DBa2cdb6Bbd24AAD2ebd8bBb73979d2' },
];

const PQA_TOKEN = { id: 'pqa-token', name: 'BNB Smart Chain', address: '0x0dc7c94a5e0d912613682c10bb7183aecb137777' };

function AddressList({ items }: { items: typeof DONATION_WALLETS }) {
  const { t } = useLang();
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(id: string, address: string) {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(id);
    } catch {
      // Clipboard can be blocked; the address stays selectable.
      setCopied(null);
    }
  }

  return (
    <ul className="mt-6 grid gap-4 lg:grid-cols-2">
      {items.map((w) => (
        <li key={w.id} className="flex items-center gap-4 border-2 border-paper/40 p-4">
          <div className="min-w-0 flex-1">
            <p className="font-bold">{w.name}</p>
            <p className="mono mt-1 select-all break-all text-sm" data-testid={`text-donate-${w.id}`}>{w.address}</p>
          </div>
          <button
            type="button"
            onClick={() => copy(w.id, w.address)}
            className="h-11 shrink-0 border-2 border-paper px-4 text-sm font-bold transition-colors hover:bg-paper hover:text-ink"
            aria-label={t(`Copy ${w.name} address`, `${w.name} adresini kopyala`)}
            data-testid={`button-copy-${w.id}`}
          >
            <span aria-live="polite">{copied === w.id ? t('Copied', 'Kopyalandı') : t('Copy', 'Kopyala')}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Token() {
  const { t } = useLang();
  return (
    <section id="token" aria-labelledby="token-title" className="wrap border-b border-paper/25 py-12">
      <h2 id="token-title" className="display text-3xl">{t('PQA token', 'PQA token')}</h2>
      <p className="mt-3 max-w-[60ch] text-paper/80">
        {t(
          'PQAGENTS (PQA) contract address. Nothing on this site requires or uses the token. This is not investment advice: you could lose everything you put in.',
          'PQAGENTS (PQA) sözleşme adresi. Bu sitedeki hiçbir özellik tokeni gerektirmez veya kullanmaz. Yatırım tavsiyesi değildir: yatırdığınız paranın tamamını kaybedebilirsiniz.',
        )}
      </p>
      <p className="mt-2 max-w-[60ch] text-paper/80">
        {t('It is a token contract, not a wallet. Do not send funds to it. ', 'Bu bir cüzdan değil, token sözleşmesidir. Bu adrese para göndermeyin. ')}
        <a href={`https://bscscan.com/token/${PQA_TOKEN.address}`} target="_blank" rel="noopener noreferrer" className="link" data-testid="link-bscscan">
          {t('View on BscScan', 'BscScan’de gör')}
        </a>
      </p>
      <AddressList items={[PQA_TOKEN]} />
      <Link href="/burns" className="mt-4 inline-flex min-h-11 items-center gap-2 border-2 border-paper px-4 py-2 text-sm font-bold transition-colors hover:bg-paper hover:text-ink" data-testid="link-footer-burns">
        <Flame className="size-4" aria-hidden="true" />{t('Live Buyback & Burn Tracker', 'Canlı Geri Alım ve Yakım Takibi')} →
      </Link>
    </section>
  );
}

function Donate() {
  const { t } = useLang();
  return (
    <section id="donate" aria-labelledby="donate-title" className="wrap border-b border-paper/25 py-12">
      <h2 id="donate-title" className="display text-3xl">{t('Support the project', 'Projeyi destekle')}</h2>
      <p className="mt-3 max-w-[60ch] text-paper/80">
        {t(
          'Donations are optional. Send only on the network shown next to the address.',
          'Bağış isteğe bağlıdır. Yalnızca adresin yanında yazan ağ üzerinden gönderin.',
        )}
      </p>
      <AddressList items={DONATION_WALLETS} />
    </section>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useLang();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [location]);

  const links = [
    { href: '/wallet', label: t('PQ Safe Wallet', 'PQ Güvenli Cüzdan') },
    { href: '/mua', label: 'Mua' },
    { href: '/launchpad', label: 'Launchpad', also: '/presale' },
    { href: '/sdk', label: 'SDK' },
    { href: '/agent', label: t('Agent Studio', 'Ajan Stüdyosu') },
    { href: '/lab', label: t('Agent lab', 'Ajan laboratuvarı') },
    { href: '/check', label: t('Risk scanner', 'Risk tarayıcı') },
    { href: '/chains', label: 'BNB Chain' },
    { href: '/how', label: t('How it works', 'Nasıl çalışır') },
    { href: '/hub', label: 'Hub' },
    { href: '/verify', label: t('Verify', 'Doğrula') },
    { href: '/profile', label: t('Profile', 'Profil') },
  ];

  const isCurrent = (href: string, also?: string) => location === href || location === also || location.startsWith(`${href}/`);

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <a href="#main" className="sr-only z-50 bg-ink px-4 py-3 text-paper focus:not-sr-only focus:fixed focus:left-4 focus:top-4" data-testid="link-skip">
        {t('Skip to content', 'İçeriğe geç')}
      </a>

      <header className="sticky top-0 z-40 border-b-2 border-ink bg-rose">
        <div className="wrap flex h-[4.5rem] items-center gap-2 sm:gap-4">
          <Link href="/" className="display flex shrink-0 items-center gap-2 text-[0.95rem] sm:gap-3 sm:text-lg" data-testid="link-home">
            <Mark className="size-8 sm:size-9" />
            <span className="sr-only leading-none sm:not-sr-only">
              Post-Quantum
              <br />
              Agents
            </span>
          </Link>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <Link href="/wallet" aria-current={isCurrent('/wallet') ? 'page' : undefined} className="hidden h-11 items-center gap-2 whitespace-nowrap border-2 border-ink px-3 text-sm font-bold xl:inline-flex" data-testid="link-header-wallet">
              <ShieldCheck className="size-4" aria-hidden="true" />{t('PQ Safe Wallet', 'PQ Güvenli Cüzdan')}
            </Link>
            <WalletButton />
            <RepoLink testId="link-header-github" className="hidden lg:inline-flex" />
            <Credit testId="link-header-developer" className="hidden text-sm 2xl:inline" />
            <LanguageToggle />
            <button
              type="button"
              className="grid size-11 place-items-center border-2 border-ink lg:hidden"
              aria-expanded={open}
              aria-controls="mobile-nav"
              aria-label={open ? t('Close menu', 'Menüyü kapat') : t('Open menu', 'Menüyü aç')}
              onClick={() => setOpen(!open)}
              data-testid="button-menu"
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        <nav className="hidden border-t-2 border-ink lg:block" aria-label={t('Main', 'Ana menü')}>
          <div className="wrap flex flex-wrap gap-0.5 py-1">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={isCurrent(l.href, l.also) ? 'page' : undefined}
                className={cn('whitespace-nowrap px-2.5 py-1.5 font-semibold transition-colors', isCurrent(l.href) ? 'bg-ink text-paper' : 'hover:bg-ink/10')}
                data-testid={`link-nav-${l.href.slice(1)}`}
              >
                {l.label}
              </Link>
            ))}
          </div>
        </nav>
        {open && (
          <nav id="mobile-nav" className="wrap border-t-2 border-ink pb-6 lg:hidden" aria-label={t('Main', 'Ana menü')}>
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                onClick={() => setOpen(false)}
                aria-current={isCurrent(l.href, l.also) ? 'page' : undefined}
                className={cn('display block border-b-2 border-ink/25 py-4 text-3xl', isCurrent(l.href) && 'text-ink/60')}
                data-testid={`link-mobile-${l.href.slice(1)}`}
              >
                {l.label}
              </Link>
            ))}
            <RepoLink testId="link-mobile-github" className="mt-5 flex" />
            <Credit testId="link-mobile-developer" className="mt-2 block" />
          </nav>
        )}
      </header>

      <main id="main" className="flex-1">{children}</main>

      <footer className="bg-ink text-paper">
        <Token />
        <Donate />
        <div className="wrap grid gap-12 py-16 md:grid-cols-[1.5fr_1fr_1fr] md:py-20">
          <div>
            <p className="display text-3xl sm:text-4xl">Post-Quantum Agents</p>
            <p className="mt-5 max-w-[46ch] leading-relaxed text-paper/80">
              {t(
                'Open source. The agent lab is a simulation. PQ Safe Wallet, My agent, Mua vaults, the Quantum Launchpad and Pre-Sale send real transactions, on BSC testnet only, to contracts that have not been audited. The Hub stores the real files people publish there. Not affiliated with BNB Chain.',
                'Açık kaynaklıdır. Ajan laboratuvarı bir simülasyondur. PQ Güvenli Cüzdan, Ajanım, Mua kasaları, Kuantum Launchpad ve Ön Satış yalnızca BSC testnetinde, denetlenmemiş sözleşmelere gerçek işlem gönderir. Hub, yayımlanan gerçek dosyaları saklar. BNB Chain ile bağlantılı değildir.',
              )}
            </p>
          </div>
          <nav aria-label={t('Footer', 'Alt menü')}>
            <ul className="space-y-1">
              {links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="inline-block py-1.5 font-semibold hover:text-rose" data-testid={`link-footer-${l.href.slice(1)}`}>
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          <div>
            <Credit testId="link-footer-developer" className="text-lg" />
            <RepoLink testId="link-footer-github" className="mt-3 flex" />
          </div>
        </div>
      </footer>
    </div>
  );
}
