// /docs: the learning and developer pages, beginner first.
import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { useLang, usePageMeta } from '@/lib/i18n';

export default function DocsPage() {
  const { t } = useLang();
  usePageMeta(
    t('Docs | Post-Quantum Agents', 'Dokümanlar | Post-Quantum Agents', '文档 | Post-Quantum Agents'),
    t('Start with a plain-language guide, then the SDK, network status, verification and the Agent Lab.', 'Sade anlatımlı rehberle başla; ardından SDK, ağ durumu, doğrulama ve Ajan Laboratuvarı.', '从通俗易懂的指南开始，然后了解 SDK、网络状态、验证和代理实验室。'),
  );
  const pages = [
    { href: '/how', title: t('How it works', 'Nasıl çalışır', '运作方式'), body: t('Start here: a plain-language guide to post-quantum wallets and AI agent rules.', 'Buradan başla: post-quantum cüzdanları ve AI ajan kurallarını sade dille anlatan rehber.', '从这里开始：用通俗语言介绍后量子钱包和 AI 代理规则。') },
    { href: '/sdk', title: 'SDK', body: t('TypeScript SDK quickstart and integration examples.', 'TypeScript SDK hızlı başlangıcı ve entegrasyon örnekleri.', 'TypeScript SDK 快速入门和集成示例。') },
    { href: '/developers', title: t('Agent Wallet API', 'Ajan Cüzdanı API’si', '代理钱包 API'), body: t('Wallets with spending limits for AI agents: demo, testnet API key and quickstart.', 'AI ajanları için harcama limitli cüzdanlar: demo, testnet API anahtarı ve hızlı başlangıç.', '面向 AI 代理的限额钱包：演示、测试网 API 密钥和快速开始。') },
    { href: '/chains', title: t('Network support', 'Ağ desteği', '网络支持'), body: t('BNB Chain testnet status and mainnet readiness.', 'BNB Chain testnet durumu ve mainnet hazırlığı.', 'BNB Chain 测试网状态和主网上线准备情况。') },
    { href: '/verify', title: t('Verify', 'Doğrula', '验证'), body: t('Verify signatures and compare deployed contract bytecode.', 'İmzaları doğrula ve dağıtılmış sözleşmelerin bytecode’unu karşılaştır.', '验证签名并比较已部署合约的字节码。') },
    { href: '/lab', title: t('Agent Lab', 'Ajan Laboratuvarı', '代理实验室'), body: t('Interactive attack simulator and signature demos.', 'Etkileşimli saldırı simülatörü ve imza gösterimleri.', '交互式攻击模拟器和签名演示。') },
  ];
  return (
    <div className="wrap py-10 lg:py-16" data-testid="view-docs">
      <h1 className="display text-4xl sm:text-6xl">{t('Docs', 'Dokümanlar', '文档')}</h1>
      <p className="mt-4 max-w-[56ch] text-lg leading-relaxed">{t('New here? Read the first one. The rest is there when you need it.', 'Yeni misin? İlkini oku. Gerisi ihtiyacın olduğunda burada.', '刚来这里？先读第一篇。其余内容可在需要时查阅。')}</p>
      <ol className="mt-8 border-t-2 border-ink">
        {pages.map((p, i) => (
          <li key={p.href} className="border-b-2 border-ink">
            <Link href={p.href} className="group grid grid-cols-[2.5rem_1fr_auto] items-center gap-3 py-5 hover:bg-rose/60 sm:grid-cols-[4rem_14rem_1fr_auto] sm:px-3" data-testid={`link-docs-${p.href.slice(1)}`}>
              <span className="display text-3xl text-madder" aria-hidden="true">{i + 1}</span>
              <span className="display text-2xl">{p.title}</span>
              <span className="col-start-2 row-start-2 leading-relaxed sm:col-start-3 sm:row-start-1">{p.body}</span>
              <ArrowRight className="col-start-3 row-span-2 row-start-1 size-5 transition-transform group-hover:translate-x-1 sm:col-start-4" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ol>
    </div>
  );
}
