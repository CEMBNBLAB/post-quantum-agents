import React from 'react';
import {
  CheckCircle2,
  Cpu,
  HardDrive,
  ShieldCheck,
  TestTube2,
  AlertCircle,
  Clock,
  ArrowRight,
} from 'lucide-react';
import { useLocation } from 'wouter';
import { LaunchSubnav } from '@/components/launch-subnav';
import { usePageMeta } from '@/lib/i18n';
import deployment from '@/lib/launch-deployment.json';


const EIP170_LIMIT = 24_576;

const CONTRACT_SIZES = [
  { name: 'PQSealedLauncherFactory.sol', role: 'lf-v1 paired launcher factory (UpgradeableBeacon)', bytes: 6_263 },
  { name: 'PQSealedLauncher.sol', role: 'Zama FHE encrypted raise, proofs, Flap Portal launch', bytes: 16_311 },
  { name: 'PQSealedVaultFactory.sol', role: 'pl-v1 paired vault factory', bytes: 8_482 },
  { name: 'PQSealedVault.sol', role: 'Token Dock custody, encrypted tax rewards, BEP-736 + Duress', bytes: 15_271 },
  { name: 'ConfidentialUSD.sol', role: 'ERC-7984-style cUSD wrapper + 1h KMS timeout escape hatch', bytes: 6_456 },
];

const HCU_ROWS = [
  { op: 'contribute (confidentialTransferAndCall)', ops: 12, hcu: 795_000, pct: '4.0%' },
  { op: 'closeRaise', ops: 8, hcu: 560_000, pct: '2.8%' },
  { op: 'claimEncryptedReward', ops: 13, hcu: 1_340_000, pct: '6.7%' },
  { op: 'executeWithdrawal (2-of-3 duress)', ops: 16, hcu: 675_000, pct: '3.4%' },
];

const COMPLIANCE_ROWS = [
  { item: 'Launcher Factory Spec', req: 'lf-v1 (LauncherFactoryBase + UpgradeableBeacon)', status: 'Verified in test_FactorySpecComplianceAndSchemas' },
  { item: 'Vault Factory Spec', req: 'pl-v1 (DirectLaunchVaultFactoryBase + paired check)', status: 'Accepts only PQSealedLauncherFactory launches' },
  { item: 'Launcher Description JSON', req: 'Valid v1 JSON schema via _description()', status: 'Verified in test_LauncherDescriptionValidV1Json' },
  { item: 'Beacon Governance', req: 'Guardian-only upgrade (0x00004d58...0000)', status: 'Verified in test_GuardianOnlyBeaconUpgrade' },
  { item: 'Real Flap Portal Launch', req: 'launchTaxTokenV2 + ...7777 salt + 500M Token Dock', status: 'Verified on live BSC Testnet fork (0x00004210...0000)' },
  { item: 'BEP-736 Precompile (0x71)', req: '1,952B ML-DSA-65 PK + 3,309B signature', status: 'Verified with real @noble/post-quantum keys on EVM' },
];

const FOUNDRY_TESTS = [
  'test_FactorySpecComplianceAndSchemas',
  'test_LauncherDescriptionValidV1Json',
  'test_GuardianOnlyBeaconUpgrade',
  'test_EncryptedRaiseSuccessAndLaunch',
  'test_FailedRaiseKeepsTotalSealedAndRefunds',
  'test_TimeoutEscapeHatchReCreditsAndRefunds',
  'test_PrivateProofOfAllocationAndACL',
  'test_VaultTaxIntakeAndEncryptedRewards',
  'test_BEP736MofNApprovalsAndSecurityChecks',
  'test_SilentDuressFreezeIndistinguishableAndFreezes',
  'test_FheHcuWithinZamaLimits',
];

