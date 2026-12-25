import { Link } from 'wouter';
import { ArrowRight, ArrowUpRight } from 'lucide-react';
import { CHAINS, CHECKED_ON } from '@/lib/pqa/index';
import { ReadinessThread } from '@/components/shell';
import { useLang, usePageMeta } from '@/lib/i18n';

export default function Chains() {
  const { t, pick, num, lang } = useLang();
  usePageMeta(
    t('BNB Chain | Post-Quantum Agents', 'BNB Chain | Post-Quantum Agents'),
    t(
      'What BNB Smart Chain supports today for post-quantum signatures, with sources.',
      'BNB Smart Chain bugün post-quantum imzalar için neyi destekliyor? Kaynaklarıyla birlikte.',
    ),
  );
  const checked = new Date(`${CHECKED_ON}T00:00:00Z`).toLocaleDateString(lang === 'tr' ? 'tr-TR' : 'en-GB', {
    day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC',
  });

  return (
    <>
      <section className="bg-rose">
        <div className="wrap grid gap-8 py-14 lg:grid-cols-[1.4fr_1fr] lg:items-end lg:py-20">
          <h1 className="display text-5xl sm:text-7xl">{t('Post-quantum on BNB Chain: live on testnet.', 'BNB Chain’de post-quantum: testnette çalışıyor.')}</h1>
          <div>
            <p className="max-w-[50ch] text-lg leading-relaxed">
              {t(
                'BSC testnet can check post-quantum signatures on-chain. Mainnet cannot yet.',
                'BSC testneti post-quantum imzaları zincir üstünde kontrol edebiliyor. Mainnet henüz edemiyor.',
              )}
            </p>
            <p className="mt-4 font-bold" data-testid="text-checked-on">
              {t('Facts checked on ', 'Bilgilerin kontrol tarihi: ')}<time dateTime={CHECKED_ON}>{checked}</time>
            </p>
          </div>
        </div>
      </section>

      <section className="border-y-2 border-ink" aria-label="BNB Chain">
        {[CHAINS.bnb].map((c) => (
          <article key={c.id} className="grid lg:grid-cols-2" data-testid={`card-chain-${c.id}`}>
            <header className="bg-teal px-5 pb-8 pt-8 text-paper sm:px-8 lg:col-span-2 lg:px-10">
              <h2 className="display text-4xl">{c.name}</h2>
              <p className="mt-1 text-sm">{c.network}</p>
              <ReadinessThread readiness={c.readiness} className="mt-10" />
              <p className="display mt-3 text-2xl" data-testid={`status-readiness-${c.id}`}>{pick(c.readinessLabel)}</p>
            </header>
            <div className="px-5 pt-8 sm:px-8 lg:px-10">
              <h3 className="font-bold">{t('On the chain today', 'Zincirde bugün')}</h3>
              <p className="mt-2 max-w-[60ch] leading-relaxed">{pick(c.today)}</p>
            </div>
            <div className="px-5 pt-7 sm:px-8 lg:px-10">
              <h3 className="font-bold">{t('In this project', 'Bu projede')}</h3>
              <p className="mt-2 max-w-[60ch] leading-relaxed">{pick(c.verification)}</p>
            </div>
            <dl className="mx-5 mt-8 border-t-2 border-ink sm:mx-8 lg:mx-10">
              {[
                [t('Algorithm used', 'Kullanılan algoritma'), c.algorithm],
                [t('Public key', 'Açık anahtar'), t(`${num(c.publicKeyBytes)} bytes`, `${num(c.publicKeyBytes)} bayt`)],
                [t('Signature', 'İmza'), t(`${num(c.signatureBytes)} bytes`, `${num(c.signatureBytes)} bayt`)],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 border-b border-ink/25 py-3">
                  <dt>{k}</dt>
                  <dd className="mono text-right text-sm font-semibold leading-6">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="px-5 pt-7 sm:px-8 lg:px-10">
              <h3 className="font-bold">{t('Sources', 'Kaynaklar')}</h3>
              <ul className="mt-1">
                {c.sources.map((s, n) => (
                  <li key={s.url}>
                    <a href={s.url} target="_blank" rel="noopener noreferrer" className="link inline-flex min-h-11 items-center gap-1.5" data-testid={`link-source-${c.id}-${n}`}>
                      {s.label} <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <div className="h-10" aria-hidden="true" />
          </article>
        ))}
      </section>

      <section className="wrap grid gap-8 py-16 lg:grid-cols-[1fr_auto] lg:items-center lg:py-24">
        <p className="display max-w-[32ch] text-3xl sm:text-4xl">
          {t('Deploy your own agent to BSC testnet and see the chain check it.', 'Kendi ajanını BSC testnetine yükle ve zincirin kontrol edişini gör.')}
        </p>
        <Link href="/agent" className="btn btn-ink justify-self-start" data-testid="link-chains-agent">
          {t('Create your agent', 'Ajanını oluştur')} <ArrowRight className="size-5" />
        </Link>
      </section>
    </>
  );
}
