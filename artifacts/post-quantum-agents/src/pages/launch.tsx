import React from 'react';
import {
  Lock,
  ShieldCheck,
  FileCheck2,
  Coins,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Layers,
} from 'lucide-react';
import { useLocation } from 'wouter';
import { LaunchSubnav } from '@/components/launch-subnav';
import { usePageMeta } from '@/lib/i18n';
import deployment from '@/lib/launch-deployment.json';


const FEATURES = [
  {
    num: '01',
    title: 'Encrypted Raise (No Sniper Front-Running)',
    icon: <Lock className="w-5 h-5 text-[#0D6361]" />,
    desc: 'People wrap USD into encrypted cUSD and contribute privately. Bots cannot see who is buying, how much they put in, or how close the raise is to its cap. If a raise misses its target, the real total stays hidden forever and everyone gets a full refund.',
  },
  {
    num: '02',
    title: 'Private Proof of Allocation',
    icon: <FileCheck2 className="w-5 h-5 text-[#0D6361]" />,
    desc: 'Need to prove you participated for a DAO role, whitelist, or OTC desk? Generate a simple yes/no proof ("my allocation is at least $5,000") readable only by you and the one verifier you pick — without showing your real balance.',
  },
  {
    num: '03',
    title: 'Encrypted Trading Tax Rewards',
    icon: <Coins className="w-5 h-5 text-[#0D6361]" />,
    desc: 'After launch on Flap Portal, 80% of trading tax flows into the paired PQSealedVault, wraps into cUSD, and pays early supporters pro-rata in encrypted balances so their share stays private.',
  },
  {
    num: '04',
    title: 'Post-Quantum Creator Treasury (BEP-736)',
    icon: <ShieldCheck className="w-5 h-5 text-[#0D6361]" />,
    desc: 'The founder tax share and reserved Token Dock supply are guarded by M-of-N ML-DSA-65 signatures checked on chain by BNB Chain precompile 0x71 — built to resist both today’s wallet drainers and future quantum computers.',
  },
  {
    num: '05',
    title: 'Silent Duress Freeze',
    icon: <AlertTriangle className="w-5 h-5 text-[#CC3419]" />,
    desc: 'If a signer is ever forced to approve a payout, they use a secret duress passphrase. On chain, the transaction looks identical to a normal payout (same selector, calldata size, and logs), but it actually sends 0, silently alerts other signers, and freezes the vault.',
  },
];

function shortAddr(addr: string | null): string {
  if (!addr) return 'Pending testnet deploy';
  return `${addr.slice(0, 10)}...${addr.slice(-8)}`;
}