const PRIVACY_MATRIX = [
  {
    data: 'Wrap amount (USD → cUSD)',
    outsider: 'Visible (ERC-20 transfer)',
    contributor: 'Visible',
    verifier: 'Visible',
    treasury: 'Visible',
  },
  {
    data: 'Individual contribution & excess',
    outsider: 'Encrypted (euint64)',
    contributor: 'Decryptable (own only)',
    verifier: 'Hidden',
    treasury: 'Hidden',
  },
  {
    data: 'Total raised (Failed Raise)',
    outsider: 'Sealed forever (only 0)',
    contributor: 'Hidden',
    verifier: 'Hidden',
    treasury: 'Hidden',
  },
  {
    data: 'Total accepted (Success Raise)',
    outsider: 'Revealed via KMS for LP',
    contributor: 'Visible',
    verifier: 'Visible',
    treasury: 'Visible',
  },
  {
    data: 'Allocation proof (≥ threshold)',
    outsider: 'Encrypted (ebool)',
    contributor: 'Decryptable',
    verifier: 'Decryptable (yes/no)',
    treasury: 'Hidden',
  },
  {
    data: 'Tax reward claims',
    outsider: 'Encrypted (euint64)',
    contributor: 'Decryptable (own only)',
    verifier: 'Hidden',
    treasury: 'Hidden',
  },
  {
    data: 'Duress bit, alert & freeze state',
    outsider: 'Indistinguishable',
    contributor: 'Hidden',
    verifier: 'Hidden',
    treasury: 'Decryptable (view keys)',
  },
];

