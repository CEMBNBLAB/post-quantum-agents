import { lazy, Suspense, useState } from 'react';
import { Link } from 'wouter';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, Copy, Flame, Plus } from 'lucide-react';
import { createAgent, parseAmount, randomAddress, signAction } from '@/lib/pqa/index';
import { Cloth } from '@/components/cloth';
import { PQA_TOKEN_ADDRESS, fetchBurns, groupDigits, ledgerView } from '@/lib/burns';
import { useLang, usePageMeta } from '@/lib/i18n';
import { TESTNET } from '@/lib/onchain/account';

const GenesisPreviews = lazy(() => import('@/components/genesis-previews'));

/** One real signature, only to be woven beside the headline. */
function heroSignature() {
  const agent = createAgent({ name: 'Courier', chain: 'bnb', limit: parseAmount('0.25', 'bnb'), allowedRecipient: randomAddress('bnb') });
  return signAction(agent, { recipient: agent.allowedRecipient, amount: parseAmount('0.12', 'bnb') }).signature;
}

const h2 = 'display text-3xl sm:text-5xl';

export default function Home() {
  const { t, lang } = useLang();
  const [signature] = useState(heroSignature);
  const [copied, setCopied] = useState(false);
  const burns = useQuery({ queryKey: ['pqa-burns'], queryFn: fetchBurns, retry: 1 });
  const view = burns.data ?? ledgerView();
  const fromChain = view.source === 'live' && !burns.isError;

  usePageMeta(
    t('Post-Quantum Agents — A safer wallet for you and your AI agents on BNB Chain', 'Post-Quantum Agents — BNB Chain’de sen ve AI ajanların için daha güvenli bir cüzdan', 'Post-Quantum Agents — BNB Chain 上为你和 AI 代理打造的更安全钱包'),
    t(
      'Set spending limits for you and your AI agents, with security designed to resist future quantum computers. Try it free on the BNB Chain test network. Unaudited.',
      'Sen ve AI ajanların için harcama limitleri koy; güvenlik, geleceğin kuantum bilgisayarlarına dayanacak şekilde tasarlandı. BNB Chain test ağında ücretsiz dene. Denetlenmedi.',
      '为你和 AI 代理设置支出限额，安全设计旨在抵御未来的量子计算机。可在 BNB Chain 测试网络免费体验。未经审计。',
    ),
  );

  const createWallet = t('Create a secure wallet', 'Güvenli cüzdan oluştur', '创建安全钱包');

  const risks = [
    {
      title: t('Today’s risk', 'Bugünün riski', '当下的风险'),
      body: t(
        'A stolen wallet key or a malicious token approval can drain funds in seconds. Spending limits and a separate cold key limit what a thief can take, even if an everyday key leaks.',
        'Çalınan bir cüzdan anahtarı ya da kötü niyetli bir token onayı parayı saniyeler içinde boşaltabilir. Harcama limitleri ve ayrı bir soğuk anahtar, günlük anahtarın sızsa bile hırsızın alabileceklerini sınırlar.',
        '钱包密钥被盗或恶意代币授权，都可能在几秒内掏空资金。即使日常使用的密钥泄露，支出限额和独立的冷密钥也能限制窃贼可转走的资金。',
      ),
    },
    {
      title: t('Tomorrow’s risk', 'Yarının riski', '未来的风险'),
      body: t(
        'Future quantum computers could break today’s wallet signatures (ECDSA). Post-quantum signatures (ML-DSA / SLH-DSA) prepare your wallet ahead of time.',
        'Geleceğin kuantum bilgisayarları bugünün cüzdan imzalarını (ECDSA) kırabilir. Post-quantum imzalar (ML-DSA / SLH-DSA) cüzdanını önceden hazırlar.',
        '未来的量子计算机可能破解当今的钱包签名（ECDSA）。后量子签名（ML-DSA / SLH-DSA）可让你的钱包提前做好准备。',
      ),
    },
  ];

  const features = [
    { href: '/wallet', title: t('Secure Wallet', 'Güvenli Cüzdan', '安全钱包'), body: t('Set spending limits, protect assets with post-quantum keys, and recover access.', 'Harcama limitleri koy, varlıklarını post-quantum anahtarlarla koru ve erişimini kurtar.', '设置支出限额，使用后量子密钥保护资产，并恢复访问权限。') },
    { href: '/agent', title: t('AI Agents', 'AI Ajanlar', 'AI 代理'), body: t('Let an AI agent pay automatically, only within rules and budgets you set.', 'AI ajanın yalnızca senin koyduğun kurallar ve bütçeler içinde otomatik ödeme yapsın.', '让 AI 代理自动付款，但仅限于你设定的规则和预算范围内。') },
    { href: '/nft', title: t('NFTs', 'NFT’ler', 'NFT'), body: t('Collectibles that can be locked behind an extra post-quantum security key.', 'Ek bir post-quantum güvenlik anahtarıyla kilitlenebilen koleksiyon parçaları.', '可通过额外的后量子安全密钥锁定的收藏品。'), note: t('On BSC testnet. Minting through the website is not open yet.', 'BSC testnet’te. Web sitesi üzerinden basım henüz açık değil.', '已部署到 BSC 测试网，网站铸造功能尚未开放。') },
    { href: '/launchpad', title: 'Launchpad', body: t('Create and trade test tokens on BNB testnet.', 'BNB testnet’te test tokenı oluştur ve al-sat yap.', '在 BNB 测试网上创建并交易测试代币。') },
  ];

  const faq = [
    [t('Is this on mainnet?', 'Bu mainnet’te mi?', '这是在主网上吗？'), t('Not yet. The wallet and agents run on BSC Testnet while BNB Chain prepares post-quantum precompile support. Try them free with test funds.', 'Henüz değil. BNB Chain post-quantum precompile desteğini hazırlarken cüzdan ve ajanlar BSC Testnet’te çalışıyor. Test fonlarıyla ücretsiz dene.', '还没有。钱包和代理目前运行在 BSC 测试网上，BNB Chain 正在准备后量子预编译支持。可使用测试资金免费体验。')],
    [t('Is it audited?', 'Denetlendi mi?', '经过审计了吗？'), t('No. It is open source and tested on testnet, but it has not been formally audited for mainnet funds.', 'Hayır. Açık kaynaklı ve testnet’te test edildi, ancak mainnet fonları için resmi bir denetimden geçmedi.', '没有。项目已开源并在测试网上测试，但尚未针对主网资金进行正式审计。')],
    [t('Do I need $PQA to use it?', 'Kullanmak için $PQA gerekiyor mu?', '使用时需要持有 $PQA 吗？'), t('No product requires holding $PQA today. $PQA is the community token, with burns you can check on chain and fee buybacks that are planned.', 'Bugün hiçbir ürün $PQA tutmayı gerektirmiyor. $PQA topluluk tokenıdır; yakımlarını zincirde kontrol edebilirsin, ücretlerden geri alım ise planlanıyor.', '目前没有任何产品要求持有 $PQA。$PQA 是社区代币，链上可查销毁记录，手续费回购则仍在计划中。')],
    [t('What does post-quantum mean?', 'Post-quantum ne demek?', '后量子是什么意思？'), t('Cryptography designed to stay secure even against future quantum computers that could break standard ECDSA wallet signatures.', 'Standart ECDSA cüzdan imzalarını kırabilecek gelecekteki kuantum bilgisayarlara karşı bile güvenli kalacak şekilde tasarlanmış kriptografi.', '一种旨在抵御未来量子计算机的密码学；这类计算机可能破解标准 ECDSA 钱包签名。')],
  ];

  return (
    <>
      <section className="border-b-2 border-ink bg-rose" data-testid="section-hero">
        <div className="wrap grid items-center gap-10 py-10 md:grid-cols-[1.5fr_1fr] lg:py-16">
          <div>
            <h1 className="display text-[clamp(2.4rem,5.6vw,4.75rem)]">{t('A safer wallet for you and your AI agents.', 'Sen ve AI ajanların için daha güvenli bir cüzdan.', '为你和你的 AI 代理打造的更安全钱包。')}</h1>
            <p className="mt-5 max-w-[54ch] text-lg leading-relaxed">
              {t(
                'Set spending limits, protect your NFTs, and use security designed to resist future quantum computers. Try it free on BNB Chain’s test network.',
                'Harcama limitleri koy, NFT’lerini koru ve geleceğin kuantum bilgisayarlarına dayanıklı güvenliği kullan. BNB Chain test ağında ücretsiz dene.',
                '设置支出限额，保护你的 NFT，并使用旨在抵御未来量子计算机的安全技术。在 BNB Chain 测试网上免费体验。',
              )}
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2">
              <Link href="/wallet" className="btn btn-ink" data-testid="link-hero-wallet">{createWallet} <ArrowRight className="size-5" aria-hidden="true" /></Link>
              <Link href="/check" className="link inline-flex min-h-11 items-center" data-testid="link-hero-check">{t('Check my wallet for free', 'Cüzdanımı ücretsiz kontrol et', '免费检查我的钱包')}</Link>
            </div>
            <p className="mt-4 flex items-center gap-2 text-sm font-bold" data-testid="text-hero-status">
              <span className="size-2.5 shrink-0 rounded-full bg-teal" aria-hidden="true" />
              {t('Available now on BNB testnet — try it with free test funds.', 'Şu an BNB testnet’te yayında — ücretsiz test fonlarıyla dene.', '现已在 BNB 测试网上开放——可使用免费测试资金体验。')}
            </p>
          </div>
          <div className="mx-auto hidden w-full max-w-[20rem] md:block">
            <Cloth bytes={signature} cols={51} animate label={t('A real ML-DSA-65 signature drawn as a woven cloth', 'Dokuma kumaş olarak çizilmiş gerçek bir ML-DSA-65 imzası', '以编织布料形式呈现的真实 ML-DSA-65 签名')} />
          </div>
        </div>
      </section>

      <section className="wrap py-10 lg:py-16" data-testid="section-why">
        <h2 className={h2}>{t('Why it matters', 'Neden önemli', '为何重要')}</h2>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {risks.map((r) => (
            <div key={r.title} className="border-2 border-ink bg-card p-5">
              <h3 className="display text-2xl">{r.title}</h3>
              <p className="mt-2 leading-relaxed">{r.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y-2 border-ink bg-ink text-paper" data-testid="section-features">
        <div className="wrap py-10 lg:py-16">
          <h2 className={h2}>{t('What you can do', 'Neler yapabilirsin', '你可以做什么')}</h2>
          <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {features.map((f) => (
              <li key={f.href}>
                <Link href={f.href} className="flex h-full flex-col gap-2 border-2 border-paper bg-paper p-4 text-ink hover:bg-rose" data-testid={`link-feature-${f.href.slice(1)}`}>
                  <h3 className="display flex items-center justify-between gap-2 text-2xl">{f.title}<ArrowRight className="size-5 shrink-0" aria-hidden="true" /></h3>
                  <p className="leading-relaxed">{f.body}</p>
                  {f.note && <p className="text-sm font-bold">{f.note}</p>}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="wrap py-10 lg:py-16" data-testid="section-steps">
        <h2 className={h2}>{t('Start in 3 steps', '3 adımda başla', '3 步开始使用')}</h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {[
            { title: t('Get free test BNB', 'Ücretsiz test BNB’si al', '获取免费测试 BNB'), action: <a className="btn btn-line mt-auto" href={TESTNET.faucet} target="_blank" rel="noopener noreferrer" data-testid="link-step-faucet">{t('Get test BNB', 'Test BNB’si al', '领取测试 BNB')} <ArrowUpRight className="size-4" aria-hidden="true" /></a> },
            { title: t('Create your PQ Safe Wallet', 'PQ Safe Wallet’ını oluştur', '创建你的 PQ Safe Wallet'), action: <Link className="btn btn-line mt-auto" href="/wallet" data-testid="link-step-wallet">{t('Create PQ Safe Wallet', 'PQ Safe Wallet oluştur', '创建 PQ Safe Wallet')}</Link> },
            { title: t('Make your first transfer and verify it', 'İlk transferini yap ve doğrula', '进行首次转账并验证'), action: <Link className="btn btn-line mt-auto" href="/verify" data-testid="link-step-verify">{t('Verify a transfer', 'Bir transferi doğrula', '验证一笔转账')}</Link> },
          ].map((s, i) => (
            <li key={s.title} className="flex flex-col gap-3 border-2 border-ink bg-card p-4">
              <span className="display grid size-10 place-items-center bg-madder text-xl text-paper" aria-hidden="true">{i + 1}</span>
              <h3 className="display text-xl">{s.title}</h3>
              {s.action}
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y-2 border-ink bg-rose" data-testid="section-pqa">
        <div className="wrap grid gap-8 py-10 lg:grid-cols-2 lg:py-16">
          <div className="min-w-0">
            <h2 className={h2}>$PQA</h2>
            <div className="mt-5 border-2 border-ink bg-ink p-4 text-paper">
              <p className="flex items-center gap-2 text-sm font-bold"><Flame className="size-4 text-rose" aria-hidden="true" />{t('Live now: burned on chain', 'Şu an yayında: zincirde yakılan', '现已上线：链上已销毁')}</p>
              <p className="mono mt-1 break-all text-3xl font-bold sm:text-4xl" data-testid="text-home-burned">{burns.isPending ? '…' : groupDigits(view.burned, lang)}</p>
              <p className="mt-1 text-xs text-paper/80">
                {fromChain
                  ? t('Read from BSC Mainnet: completed burns.', 'BSC Mainnet’ten okundu: tamamlanmış yakımlar.', '从 BSC 主网读取：已完成的销毁。')
                  : t('Completed burns. The chain has not answered just now, so this may be out of date.', 'Tamamlanmış yakımlar. Zincir şu an yanıt vermedi; rakam güncel olmayabilir.', '已完成的销毁。链刚才没有响应，因此数据可能不是最新的。')}
              </p>
            </div>
            <p className="mt-3 border-2 border-dashed border-ink p-3 text-sm">
              <strong>{t('On BSC testnet: ', 'BSC testnet’te: ', 'BSC 测试网：')}</strong>
              {t('a splitter contract for automated protocol buyback and burn is deployed. It is not on mainnet and has not been audited.', 'protokol gelirinden otomatik geri alım ve yakım yapan bir dağıtıcı sözleşme dağıtıldı. Mainnet’te değil ve denetimden geçmedi.', '用于协议自动回购和销毁的拆分合约已部署。尚未上主网，未经审计。')}
            </p>
            <p className="mt-3 text-sm font-bold">{t('Contract address (BNB Smart Chain)', 'Sözleşme adresi (BNB Smart Chain)', '合约地址（BNB Smart Chain）')}</p>
            <p className="mono select-all break-all text-xs" data-testid="text-home-ca">{PQA_TOKEN_ADDRESS}</p>
            <div className="flex flex-wrap items-center gap-x-5">
              <button type="button" className="link inline-flex min-h-11 items-center gap-1 text-sm" onClick={() => void navigator.clipboard.writeText(PQA_TOKEN_ADDRESS).then(() => setCopied(true), () => {})} data-testid="button-home-copy-ca">
                <Copy className="size-4" aria-hidden="true" /><span aria-live="polite">{copied ? t('Copied', 'Kopyalandı', '已复制') : t('Copy', 'Kopyala', '复制')}</span>
              </button>
              <Link href="/burns" className="link inline-flex min-h-11 items-center text-sm" data-testid="link-home-burns">{t('See every burn', 'Tüm yakımları gör', '查看所有销毁记录')}</Link>
            </div>
          </div>
          <div className="min-w-0">
            <h2 className="display text-2xl sm:text-3xl">{t('Genesis 30', 'Genesis 30', 'Genesis 30')}</h2>
            <p className="mb-4 mt-2 leading-relaxed">
              {t(
                '30 editions, planned to be airdropped to 30 randomly chosen $PQA holders. The contract is on BSC testnet, but none has been minted and minting is not open yet. These are previews.',
                '30 parçanın rastgele seçilen 30 $PQA sahibine airdrop edilmesi planlanıyor. Sözleşme BSC testnet’te, ancak henüz hiçbiri basılmadı ve basım açık değil. Bunlar önizleme.',
                '计划将 30 枚 NFT 空投给随机选出的 30 位 $PQA 持有者。合约已部署到 BSC 测试网，但尚未铸造任何 NFT，铸造也未开放。这些只是预览。',
              )}
            </p>
            <Suspense fallback={<p role="status">{t('Loading previews…', 'Önizlemeler yükleniyor…', '正在加载预览…')}</p>}><GenesisPreviews /></Suspense>
            <Link href="/nft" className="btn btn-line mt-4" data-testid="link-home-nft">{t('See the collection', 'Koleksiyonu gör', '查看收藏集')} <ArrowRight className="size-4" aria-hidden="true" /></Link>
          </div>
        </div>
      </section>

      <section className="wrap py-10 lg:py-16" data-testid="section-faq">
        <h2 className={h2}>{t('Questions', 'Sorular', '常见问题')}</h2>
        <div className="mt-6 border-t-2 border-ink">
          {faq.map(([q, a], i) => (
            <details key={q} className="group border-b-2 border-ink">
              <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 font-bold [&::-webkit-details-marker]:hidden" data-testid={`button-faq-${i + 1}`}>
                {q}<Plus className="size-5 shrink-0 group-open:rotate-45" aria-hidden="true" />
              </summary>
              <p className="max-w-[70ch] pb-4 leading-relaxed">{a}</p>
            </details>
          ))}
        </div>
        <Link href="/wallet" className="btn btn-ink mt-8" data-testid="link-final-wallet">{createWallet} <ArrowRight className="size-5" aria-hidden="true" /></Link>
      </section>
    </>
  );
}
