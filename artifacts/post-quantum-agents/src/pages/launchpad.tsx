// Two ways to launch on BSC testnet: a bonding curve (Quantum Launchpad) and a sealed Pre-Sale.
import { Link, useSearch } from 'wouter';
import { Quantum } from '@/components/curve/quantum';
import { Presale } from '@/components/launchpad/presale';
import { useLang, usePageMeta } from '@/lib/i18n';

export default function LaunchpadPage({ tab }: { tab: 'quantum' | 'presale' }) {
  const { t } = useLang();
  const viewingToken = new URLSearchParams(useSearch()).has('token');
  usePageMeta(
    tab === 'quantum' ? t('Launchpad | Post-Quantum Agents', 'Launchpad | Post-Quantum Agents', '发射台 | Post-Quantum Agents') : t('Pre-Sale testnet demo | Post-Quantum Agents', 'Ön Satış testnet demosu | Post-Quantum Agents', '预售测试网演示 | Post-Quantum Agents'),
    tab === 'quantum' ? t('Create and trade test tokens on BNB testnet with bonding curves and optional test stock-token pairs.', 'BNB testnet’te bağlanma eğrisiyle test tokenı oluştur ve al-sat; istersen test hisse tokenı paritesi seç.', '在 BNB 测试网上通过联合曲线创建并交易测试代币，还可选择测试股票代币交易对。')
      : t('Sealed bids that can only settle to an M-of-N post-quantum treasury. BSC Testnet.', 'Yalnızca M/N post-quantum hazineye ödenebilen gizli teklifler. BSC Testnet.', '密封报价只能结算至 M-of-N 后量子金库。BSC 测试网。'),
  );
  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap flex flex-col gap-4 py-7 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="display text-3xl sm:text-5xl">{tab === 'quantum' ? t('Quantum Launchpad', 'Kuantum Launchpad', '量子发射台') : t('Pre-Sale', 'Ön Satış', '预售')}</h1>
            <p className="mt-2 max-w-[60ch] leading-relaxed" data-testid="text-launch-intro">{tab === 'quantum'
              ? t('Create and trade test tokens on BNB testnet. The price follows a bonding curve (a formula that raises it as more is bought), with optional test stock-token pairs.', 'BNB testnet’te test tokenı oluştur ve al-sat. Fiyat bir bağlanma eğrisini izler (alındıkça fiyatı yükselten bir formül); istersen test hisse tokenı paritesi seçebilirsin.', '在 BNB 测试网上创建并交易测试代币。价格遵循联合曲线（买入越多，价格越高的公式），还可选择测试股票代币交易对。')
              : t('A testnet demo of a sealed-bid sale: bids stay hidden until they are revealed.', 'Gizli teklifli satışın testnet demosu: teklifler açıklanana kadar gizli kalır.', '密封报价销售的测试网演示：报价在揭示前会保持隐藏。')}</p>
            <p className="mt-2 text-sm font-bold" data-testid="badge-launch-status">{t('BSC Testnet preview. Unaudited. Test money only; nothing here is an offer or investment advice.', 'BSC Testnet önizlemesi. Denetlenmedi. Yalnızca test parası; buradaki hiçbir şey teklif ya da yatırım tavsiyesi değildir.', 'BSC 测试网预览。未经审计。仅限测试资金；此处内容均非要约或投资建议。')}</p>
          </div>
          <nav className="flex border-2 border-ink bg-paper" aria-label={t('Launch mode', 'Lansman türü', '发射模式')}>
            {([['quantum', '/launchpad', t('Quantum Launchpad', 'Kuantum Launchpad', '量子发射台')], ['presale', '/presale', t('Pre-Sale (testnet demo)', 'Ön Satış (testnet demosu)', '预售（测试网演示）')]] as const).map(([key, href, label]) => (
              <Link key={key} href={href} aria-current={tab === key ? 'page' : undefined} data-testid={`switch-${key}`} className={`grid min-h-12 flex-1 place-items-center px-3 py-1 text-center font-bold ${tab === key ? 'bg-ink text-paper' : 'hover:bg-rose'}`}>{label}</Link>
            ))}
          </nav>
        </div>
      </div>
      {tab === 'quantum' && !viewingToken && (
        <dl className="wrap grid gap-3 pt-6 sm:grid-cols-3" data-testid="list-launch-terms">
          {[
            [t('Stock pairs', 'Hisse pariteleri', '股票交易对'), t('Price a token in a test stock token such as bNVDA or bAAPL instead of tBNB. These stand in for tokenized stocks: they have no price feed and do not track the real price.', 'Tokenını tBNB yerine bNVDA ya da bAAPL gibi bir test hisse tokenıyla fiyatla. Bunlar tokenize hisselerin yerine geçer: fiyat verisi yoktur ve gerçek fiyatı izlemez.', '使用 bNVDA 或 bAAPL 等测试股票代币为代币定价，而不是使用 tBNB。这些代币代表代币化股票：没有价格数据，也不会跟踪真实价格。')],
            [t('Taxes', 'Vergiler', '税费'), t('An optional fee on buys and sells, up to 10% each, set by the token’s creator. BNB pairs only.', 'Token kurucusunun belirlediği, alım ve satımdan kesilen isteğe bağlı pay; her biri en fazla %10. Yalnızca BNB paritelerinde.', '由代币创建者设定的可选买卖手续费，每笔最高 10%。仅适用于 BNB 交易对。')],
            [t('Graduation', 'Mezuniyet', '毕业'), t('When the curve collects its target amount, curve trading stops and the liquidity can be moved to a PancakeSwap pool for open DEX trading.', 'Eğri hedef tutarı toplayınca eğri işlemleri durur ve likidite, açık DEX işlemleri için bir PancakeSwap havuzuna taşınabilir.', '当联合曲线达到目标金额后，曲线交易将停止，流动性可迁移至 PancakeSwap 池，以进行公开 DEX 交易。')],
          ].map(([term, text]) => (
            <div key={term} className="border-2 border-ink bg-card p-3">
              <dt className="font-bold">{term}</dt>
              <dd className="mt-1 text-sm">{text}</dd>
            </div>
          ))}
        </dl>
      )}
      {tab === 'quantum' ? <Quantum /> : <Presale />}
    </>
  );
}