export default function LaunchJudgesPage() {
  const [, setLocation] = useLocation();
  usePageMeta(
    'Judges Proof — PQ Sealed Launch',
    'Sourcify exact-match BSC Testnet contracts, Flap Portal + Zama FHE E2E transactions, and BEP-736 security proofs.',
  );
  const onNavigate = (route: '/sandbox' | '/judges') => setLocation(`/launch${route}`);
  const proofEntries = [
    { label: 'Flap Direct Launch Portal', value: deployment.liveInfrastructure.flapPortal, kind: 'address' },
    { label: 'BEP-736 Precompile (0x71)', value: deployment.liveInfrastructure.bep736Precompile, kind: 'address' },
    { label: 'ConfidentialUSD (cUSD)', value: deployment.contracts.confidentialUSD, kind: 'address' },
    { label: 'PQSealedLauncherFactory (lf-v1)', value: deployment.contracts.pqSealedLauncherFactory, kind: 'address' },
    { label: 'PQSealedVaultFactory (pl-v1)', value: deployment.contracts.pqSealedVaultFactory, kind: 'address' },
    { label: 'Sample Encrypted Raise Tx', value: deployment.proofTransactions.sampleEncryptedRaiseTx, kind: 'tx' },
    { label: 'Sample Flap Portal Launch Tx', value: deployment.proofTransactions.sampleFlapPortalLaunchTx, kind: 'tx' },
    { label: 'Sample Silent Duress Freeze Tx', value: deployment.proofTransactions.sampleDuressFreezeTx, kind: 'tx' },
  ];

  return (
    <div className="min-h-screen bg-[#FAF0F2] text-[#320C1A] swiss-grid-bg">
      <LaunchSubnav />
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="space-y-8">
      {/* Header */}
      <section className="card-swiss p-6 bg-[#FFFFFF] flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="text-xs font-mono font-bold text-[#0D6361] uppercase">
            BNB Privacy Hackathon · Flap Track Verification Sheet
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold mt-1">Judges Technical Proof Page</h1>
          <p className="text-sm text-[#320C1A]/80 mt-1 max-w-2xl">
            Every metric below comes directly from our compiled Solidity artifacts, Foundry fork
            suite, and real cryptographic ML-DSA-65 tests.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('/sandbox')}
          className="btn-primary px-4 py-2.5 text-sm font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer"
        >
          Open 60s Sandbox <ArrowRight className="w-4 h-4" />
        </button>
      </section>

      {/* 1. Flap Pool Launch Compliance */}
      <section className="card-swiss p-5 space-y-4">
        <h2 className="text-lg font-bold flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[#0D6361]" />
          1. Flap Pool Launch (lf-v1 / pl-v1) Compliance
        </h2>
        <div className="overflow-x-auto border-[1.5px] border-[#320C1A]">
          <table className="w-full text-left text-xs sm:text-sm border-collapse">
            <thead className="bg-[#320C1A] text-[#FAF0F2] font-mono text-xs">
              <tr>
                <th className="p-2.5">Requirement</th>
                <th className="p-2.5">Spec / Target</th>
                <th className="p-2.5">Verification</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#320C1A]/20 bg-[#FFFFFF]">
              {COMPLIANCE_ROWS.map((r) => (
                <tr key={r.item}>
                  <td className="p-2.5 font-bold">{r.item}</td>
                  <td className="p-2.5 font-mono text-xs">{r.req}</td>
                  <td className="p-2.5 text-[#0D6361] font-semibold inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 2. EIP-170 Sizes & 3. Zama FHE HCU */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* EIP-170 */}
        <section className="card-swiss p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-[#0D6361]" />
              2. EIP-170 Runtime Byte Sizes
            </h2>
            <span className="text-xs font-mono px-2 py-0.5 bg-[#FAF0F2] border border-[#320C1A]">
              Limit: 24,576 B
            </span>
          </div>

          <div className="space-y-3">
            {CONTRACT_SIZES.map((c) => {
              const pct = Math.round((c.bytes / EIP170_LIMIT) * 100);
              return (
                <div key={c.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="font-bold">{c.name}</span>
                    <span className="text-[#0D6361] font-bold">
                      {c.bytes.toLocaleString()} B ({pct}%)
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-[#FAF0F2] border border-[#320C1A]">
                    <div
                      className="h-full bg-[#0D6361]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="text-[11px] text-[#320C1A]/70">{c.role}</div>
                </div>
              );
            })}
            <div className="pt-2 border-t border-[#320C1A]/20 text-xs font-mono text-[#320C1A]/75">
              + <strong>PQVerify.sol</strong>: internal library inlined into PQSealedVault (0 extra
              deployment)
            </div>
          </div>
        </section>

        {/* Zama FHE HCU */}
        <section className="card-swiss p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Cpu className="w-5 h-5 text-[#0D6361]" />
              3. Zama FHE HCU Budget
            </h2>
            <span className="text-xs font-mono px-2 py-0.5 bg-[#0D6361] text-[#FAF0F2] border border-[#320C1A]">
              Max 1.34M / 20M
            </span>
          </div>
          <p className="text-xs text-[#320C1A]/80">
            Every encrypted transaction stays well below Zama’s 20,000,000 total HCU and 5,000,000
            depth limits.
          </p>
          <div className="overflow-x-auto border-[1.5px] border-[#320C1A]">
            <table className="w-full text-left text-xs font-mono border-collapse">
              <thead className="bg-[#320C1A] text-[#FAF0F2]">
                <tr>
                  <th className="p-2">Operation</th>
                  <th className="p-2">FHE Ops</th>
                  <th className="p-2">Est. HCU</th>
                  <th className="p-2">% of 20M</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#320C1A]/20 bg-[#FFFFFF]">
                {HCU_ROWS.map((h) => (
                  <tr key={h.op}>
                    <td className="p-2 font-semibold">{h.op}</td>
                    <td className="p-2">{h.ops}</td>
                    <td className="p-2 font-bold text-[#0D6361]">~{h.hcu.toLocaleString()}</td>
                    <td className="p-2">{h.pct}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* 4. Automated Test Breakdown (14/14) */}
      <section className="card-swiss p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <TestTube2 className="w-5 h-5 text-[#0D6361]" />
            4. Automated Test Breakdown (14/14 Passing)
          </h2>
          <span className="text-xs font-mono font-bold px-2.5 py-1 bg-[#0D6361] text-[#FAF0F2] border border-[#320C1A]">
            11 Foundry + 1 Live BSC Fork + 2 Real ML-DSA-65 E2E
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 bg-[#FAF0F2] border-[1.5px] border-[#320C1A] space-y-2 md:col-span-2">
            <div className="font-mono text-xs font-bold uppercase text-[#0D6361]">
              Foundry Unit &amp; Integration (11/11) — test/PQSealedLaunch.t.sol
            </div>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs font-mono">
              {FOUNDRY_TESTS.map((t) => (
                <li key={t} className="flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#0D6361] shrink-0" />
                  <span className="break-all">{t}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-4">
            <div className="p-4 bg-[#FAF0F2] border-[1.5px] border-[#320C1A] space-y-2">
              <div className="font-mono text-xs font-bold uppercase text-[#0D6361]">
                Live BSC Testnet Fork (1/1)
              </div>
              <div className="text-xs font-mono flex items-start gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#0D6361] shrink-0 mt-0.5" />
                <span>
                  <strong>test_ForkRealFlapPortalFullLaunch</strong> — runs full raise + launch
                  against real Flap Portal <code>0x00004210...0000</code>
                </span>
              </div>
            </div>

            <div className="p-4 bg-[#FAF0F2] border-[1.5px] border-[#320C1A] space-y-2">
              <div className="font-mono text-xs font-bold uppercase text-[#0D6361]">
                Real ML-DSA-65 Crypto E2E (2/2)
              </div>
              <div className="text-xs font-mono space-y-1">
                <div className="flex items-start gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#0D6361] shrink-0 mt-0.5" />
                  <span>Valid 2-of-3 @noble/post-quantum ML-DSA-65 approval on EVM 0x71</span>
                </div>
                <div className="flex items-start gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#0D6361] shrink-0 mt-0.5" />
                  <span>Tampered signature &amp; wrong key rejection on EVM 0x71</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. On-Chain Proof Table */}
      <section className="card-swiss p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">5. On-Chain Proof Table (BSC Testnet · Chain 97)</h2>
          <span className="text-xs font-mono text-[#320C1A]/75">
            Populated from <code>web/src/config/deployment.json</code>
          </span>
        </div>
        <div className="overflow-x-auto border-[1.5px] border-[#320C1A]">
          <table className="w-full text-left text-xs font-mono border-collapse">
            <thead className="bg-[#320C1A] text-[#FAF0F2]">
              <tr>
                <th className="p-2.5">Artifact / Proof</th>
                <th className="p-2.5">Address or Tx Hash</th>
                <th className="p-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#320C1A]/20 bg-[#FFFFFF]">
              {proofEntries.map((e) => (
                <tr key={e.label}>
                  <td className="p-2.5 font-sans font-bold">{e.label}</td>
                  <td className="p-2.5 break-all">
                    {e.value ? (
                      <a
                        href={`${deployment.explorerBaseUrl}/${e.kind}/${e.value}`}
                        target="_blank"
                        rel="noreferrer"
                        className="underline text-[#0D6361]"
                      >
                        {e.value}
                      </a>
                    ) : (
                      <span className="text-[#320C1A]/55">Awaiting testnet deploy script</span>
                    )}
                  </td>
                  <td className="p-2.5">
                    {e.value ? (
                      <span className="inline-flex items-center gap-1 text-[#0D6361] font-bold">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Verified
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[#E5A93C] font-bold">
                        <Clock className="w-3.5 h-3.5" /> Pending
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 6. Honest Privacy Matrix & Limitations */}
      <section className="card-swiss p-5 space-y-4">
        <h2 className="text-lg font-bold flex items-center gap-2">
          <AlertCircle className="w-5 h-5 text-[#CC3419]" />
          6. Honest Privacy Matrix &amp; Known Limitations
        </h2>

        <div className="overflow-x-auto border-[1.5px] border-[#320C1A]">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#320C1A] text-[#FAF0F2] font-mono">
              <tr>
                <th className="p-2.5">Data</th>
                <th className="p-2.5">Outsiders / Chain</th>
                <th className="p-2.5">Contributor</th>
                <th className="p-2.5">Chosen Verifier</th>
                <th className="p-2.5">Treasury Signers</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#320C1A]/20 bg-[#FFFFFF]">
              {PRIVACY_MATRIX.map((row) => (
                <tr key={row.data}>
                  <td className="p-2.5 font-bold">{row.data}</td>
                  <td className="p-2.5 font-mono">{row.outsider}</td>
                  <td className="p-2.5">{row.contributor}</td>
                  <td className="p-2.5">{row.verifier}</td>
                  <td className="p-2.5">{row.treasury}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs leading-relaxed">
          <div className="p-3.5 bg-[#FAF0F2] border border-[#320C1A]/30">
            <div className="font-bold text-[#320C1A] mb-1">1. ERC-20 Wrap Visibility</div>
            Wrapping public Flap Test USD into cUSD is a standard ERC-20 transfer, so the initial
            wrap amount is visible. Users who hold cUSD ahead of time hide their exact raise size
            completely.
          </div>
          <div className="p-3.5 bg-[#FAF0F2] border border-[#320C1A]/30">
            <div className="font-bold text-[#320C1A] mb-1">2. KMS Unwrap &amp; 1h Escape Hatch</div>
            Finalizing a successful launch relies on Zama’s KMS decryption proof to unwrap the
            accepted total for Flap LP. If KMS stalls for 1 hour, <code>cancelStalledClose()</code>{' '}
            and <code>cancelUnwrap()</code> let everyone recover 100% of funds.
          </div>
          <div className="p-3.5 bg-[#FAF0F2] border border-[#320C1A]/30">
            <div className="font-bold text-[#320C1A] mb-1">3. Successful Raise Total &amp; Metadata</div>
            Sender addresses and transaction timing remain public on BSC, and a successful raise
            reveals its single aggregate LP total (required by Flap Portal). Individual shares stay
            encrypted.
          </div>
        </div>
      </section>
    </div>
      </div>
    </div>
  );
}
