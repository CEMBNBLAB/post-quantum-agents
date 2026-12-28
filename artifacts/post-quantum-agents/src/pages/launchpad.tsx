// Two ways to launch on BSC testnet: a bonding curve (Quantum Launchpad) and a sealed Pre-Sale.
import { Link } from 'wouter';
import { Quantum } from '@/components/curve/quantum';
import { Presale } from '@/components/launchpad/presale';
import { useLang, usePageMeta } from '@/lib/i18n';

export default function LaunchpadPage({ tab }: { tab: 'quantum' | 'presale' }) {
  const { t } = useLang();
  usePageMeta(
    tab === 'quantum' ? t('Quantum Launchpad | Post-Quantum Agents', 'Kuantum Launchpad | Post-Quantum Agents') : t('Pre-Sale | Post-Quantum Agents', 'Ön Satış | Post-Quantum Agents'),
    tab === 'quantum' ? t('Launch and trade fixed-supply tokens on a bonding curve, with ML-DSA-65 creator attestation. BSC Testnet.', 'ML-DSA-65 kurucu onayıyla, bağlanma eğrisinde sabit arzlı token başlat ve al-sat. BSC Testnet.')
      : t('Sealed bids that can only settle to an M-of-N post-quantum treasury. BSC Testnet.', 'Yalnızca M/N post-quantum hazineye ödenebilen gizli teklifler. BSC Testnet.'),
  );
  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap flex flex-col gap-4 py-7 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="display text-3xl sm:text-5xl">{tab === 'quantum' ? t('Quantum Launchpad', 'Kuantum Launchpad') : t('Pre-Sale', 'Ön Satış')}</h1>
            <p className="mt-2 text-sm font-bold" data-testid="badge-launch-status">{t('BSC Testnet preview. Unaudited. Test money only; nothing here is an offer or investment advice.', 'BSC Testnet önizlemesi. Denetlenmedi. Yalnızca test parası; buradaki hiçbir şey teklif ya da yatırım tavsiyesi değildir.')}</p>
          </div>
          <nav className="flex border-2 border-ink bg-paper" aria-label={t('Launch mode', 'Lansman türü')}>
            {([['quantum', '/launchpad', t('Quantum Launchpad', 'Kuantum Launchpad')], ['presale', '/presale', t('Pre-Sale', 'Ön Satış')]] as const).map(([key, href, label]) => (
              <Link key={key} href={href} aria-current={tab === key ? 'page' : undefined} data-testid={`switch-${key}`} className={`grid min-h-12 flex-1 place-items-center whitespace-nowrap px-4 text-center font-bold ${tab === key ? 'bg-ink text-paper' : 'hover:bg-rose'}`}>{label}</Link>
            ))}
          </nav>
        </div>
      </div>
      {tab === 'quantum' ? <Quantum /> : <Presale />}
    </>
  );
}