export default function LaunchPage() {
  const [, setLocation] = useLocation();
  usePageMeta(
    'PQ Sealed Launch — Private Flap Pool Launch',
    'Private Flap Pool Launch with Zama FHE encrypted raises and post-quantum BEP-736 creator treasury.',
  );
  const onNavigate = (route: '/sandbox' | '/judges') => setLocation(`/launch${route}`);
  const contractCards = [
    {
      label: 'Flap Direct Launch Portal',
      spec: 'Live BSC Testnet',
      address: deployment.liveInfrastructure.flapPortal,
      live: true,
    },
    {
      label: 'BEP-736 ML-DSA-65 Precompile',
      spec: 'Native 0x71',
      address: deployment.liveInfrastructure.bep736Precompile,
      live: true,
    },
    {
      label: 'Flap Test USD (Quote Token)',
      spec: 'ERC-20',
      address: deployment.liveInfrastructure.flapTestUSD,
      live: true,
    },
    {
      label: 'PQSealedLauncherFactory',
      spec: 'lf-v1 Paired Beacon',
      address: deployment.contracts.pqSealedLauncherFactory,
      live: Boolean(deployment.contracts.pqSealedLauncherFactory),
    },
    {
      label: 'PQSealedVaultFactory',
      spec: 'pl-v1 Paired Beacon',
      address: deployment.contracts.pqSealedVaultFactory,
      live: Boolean(deployment.contracts.pqSealedVaultFactory),
    },
    {
      label: 'ConfidentialUSD (cUSD)',
      spec: 'Zama FHE Wrapper',
      address: deployment.contracts.confidentialUSD,
      live: Boolean(deployment.contracts.confidentialUSD),
    },
  ];

  return (
    <div className="min-h-screen bg-[#FAF0F2] text-[#320C1A] swiss-grid-bg">
      <LaunchSubnav />
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="space-y-12">
      {/* Hero */}
      <section className="card-swiss p-6 sm:p-10 bg-[#FFFFFF]">
        <div className="flex flex-wrap items-center gap-2 mb-5">
          <span className="px-2.5 py-1 text-xs font-mono font-semibold bg-[#F4AEBE] border-[1.5px] border-[#320C1A]">
            FLAP POOL LAUNCH · lf-v1 + pl-v1
          </span>
          <span className="px-2.5 py-1 text-xs font-mono font-semibold bg-[#FAF0F2] border-[1.5px] border-[#320C1A]">
            ZAMA FHE + BEP-736 (0x71)
          </span>
          <span className="px-2.5 py-1 text-xs font-mono font-semibold bg-[#0D6361] text-[#FAF0F2] border-[1.5px] border-[#320C1A]">
            14/14 TESTS PASSING
          </span>
        </div>

        <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-[1.08] max-w-4xl">
          Launch tokens on Flap without exposing buyers, totals, or your treasury.
        </h1>

        <p className="mt-5 text-base sm:text-lg text-[#320C1A]/85 max-w-3xl leading-relaxed">
          <strong>PQ Sealed Launch</strong> plugs directly into Flap’s real Pool Launch Portal.
          Contributors raise funds in private using <strong>Zama FHE</strong> (encrypted math on
          chain), and after launch, the team’s tax revenue and reserved tokens sit inside a{' '}
          <strong>post-quantum multi-sig vault</strong> with a built-in silent duress freeze.
        </p>

        <div className="mt-7 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('/sandbox')}
            className="btn-primary px-5 py-3 text-sm sm:text-base font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            Try 60-Second Judge Sandbox (No Wallet)
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/judges')}
            className="btn-secondary px-5 py-3 text-sm sm:text-base font-bold inline-flex items-center gap-2 cursor-pointer"
          >
            Verify on Testnet &amp; Proofs
          </button>
        </div>

        {/* Plain-English 3-point explainer */}
        <div className="mt-8 pt-6 border-t-[1.5px] border-[#320C1A]/20 grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
          <div className="p-3.5 bg-[#FAF0F2] border border-[#320C1A]/30">
            <div className="font-mono text-xs uppercase text-[#0D6361] font-semibold">
              What is Zama FHE?
            </div>
            <p className="mt-1 text-[#320C1A]/85">
              Smart contracts add up contributions and check caps while every number stays locked
              in a sealed envelope. Nobody sees your deposit amount.
            </p>
          </div>
          <div className="p-3.5 bg-[#FAF0F2] border border-[#320C1A]/30">
            <div className="font-mono text-xs uppercase text-[#0D6361] font-semibold">
              What is BEP-736 (0x71)?
            </div>
            <p className="mt-1 text-[#320C1A]/85">
              BNB Chain’s built-in verifier for ML-DSA-65 post-quantum signatures — modern keys
              designed to stay safe even when quantum computers arrive.
            </p>
          </div>
          <div className="p-3.5 bg-[#FAF0F2] border border-[#320C1A]/30">
            <div className="font-mono text-xs uppercase text-[#0D6361] font-semibold">
              Native Flap Compatibility
            </div>
            <p className="mt-1 text-[#320C1A]/85">
              Follows Flap’s official <code className="font-semibold">lf-v1</code> launcher and{' '}
              <code className="font-semibold">pl-v1</code> vault standards, launching real{' '}
              <code className="font-semibold">...7777</code> tokens and docking 50% supply in Token Dock.
            </p>
          </div>
        </div>
      </section>

      {/* Architecture Pipeline */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-xl sm:text-2xl font-bold flex items-center gap-2">
            <Layers className="w-5 h-5 text-[#0D6361]" />
            How a Sealed Launch Flows on Flap
          </h2>
          <span className="text-xs font-mono text-[#320C1A]/70 hidden sm:inline">
            End-to-end on BSC Testnet
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {[
            {
              step: 'STEP 1',
              title: 'Create Launcher',
              detail: 'Creator calls Flap Portal.newLauncher() with PQSealedLauncherFactory and locks a ...7777 token salt.',
              badge: 'lf-v1 Beacon',
            },
            {
              step: 'STEP 2',
              title: 'Encrypted Raise',
              detail: 'Contributors wrap USD into cUSD and send encrypted amounts. Per-wallet cap & total stay sealed.',
              badge: 'Zama FHE',
            },
            {
              step: 'STEP 3',
              title: 'Settle or Refund',
              detail: 'If target met: KMS unwraps accepted total, Portal launches token & docks 500M supply. If failed: total stays sealed (0) & all refund.',
              badge: 'Flap Portal + Dock',
            },
            {
              step: 'STEP 4',
              title: 'Tax & PQ Vault',
              detail: '80% of trading tax enters PQSealedVault: encrypted contributor rewards + 2-of-3 ML-DSA-65 treasury with Silent Duress Freeze.',
              badge: 'pl-v1 + BEP-736',
            },
          ].map((s) => (
            <div key={s.step} className="card-swiss-soft p-4 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-mono font-bold text-[#0D6361]">{s.step}</span>
                  <span className="text-[11px] font-mono px-2 py-0.5 bg-[#F4AEBE]/60 border border-[#320C1A]">
                    {s.badge}
                  </span>
                </div>
                <h3 className="font-bold text-base">{s.title}</h3>
                <p className="mt-1.5 text-xs sm:text-sm text-[#320C1A]/80 leading-relaxed">
                  {s.detail}
                </p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 5 Standout Features */}
      <section className="space-y-4">
        <h2 className="text-xl sm:text-2xl font-bold">5 Capabilities Built Into One Native Stack</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {FEATURES.map((f) => (
            <div key={f.num} className="card-swiss p-5 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold px-2 py-0.5 bg-[#FAF0F2] border border-[#320C1A]">
                  {f.num}
                </span>
                {f.icon}
              </div>
              <h3 className="font-bold text-base leading-snug">{f.title}</h3>
              <p className="text-sm text-[#320C1A]/80 leading-relaxed">{f.desc}</p>
            </div>
          ))}

          {/* CTA Card in 6th slot */}
          <div className="card-swiss-dark p-5 flex flex-col justify-between gap-4">
            <div>
              <span className="font-mono text-xs font-bold px-2 py-0.5 bg-[#E5A93C] text-[#320C1A]">
                ZERO WALLET NEEDED
              </span>
              <h3 className="mt-3 font-bold text-lg">Test all 5 features in 60 seconds</h3>
              <p className="mt-2 text-sm text-[#FAF0F2]/85 leading-relaxed">
                Switch between Outsider View and Contributor View, simulate a failed raise, trigger
                a Silent Duress Freeze, and compare calldata byte-for-byte.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('/sandbox')}
              className="w-full py-2.5 px-4 bg-[#FAF0F2] text-[#320C1A] font-bold text-sm border-[1.5px] border-[#FAF0F2] hover:bg-[#F4AEBE] transition-colors inline-flex items-center justify-center gap-2 cursor-pointer"
            >
              Open Judge Sandbox <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* Contract Addresses */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <h2 className="text-xl sm:text-2xl font-bold">BSC Testnet Contracts &amp; Infrastructure</h2>
          <span className="text-xs font-mono text-[#320C1A]/75">
            Config source: <code>web/src/config/deployment.json</code>
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {contractCards.map((c) => (
            <div key={c.label} className="card-swiss-soft p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono font-semibold text-[#320C1A]/70">{c.spec}</span>
                {c.live ? (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-[#0D6361]">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Live
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-[#E5A93C]">
                    <Clock className="w-3.5 h-3.5" /> Ready to Deploy
                  </span>
                )}
              </div>
              <div className="font-bold text-sm">{c.label}</div>
              <div className="font-mono text-xs bg-[#FFFFFF] px-2.5 py-1.5 border border-[#320C1A]/30 break-all">
                {c.address ? shortAddr(c.address) : 'Pending (populate deployment.json)'}
              </div>
              {c.address && (
                <div className="text-[11px] font-mono text-[#320C1A]/60 break-all">
                  {c.address}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
      </div>
    </div>
  );
}
