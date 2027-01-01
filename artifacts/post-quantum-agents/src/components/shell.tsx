import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { ChevronDown, Menu, ShieldCheck, X } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { WalletButton } from '@/components/wallet-button';
import type { Lang, Readiness } from '@/lib/pqa/index';
import { useLang } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { useWalletConnect } from '@/lib/wallet-connect';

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
const COMMUNITY_X = 'https://x.com/qpagents';

function LanguageToggle() {
  const { lang, setLang, t } = useLang();
  const options: { id: Lang; label: string; name: string }[] = [
    { id: 'en', label: 'EN', name: 'English' },
    { id: 'tr', label: 'TR', name: 'Türkçe' },
    { id: 'zh', label: '中文', name: '简体中文' },
  ];
  return (
    <div role="group" aria-label={t('Language', 'Dil', '语言')} className="flex border-2 border-ink">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          lang={o.id === 'zh' ? 'zh-CN' : o.id}
          aria-label={o.name}
          aria-pressed={lang === o.id}
          onClick={() => setLang(o.id)}
          data-testid={`button-lang-${o.id}`}
          className={cn(
            'h-10 w-7 whitespace-nowrap text-sm font-bold transition-colors min-[400px]:w-8 md:w-11 lg:w-9 xl:w-11',
            o.id === 'zh' && 'font-cjk w-8 min-[400px]:w-9',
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
      {t('Developed by ', 'Geliştiren: ', '开发者：')}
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

function AddressList({ items, className }: { items: typeof DONATION_WALLETS; className?: string }) {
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
    <ul className={cn('mt-3 grid gap-3', className)}>
      {items.map((w) => (
        <li key={w.id} className="flex flex-wrap items-center gap-3 border-2 border-paper/40 p-3">
          <div className="min-w-0 flex-1 basis-40">
            <p className="font-bold">{w.name}</p>
            <p className="mono mt-1 select-all break-all text-xs" data-testid={`text-donate-${w.id}`}>{w.address}</p>
          </div>
          <button
            type="button"
            onClick={() => copy(w.id, w.address)}
            className="h-11 shrink-0 border-2 border-paper px-4 text-sm font-bold transition-colors hover:bg-paper hover:text-ink"
            aria-label={t(`Copy ${w.name} address`, `${w.name} adresini kopyala`, `复制 ${w.name} 地址`)}
            data-testid={`button-copy-${w.id}`}
          >
            <span aria-live="polite">{copied === w.id ? t('Copied', 'Kopyalandı', '已复制') : t('Copy', 'Kopyala', '复制')}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

type NavLink = { href: string; label: string; also?: string[] };

function useNavigation() {
  const { t } = useLang();
  const wallet: NavLink[] = [
    { href: '/wallet', label: t('Secure Wallet', 'Güvenli Cüzdan', '安全钱包') },
    { href: '/mua', label: t('Shared Wallets', 'Ortak Cüzdanlar', '共享钱包') },
    { href: '/check', label: t('Check a Wallet', 'Cüzdan Kontrolü', '检查钱包') },
  ];
  const agents: NavLink[] = [
    { href: '/agent', label: t('Create an AI Agent', 'AI Ajan Oluştur', '创建 AI 代理') },
    { href: '/hub', label: t('Agent Directory', 'Ajan Dizini', '代理目录') },
    { href: '/developers', label: t('Agent Wallet API', 'Ajan Cüzdanı API’si', '代理钱包 API') },
  ];
  const fastlane: NavLink = { href: '/fastlane', label: t('Fast Lane', 'Hızlı Şerit', '快速通道') };
  const launchpad: NavLink = { href: '/launchpad', label: 'Launchpad', also: ['/presale'] };
  const sealedLaunch: NavLink = { href: '/launch', label: t('Sealed Launch', 'Gizli Lansman', '隐私发射') };
  const nft: NavLink = { href: '/nft', label: t('NFTs', 'NFT’ler', 'NFT') };
  const orbit: NavLink = { href: '/orbit', label: t('PQ Orbit', 'PQ Yörünge', 'PQ 轨道') };
  const pqa: NavLink = { href: '/burns', label: '$PQA' };
  const docs: NavLink = { href: '/docs', label: t('Docs', 'Dokümanlar', '文档'), also: ['/how', '/sdk', '/chains', '/verify', '/lab'] };
  return {
    groups: [
      { id: 'wallet', label: t('Wallet', 'Cüzdan', '钱包'), links: wallet },
      { id: 'agents', label: t('AI Agents', 'AI Ajanlar', 'AI 代理'), links: agents },
      { id: 'launch', label: t('Launch', 'Lansman', '发射'), links: [launchpad, sealedLaunch] },
    ],
    singles: [fastlane, orbit, nft, pqa],
    docs,
  };
}

const testName = (href: string) => href.slice(1);
const topItem = 'inline-flex h-11 items-center gap-1 whitespace-nowrap px-1 text-sm font-bold transition-colors xl:px-1.5';

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useLang();
  const { address } = useWalletConnect();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const { groups, singles, docs } = useNavigation();

  useEffect(() => {
    setOpen(false);
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [location]);

  const isCurrent = (l: NavLink) => [l.href, ...(l.also ?? [])].some((href) => location === href || location.startsWith(`${href}/`));
  const current = (l: NavLink) => (isCurrent(l) ? 'page' as const : undefined);
  const account: NavLink = { href: '/profile', label: address ? t('My account', 'Hesabım', '我的账户') : t('Profile', 'Profil', '个人资料') };

  const mobileLink = (l: NavLink, className?: string) => (
    <Link
      key={l.href}
      href={l.href}
      onClick={() => setOpen(false)}
      aria-current={current(l)}
      className={cn('flex min-h-11 items-center py-1 font-bold leading-tight', isCurrent(l) && 'text-madder', className)}
      data-testid={`link-mobile-${testName(l.href)}`}
    >
      {l.label}
    </Link>
  );

  return (
    <div className="flex min-h-[100dvh] flex-col">
      <a href="#main" className="sr-only z-50 bg-ink px-4 py-3 text-paper focus:not-sr-only focus:fixed focus:left-4 focus:top-4" data-testid="link-skip">
        {t('Skip to content', 'İçeriğe geç', '跳至内容')}
      </a>

      <header className="sticky top-0 z-40 border-b-2 border-ink bg-rose">
        <div className="wrap flex h-[4.5rem] items-center gap-1 max-sm:px-3 min-[400px]:gap-1.5 sm:gap-3 lg:gap-1.5 xl:gap-3">
          <Link href="/" className="display flex shrink-0 items-center gap-1 whitespace-nowrap text-[0.72rem] min-[360px]:text-[0.8rem] min-[400px]:gap-1.5 sm:gap-3 sm:text-lg lg:text-base" data-testid="link-home">
            <Mark className="size-6 shrink-0 min-[360px]:size-7 sm:size-9" />
            <span className="leading-none lg:max-xl:sr-only">
              Post-Quantum
              <br />
              Agents
            </span>
          </Link>

          <nav className="ml-2 hidden items-center lg:ml-0 lg:flex xl:ml-4" aria-label={t('Main', 'Ana menü', '主菜单')}>
            {groups.map((g) => (
              <DropdownMenu key={g.id} modal={false}>
                <DropdownMenuTrigger className={cn(topItem, 'group', g.links.some(isCurrent) ? 'bg-ink text-paper' : 'hover:bg-ink/10')} data-testid={`button-nav-${g.id}`}>
                  {g.label}
                  <ChevronDown className="size-4 group-data-[state=open]:rotate-180" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-56 border-2 border-ink bg-paper text-ink">
                  {g.links.map((l) => (
                    <DropdownMenuItem key={l.href} asChild className="min-h-11 cursor-pointer font-bold">
                      <Link href={l.href} aria-current={current(l)} data-testid={`link-nav-${testName(l.href)}`}>{l.label}</Link>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ))}
            {singles.map((l) => (
              <Link key={l.href} href={l.href} aria-current={current(l)} className={cn(topItem, isCurrent(l) ? 'bg-ink text-paper' : 'hover:bg-ink/10')} data-testid={`link-nav-${testName(l.href)}`}>
                {l.label}
              </Link>
            ))}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-1 min-[400px]:gap-1.5 sm:gap-3 lg:gap-1.5 xl:gap-3">
            <Link href={docs.href} aria-current={current(docs)} className={cn('link hidden min-h-11 items-center text-sm sm:inline-flex', isCurrent(docs) && 'text-madder')} data-testid="link-nav-docs">
              {docs.label}
            </Link>
            <WalletButton />
            <LanguageToggle />
            <button
              type="button"
              className="grid h-11 w-9 place-items-center border-2 border-ink min-[400px]:w-11 lg:hidden"
              aria-expanded={open}
              aria-controls="mobile-nav"
              aria-label={open ? t('Close menu', 'Menüyü kapat', '关闭菜单') : t('Open menu', 'Menüyü aç', '打开菜单')}
              onClick={() => setOpen(!open)}
              data-testid="button-menu"
            >
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          </div>
        </div>
        {open && (
          <nav id="mobile-nav" className="max-h-[calc(100dvh-4.6rem)] overflow-y-auto border-t-2 border-ink lg:hidden" aria-label={t('Main', 'Ana menü', '主菜单')}>
            <div className="wrap pb-4">
              <div className="grid grid-cols-2 gap-x-4 border-b-2 border-ink/25 py-3">
                {groups.map((g) => (
                  <div key={g.id}>
                    <p className="display text-xl">{g.label}</p>
                    {g.links.map((l) => mobileLink(l, 'text-sm'))}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-x-4 py-2">
                {[...singles, docs, account].map((l) => mobileLink(l))}
              </div>
            </div>
          </nav>
        )}
      </header>

      <main id="main" className="flex-1">{children}</main>

      <Footer />
    </div>
  );
}

function Footer() {
  const { t } = useLang();
  const { groups, singles, docs } = useNavigation();
  const [wallet, agents] = [groups[0]!.links, groups[1]!.links];
  const link = 'inline-flex min-h-9 items-center text-sm font-semibold hover:text-rose';
  const heading = 'display mb-2 text-xl';
  const internal = (l: NavLink) => (
    <li key={l.href}>
      <Link href={l.href} className={link} data-testid={`link-footer-${testName(l.href)}`}>{l.label}</Link>
    </li>
  );
  const product: NavLink[] = [...wallet, { href: '/agent', label: t('AI Agents', 'AI Ajanlar', 'AI 代理') }, agents[1]!, ...singles, ...groups.slice(2).flatMap((g) => g.links)];
  const learn: NavLink[] = [
    { href: docs.href, label: t('Docs Hub', 'Doküman Merkezi', '文档中心') },
    { href: '/how', label: t('How it works', 'Nasıl çalışır', '运作方式') },
    { href: '/sdk', label: 'SDK' },
    { href: '/chains', label: t('Network support', 'Ağ desteği', '网络支持') },
    { href: '/verify', label: t('Verify', 'Doğrula', '验证') },
    { href: '/lab', label: t('Agent Lab', 'Ajan Laboratuvarı', '代理实验室') },
  ];

  return (
    <footer className="bg-ink text-paper">
      <div className="wrap grid gap-8 py-10 sm:grid-cols-2 lg:grid-cols-[1fr_1.6fr_1fr_1fr]">
        <nav aria-label={t('Product', 'Ürün', '产品')}>
          <h2 className={heading}>{t('Product', 'Ürün', '产品')}</h2>
          <ul>{product.map(internal)}</ul>
        </nav>

        <section id="token" aria-labelledby="token-title">
          <h2 id="token-title" className={heading}>$PQA</h2>
          <Link href="/burns" className={link} data-testid="link-footer-burns">{t('$PQA & Burns', '$PQA ve Yakımlar', '$PQA 与销毁')}</Link>
          <p className="mt-2 text-sm font-bold">{t('Contract address', 'Sözleşme adresi', '合约地址')}</p>
          <AddressList items={[PQA_TOKEN]} />
          <a href={`https://bscscan.com/token/${PQA_TOKEN.address}`} target="_blank" rel="noopener noreferrer" className={cn(link, 'link')} data-testid="link-bscscan">
            {t('View on BscScan', 'BscScan’de gör', '在 BscScan 上查看')}
          </a>
          <p className="text-xs leading-relaxed text-paper/80">
            {t(
              'No product on this site requires holding $PQA today. This is not investment advice: you could lose everything you put in. It is a token contract, not a wallet: do not send funds to it.',
              'Bu sitedeki hiçbir ürün bugün $PQA tutmanı gerektirmez. Yatırım tavsiyesi değildir: yatırdığın paranın tamamını kaybedebilirsin. Bu bir cüzdan değil, token sözleşmesidir: bu adrese para gönderme.',
              '此网站目前没有任何产品要求持有 $PQA。这不是投资建议：你投入的资金可能全部亏损。这是代币合约，不是钱包：请勿向其发送资金。',
            )}
          </p>
        </section>

        <nav aria-label={t('Docs', 'Dokümanlar', '文档')}>
          <h2 className={heading}>{t('Docs', 'Dokümanlar', '文档')}</h2>
          <ul>{learn.map(internal)}</ul>
        </nav>

        <div>
          <h2 className={heading}>{t('Community', 'Topluluk', '社区')}</h2>
          <a href={COMMUNITY_X} target="_blank" rel="noopener noreferrer" className={cn(link, 'flex')} data-testid="link-footer-x">X · @qpagents</a>
          <a href={REPO} target="_blank" rel="noopener noreferrer" className={cn(link, 'flex gap-2')} data-testid="link-footer-github">
            <ShieldCheck className="size-4" aria-hidden="true" />GitHub
          </a>
          <Credit testId="link-footer-developer" className="mt-2 block text-sm" />
        </div>
      </div>

      <div className="wrap border-t border-paper/25 py-6">
        <details id="donate">
          <summary className="flex min-h-11 cursor-pointer items-center font-bold" data-testid="button-support">{t('Support the project', 'Projeyi destekle', '支持项目')}</summary>
          <p className="max-w-[60ch] text-sm text-paper/80">
            {t('Donations are optional. Send only on the network shown next to the address.', 'Bağış isteğe bağlıdır. Yalnızca adresin yanında yazan ağ üzerinden gönder.', '捐赠为自愿行为。请仅通过地址旁标明的网络发送。')}
          </p>
          <AddressList items={DONATION_WALLETS} className="lg:grid-cols-2" />
        </details>
        <p className="mt-4 max-w-[90ch] text-xs leading-relaxed text-paper/75">
          <span className="display mr-2 text-base text-paper">Post-Quantum Agents</span>
          {t(
            'Open source. The Agent Lab is a simulation. PQ Safe Wallet, Agent Studio, Mua vaults, the Quantum Launchpad and Pre-Sale send real transactions, on BSC testnet only, to contracts that have not been audited. The Agent Directory stores the real files people publish there. Not affiliated with BNB Chain.',
            'Açık kaynaklıdır. Ajan Laboratuvarı bir simülasyondur. PQ Safe Wallet, Agent Studio, Mua kasaları, Kuantum Launchpad ve Ön Satış yalnızca BSC testnetinde, denetlenmemiş sözleşmelere gerçek işlem gönderir. Ajan Dizini, yayımlanan gerçek dosyaları saklar. BNB Chain ile bağlantılı değildir.',
            '开源项目。代理实验室是模拟环境。PQ Safe Wallet、Agent Studio、Mua 金库、Quantum Launchpad 和 Pre-Sale 仅在 BSC 测试网上向未经审计的合约发送真实交易。代理目录会存储用户发布的真实文件。与 BNB Chain 无关联。',
          )}
        </p>
      </div>
    </footer>
  );
}
