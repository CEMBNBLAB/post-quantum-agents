import React, { useState } from 'react';
import { LaunchSubnav } from '@/components/launch-subnav';
import { usePageMeta } from '@/lib/i18n';
import {
  Eye,
  EyeOff,
  Lock,
  Unlock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Coins,
  FileCheck2,
  KeyRound,
  Sparkles,
} from 'lucide-react';
import {
  ContributorId,
  SandboxState,
  SignerMode,
  TREASURY_SIGNERS,
  ViewLens,
  canReadAllocationProof,
  claimEncryptedTaxReward,
  claimFailedRefund,
  claimOversubscriptionExcess,
  closeAndSettleRaise,
  createAllocationProof,
  createInitialSandboxState,
  executePqWithdrawal,
  getRealTotalAccepted,
  simulateFlapTradingTax,
  submitEncryptedContribution,
  unfreezeTreasuryClean,
} from '@/lib/launch-sandbox-engine';

const STEPS = [
  { id: 1, label: '1. Encrypted Raise' },
  { id: 2, label: '2. Allocation Proof' },
  { id: 3, label: '3. Tax Rewards' },
  { id: 4, label: '4. PQ Treasury' },
  { id: 5, label: '5. Silent Duress' },
];

const LENS_OPTIONS: { id: ViewLens; label: string }[] = [
  { id: 'outsider', label: 'Outsider / Chain' },
  { id: 'alice', label: 'Alice (Buyer)' },
  { id: 'bob', label: 'Bob (Buyer)' },
  { id: 'carol', label: 'Carol (Buyer)' },
  { id: 'treasury', label: 'Treasury Signer' },
];

function fmtUsd(n: number): string {
  return '$' + n.toLocaleString('en-US');
}

export default function LaunchSandboxPage() {
  usePageMeta(
    '60s Judge Sandbox — PQ Sealed Launch',
    'Interactive 60-second judge sandbox for encrypted raises, Private Proof of Allocation, and Silent Duress Freeze.',
  );
  const [sim, setSim] = useState<SandboxState>(() => createInitialSandboxState());
  const [activeStep, setActiveStep] = useState<number>(1);
  const [lens, setLens] = useState<ViewLens>('outsider');

  // Step 1 form
  const [selectedBuyer, setSelectedBuyer] = useState<ContributorId>('alice');
  const [contribAmount, setContribAmount] = useState<string>('6000');

  // Step 2 form
  const [proofBuyer, setProofBuyer] = useState<ContributorId>('alice');
  const [proofThreshold, setProofThreshold] = useState<string>('5000');
  const [proofVerifier, setProofVerifier] = useState<string>('DAO Whitelist Bot');
  const [proofViewer, setProofViewer] = useState<'outsider' | 'contributor' | 'verifier'>('outsider');

  // Step 3 form
  const [taxInput, setTaxInput] = useState<string>('5000');

  // Step 4 & 5 form
  const [withdrawTo, setWithdrawTo] = useState<string>('0x7099...79C8');
  const [withdrawAmount, setWithdrawAmount] = useState<string>('1000');
  const [signer1Mode, setSigner1Mode] = useState<SignerMode>('normal');
  const [signer2Mode, setSigner2Mode] = useState<SignerMode>('normal');

  const resetAll = () => {
    setSim(createInitialSandboxState());
    setActiveStep(1);
    setLens('outsider');
    setSigner1Mode('normal');
    setSigner2Mode('normal');
  };

  const loadSuccessPreset = () => {
    let s = createInitialSandboxState();
    s = submitEncryptedContribution(s, 'alice', 8000);
    s = submitEncryptedContribution(s, 'bob', 12000); // hits 10k wallet cap -> 2k excess
    s = submitEncryptedContribution(s, 'carol', 6000);
    s = closeAndSettleRaise(s);
    s = simulateFlapTradingTax(s, 5000);
    setSim(s);
  };

  const loadFailedPreset = () => {
    let s = createInitialSandboxState();
    s = submitEncryptedContribution(s, 'alice', 3000);
    s = submitEncryptedContribution(s, 'bob', 2500);
    s = closeAndSettleRaise(s);
    setSim(s);
    setActiveStep(1);
  };

  const canSeeBuyerAmount = (id: ContributorId) => lens === id;
  const isTreasuryView = lens === 'treasury';
  const totalAcceptedReal = getRealTotalAccepted(sim);

  const normalWithdrawSample = sim.withdrawals.find((w) => !w.duressTriggered && !w.blockedByFreeze);
  const duressWithdrawSample = sim.withdrawals.find((w) => w.duressTriggered);

  return (
    <div className="min-h-screen bg-[#FAF0F2] text-[#320C1A] swiss-grid-bg">
      <LaunchSubnav />
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="space-y-6">
      {/* Header & Global Controls */}
      <section className="card-swiss p-5 sm:p-6 bg-[#FFFFFF] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-mono font-bold text-[#0D6361] uppercase">
              <Sparkles className="w-3.5 h-3.5" />
              No-Wallet Judge Sandbox · 0 Gas · All 5 Features
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold mt-1">
              Test PQ Sealed Launch in 60 Seconds
            </h1>
            <p className="text-sm text-[#320C1A]/80 mt-1 max-w-2xl">
              Every step mirrors our real Solidity contracts (<code className="font-semibold">PQSealedLauncher</code> &amp;{' '}
              <code className="font-semibold">PQSealedVault</code>). Switch the viewer lens below
              to see how outsiders see only encrypted handles while authorized users decrypt their own data.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadSuccessPreset}
              className="btn-primary px-3 py-2 text-xs font-bold cursor-pointer"
            >
              Load Launched Preset
            </button>
            <button
              type="button"
              onClick={loadFailedPreset}
              className="btn-secondary px-3 py-2 text-xs font-bold cursor-pointer"
            >
              Load Failed Raise Preset
            </button>
            <button
              type="button"
              onClick={resetAll}
              className="btn-secondary px-3 py-2 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset
            </button>
          </div>
        </div>

        {/* Viewer Lens Bar */}
        <div className="pt-4 border-t-[1.5px] border-[#320C1A]/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-mono font-semibold">
            {lens === 'outsider' ? (
              <EyeOff className="w-4 h-4 text-[#CC3419]" />
            ) : (
              <Eye className="w-4 h-4 text-[#0D6361]" />
            )}
            <span>VIEWING CHAIN AS:</span>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Viewer lens">
            {LENS_OPTIONS.map((opt) => {
              const active = lens === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLens(opt.id)}
                  className={`px-2.5 py-1 text-xs font-mono font-semibold border-[1.5px] cursor-pointer transition-colors ${
                    active
                      ? 'bg-[#0D6361] text-[#FAF0F2] border-[#320C1A]'
                      : 'bg-[#FAF0F2] text-[#320C1A] border-[#320C1A] hover:bg-[#F4AEBE]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Stepper */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2" role="tablist" aria-label="Sandbox steps">
        {STEPS.map((s) => {
          const active = activeStep === s.id;
          return (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveStep(s.id)}
              className={`px-3 py-2.5 text-xs sm:text-sm font-bold border-[1.5px] border-[#320C1A] text-left cursor-pointer transition-all ${
                active
                  ? 'bg-[#320C1A] text-[#FAF0F2] shadow-[2px_2px_0px_#0D6361]'
                  : 'bg-[#FFFFFF] text-[#320C1A] hover:bg-[#F4AEBE]'
              }`}
            >
              {s.label}
            </button>
          );
        })}
      </div>

      {/* STEP 1: ENCRYPTED RAISE */}
      {activeStep === 1 && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Controls */}
          <div className="lg:col-span-5 card-swiss p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-lg flex items-center gap-2">
                <Lock className="w-5 h-5 text-[#0D6361]" />
                Step 1: Encrypted Raise
              </h2>
              <span
                className={`px-2 py-0.5 text-xs font-mono font-bold border border-[#320C1A] ${
                  sim.state === 'LAUNCHED'
                    ? 'bg-[#0D6361] text-[#FAF0F2]'
                    : sim.state === 'FAILED'
                    ? 'bg-[#CC3419] text-[#FAF0F2]'
                    : 'bg-[#E5A93C] text-[#320C1A]'
                }`}
              >
                {sim.state}
              </span>
            </div>

            <p className="text-sm text-[#320C1A]/80">
              Raise rules (encrypted on chain): <strong>Min Target {fmtUsd(sim.minRaise)}</strong>,{' '}
              <strong>Hard Cap {fmtUsd(sim.hardCap)}</strong>,{' '}
              <strong>Hidden Per-Wallet Cap {fmtUsd(sim.walletCap)}</strong>.
            </p>

            {/* Contribution Form */}
            <div className="p-4 bg-[#FAF0F2] border border-[#320C1A]/30 space-y-3">
              <div className="text-xs font-mono font-bold uppercase text-[#320C1A]/75">
                Send Encrypted cUSD Contribution
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(['alice', 'bob', 'carol'] as ContributorId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSelectedBuyer(id)}
                    className={`py-1.5 text-xs font-bold border-[1.5px] border-[#320C1A] capitalize cursor-pointer ${
                      selectedBuyer === id ? 'bg-[#320C1A] text-[#FAF0F2]' : 'bg-[#FFFFFF]'
                    }`}
                  >
                    {id}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={500}
                  step={500}
                  value={contribAmount}
                  onChange={(e) => setContribAmount(e.target.value)}
                  aria-label="Contribution amount in cUSD"
                  className="min-w-0 flex-1 px-3 py-2 text-sm font-mono bg-[#FFFFFF] border-[1.5px] border-[#320C1A]"
                />
                <button
                  type="button"
                  disabled={sim.state !== 'OPEN'}
                  onClick={() =>
                    setSim((prev) =>
                      submitEncryptedContribution(prev, selectedBuyer, Number(contribAmount) || 0)
                    )
                  }
                  className="btn-primary px-4 py-2 text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  Contribute
                </button>
              </div>
              <div className="text-[11px] text-[#320C1A]/70">
                Tip: Try sending <strong>$12,000</strong> from Bob to watch the hidden $10,000 wallet
                cap automatically split $10,000 accepted + $2,000 encrypted excess.
              </div>
            </div>

            {/* Close & Settle */}
            <div className="space-y-2">
              <button
                type="button"
                disabled={sim.state !== 'OPEN'}
                onClick={() => setSim((prev) => closeAndSettleRaise(prev))}
                className="w-full btn-secondary py-2.5 px-4 text-sm font-bold disabled:opacity-40 cursor-pointer"
              >
                Close Raise &amp; Settle (closeRaise → finalizeAndLaunch)
              </button>
              <p className="text-xs text-[#320C1A]/75">
                If total ≥ {fmtUsd(sim.minRaise)}: launches <code>...7777</code> token on Flap Portal
                and deposits 500M tokens in Token Dock. If total &lt; {fmtUsd(sim.minRaise)}: publishes
                only <code>0</code> so the real total stays sealed forever.
              </p>
            </div>
          </div>

          {/* Right Live State */}
          <div className="lg:col-span-7 card-swiss p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-base">
                On-Chain Raise State ({LENS_OPTIONS.find((l) => l.id === lens)?.label})
              </h3>
              <span className="text-xs font-mono text-[#0D6361]">
                {lens === 'outsider' ? 'Encrypted euint64 Handles Only' : 'Authorized Decryption Active'}
              </span>
            </div>

            {/* Summary Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3 bg-[#FAF0F2] border border-[#320C1A]/30">
                <div className="text-[11px] font-mono uppercase text-[#320C1A]/70">
                  Publicly Published Total
                </div>
                <div className="mt-1 font-mono font-bold text-lg">
                  {sim.publishedTotal === null
                    ? 'SEALED (euint64)'
                    : sim.state === 'FAILED'
                    ? '$0 (Real total sealed)'
                    : fmtUsd(sim.publishedTotal)}
                </div>
              </div>
              <div className="p-3 bg-[#FAF0F2] border border-[#320C1A]/30">
                <div className="text-[11px] font-mono uppercase text-[#320C1A]/70">
                  Flap Portal Token
                </div>
                <div className="mt-1 font-mono font-bold text-xs break-all">
                  {sim.tokenAddress ? sim.tokenAddress : 'Not launched yet'}
                </div>
              </div>
              <div className="p-3 bg-[#FAF0F2] border border-[#320C1A]/30">
                <div className="text-[11px] font-mono uppercase text-[#320C1A]/70">
                  Token Dock Deposit
                </div>
                <div className="mt-1 font-mono font-bold text-lg">
                  {sim.tokenDockDeposited > 0 ? '500M (50%)' : '0'}
                </div>
              </div>
            </div>

            {/* Contributors Table */}
            <div className="overflow-x-auto border-[1.5px] border-[#320C1A]">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-[#320C1A] text-[#FAF0F2] font-mono text-xs">
                  <tr>
                    <th className="p-2.5">Buyer</th>
                    <th className="p-2.5">Accepted Contribution</th>
                    <th className="p-2.5">Encrypted Excess</th>
                    <th className="p-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#320C1A]/20 bg-[#FFFFFF]">
                  {(['alice', 'bob', 'carol'] as ContributorId[]).map((id) => {
                    const c = sim.contributors[id];
                    const visible = canSeeBuyerAmount(id);
                    return (
                      <tr key={id}>
                        <td className="p-2.5 font-bold">
                          {c.name}
                          <div className="text-[11px] font-mono font-normal text-[#320C1A]/60">
                            {c.address}
                          </div>
                        </td>
                        <td className="p-2.5 font-mono">
                          {visible ? (
                            <span className="font-bold text-[#0D6361]">{fmtUsd(c.accepted)}</span>
                          ) : (
                            <span className="text-xs text-[#320C1A]/70">
                              🔒 {c.ciphertextHandle.slice(0, 14)}...
                            </span>
                          )}
                        </td>
                        <td className="p-2.5 font-mono">
                          {visible ? (
                            <span>{fmtUsd(c.excess)}</span>
                          ) : (
                            <span className="text-xs text-[#320C1A]/70">
                              🔒 {c.excessHandle.slice(0, 14)}...
                            </span>
                          )}
                        </td>
                        <td className="p-2.5">
                          {sim.state === 'FAILED' && c.submitted > 0 && (
                            <button
                              type="button"
                              disabled={c.refunded}
                              onClick={() => setSim((prev) => claimFailedRefund(prev, id))}
                              className="px-2.5 py-1 text-xs font-bold border border-[#320C1A] bg-[#FAF0F2] hover:bg-[#F4AEBE] disabled:opacity-50 cursor-pointer"
                            >
                              {c.refunded ? 'Refunded ✓' : 'Claim Refund'}
                            </button>
                          )}
                          {sim.state === 'LAUNCHED' && c.excess > 0 && (
                            <button
                              type="button"
                              disabled={c.excessClaimed}
                              onClick={() => setSim((prev) => claimOversubscriptionExcess(prev, id))}
                              className="px-2.5 py-1 text-xs font-bold border border-[#320C1A] bg-[#FAF0F2] hover:bg-[#F4AEBE] disabled:opacity-50 cursor-pointer"
                            >
                              {c.excessClaimed ? 'Excess Claimed ✓' : 'Claim Excess'}
                            </button>
                          )}
                          {sim.state === 'OPEN' && (
                            <span className="text-xs text-[#320C1A]/50 font-mono">Raise open</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {sim.state === 'FAILED' && (
              <div className="p-3.5 bg-[#CC3419]/10 border-[1.5px] border-[#CC3419] text-xs sm:text-sm">
                <strong>Failed Raise Privacy Proof:</strong> Even though the real total was hidden
                below {fmtUsd(sim.minRaise)}, the contract published only <code>0</code>. Outsiders
                never learn whether the raise got $100 or $9,999, and every buyer can claim a full
                encrypted refund above.
              </div>
            )}

            {sim.state === 'LAUNCHED' && (
              <div className="p-3.5 bg-[#0D6361]/10 border-[1.5px] border-[#0D6361] text-xs sm:text-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <strong>Flap Portal Launch Complete!</strong> Token <code>...7777</code> is live,
                  500M reserved supply is docked in Token Dock, and <code>PQSealedVault</code> is
                  paired.
                </div>
                <button
                  type="button"
                  onClick={() => setActiveStep(2)}
                  className="btn-primary px-3 py-1.5 text-xs font-bold shrink-0 cursor-pointer"
                >
                  Next: Step 2 →
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* STEP 2: PRIVATE PROOF OF ALLOCATION */}
      {activeStep === 2 && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 card-swiss p-5 space-y-4">
            <h2 className="font-bold text-lg flex items-center gap-2">
              <FileCheck2 className="w-5 h-5 text-[#0D6361]" />
              Step 2: Private Proof of Allocation
            </h2>
            <p className="text-sm text-[#320C1A]/80">
              Calls <code>PQSealedLauncher.proveAllocation(threshold, verifier)</code>. Creates an
              encrypted yes/no answer (<code>ebool</code>) that ONLY the contributor and their
              chosen verifier can decrypt — without revealing the real allocation amount.
            </p>

            <div className="space-y-3 p-4 bg-[#FAF0F2] border border-[#320C1A]/30">
              <div>
                <label className="block text-xs font-mono font-bold mb-1">Contributor</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['alice', 'bob', 'carol'] as ContributorId[]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setProofBuyer(id)}
                      className={`py-1.5 text-xs font-bold border-[1.5px] border-[#320C1A] capitalize cursor-pointer ${
                        proofBuyer === id ? 'bg-[#320C1A] text-[#FAF0F2]' : 'bg-[#FFFFFF]'
                      }`}
                    >
                      {id}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-mono font-bold mb-1">
                  Minimum Threshold to Prove (cUSD)
                </label>
                <input
                  type="number"
                  min={500}
                  step={500}
                  value={proofThreshold}
                  onChange={(e) => setProofThreshold(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#FFFFFF] border-[1.5px] border-[#320C1A]"
                />
              </div>

              <div>
                <label className="block text-xs font-mono font-bold mb-1">Chosen Verifier</label>
                <input
                  type="text"
                  value={proofVerifier}
                  onChange={(e) => setProofVerifier(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#FFFFFF] border-[1.5px] border-[#320C1A]"
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  setSim((prev) =>
                    createAllocationProof(
                      prev,
                      proofBuyer,
                      Number(proofThreshold) || 0,
                      proofVerifier
                    )
                  )
                }
                className="w-full btn-primary py-2.5 text-xs font-bold cursor-pointer"
              >
                Generate Encrypted Proof (ebool)
              </button>
            </div>
          </div>

          <div className="lg:col-span-7 card-swiss p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-base">Proof ACL Inspector</h3>
              <div className="flex gap-1.5">
                {(
                  [
                    { id: 'outsider', label: 'Outsider' },
                    { id: 'contributor', label: 'Contributor' },
                    { id: 'verifier', label: 'Chosen Verifier' },
                  ] as const
                ).map((v) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => setProofViewer(v.id)}
                    className={`px-2.5 py-1 text-xs font-mono font-semibold border border-[#320C1A] cursor-pointer ${
                      proofViewer === v.id ? 'bg-[#0D6361] text-[#FAF0F2]' : 'bg-[#FAF0F2]'
                    }`}
                  >
                    {v.label}
                  </button>
                ))}
              </div>
            </div>

            {sim.proofs.length === 0 ? (
              <div className="p-8 text-center bg-[#FAF0F2] border border-dashed border-[#320C1A]/40 text-sm text-[#320C1A]/75">
                No proofs generated yet. If you haven’t contributed in Step 1, click{' '}
                <strong>Load Launched Preset</strong> above and generate a proof here.
              </div>
            ) : (
              <div className="space-y-3">
                {sim.proofs.map((p) => {
                  const viewerKey =
                    proofViewer === 'contributor'
                      ? p.contributor
                      : proofViewer === 'verifier'
                      ? 'verifier'
                      : 'outsider';
                  const allowed = canReadAllocationProof(p, viewerKey);

                  return (
                    <div key={p.id} className="p-4 bg-[#FAF0F2] border-[1.5px] border-[#320C1A] space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                        <span className="font-bold">
                          Proof #{p.id} · {p.contributor.toUpperCase()} ≥ {fmtUsd(p.threshold)}
                        </span>
                        <span className="text-[#320C1A]/70">Verifier: {p.verifier}</span>
                      </div>
                      <div className="text-xs font-mono text-[#320C1A]/65 break-all">
                        ebool handle: {p.handle}
                      </div>
                      <div className="pt-2 border-t border-[#320C1A]/20 flex items-center justify-between">
                        {allowed ? (
                          <span
                            className={`inline-flex items-center gap-1.5 text-sm font-bold ${
                              p.result ? 'text-[#0D6361]' : 'text-[#CC3419]'
                            }`}
                          >
                            {p.result ? (
                              <CheckCircle2 className="w-4 h-4" />
                            ) : (
                              <XCircle className="w-4 h-4" />
                            )}
                            Decrypted Result: {p.result ? 'YES (Meets Threshold)' : 'NO (Below Threshold)'}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#CC3419]">
                            <Lock className="w-4 h-4" />
                            ACL DENIED — Outsiders see only the ciphertext handle
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* STEP 3: ENCRYPTED TAX REWARDS */}
      {activeStep === 3 && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 card-swiss p-5 space-y-4">
            <h2 className="font-bold text-lg flex items-center gap-2">
              <Coins className="w-5 h-5 text-[#0D6361]" />
              Step 3: Encrypted Tax Rewards
            </h2>
            <p className="text-sm text-[#320C1A]/80">
              When traders swap the launched token on Flap, trading tax splits{' '}
              <strong>80% to PQSealedVault</strong> and <strong>20% to Deflation (burn)</strong>.
              The vault wraps its 80% into encrypted <code>cUSD</code>: 40% goes to early buyers
              pro-rata, and 60% funds the post-quantum creator treasury.
            </p>

            {sim.state !== 'LAUNCHED' ? (
              <div className="p-4 bg-[#E5A93C]/20 border-[1.5px] border-[#320C1A] text-sm space-y-2">
                <div>Launch the token in Step 1 first (or click the button below).</div>
                <button
                  type="button"
                  onClick={loadSuccessPreset}
                  className="btn-primary px-3 py-1.5 text-xs font-bold cursor-pointer"
                >
                  Load Launched Preset
                </button>
              </div>
            ) : (
              <div className="p-4 bg-[#FAF0F2] border border-[#320C1A]/30 space-y-3">
                <label className="block text-xs font-mono font-bold">
                  Simulate Gross Flap Trading Tax (USD)
                </label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={500}
                    step={500}
                    value={taxInput}
                    onChange={(e) => setTaxInput(e.target.value)}
                    className="min-w-0 flex-1 px-3 py-2 text-sm font-mono bg-[#FFFFFF] border-[1.5px] border-[#320C1A]"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setSim((prev) => simulateFlapTradingTax(prev, Number(taxInput) || 0))
                    }
                    className="btn-primary px-4 py-2 text-xs font-bold cursor-pointer"
                  >
                    syncTaxRevenue()
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="lg:col-span-7 card-swiss p-5 space-y-4">
            <h3 className="font-bold text-base">PQSealedVault Tax Accounting</h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 bg-[#FAF0F2] border border-[#320C1A]/30">
                <div className="text-[11px] font-mono text-[#320C1A]/70">Gross Tax</div>
                <div className="font-mono font-bold text-base mt-1">{fmtUsd(sim.totalTaxReceivedUsd)}</div>
              </div>
              <div className="p-3 bg-[#FAF0F2] border border-[#320C1A]/30">
                <div className="text-[11px] font-mono text-[#320C1A]/70">Burned (20%)</div>
                <div className="font-mono font-bold text-base mt-1">{fmtUsd(sim.deflationBurnedUsd)}</div>
              </div>
              <div className="p-3 bg-[#FAF0F2] border border-[#320C1A]/30">
                <div className="text-[11px] font-mono text-[#320C1A]/70">Buyer Pool (cUSD)</div>
                <div className="font-mono font-bold text-base mt-1 text-[#0D6361]">
                  {fmtUsd(sim.contributorRewardPool)}
                </div>
              </div>
              <div className="p-3 bg-[#FAF0F2] border border-[#320C1A]/30">
                <div className="text-[11px] font-mono text-[#320C1A]/70">Creator Treasury</div>
                <div className="font-mono font-bold text-base mt-1 text-[#0D6361]">
                  {fmtUsd(sim.creatorTreasuryBalance)}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto border-[1.5px] border-[#320C1A]">
              <table className="w-full text-left text-xs sm:text-sm border-collapse">
                <thead className="bg-[#320C1A] text-[#FAF0F2] font-mono text-xs">
                  <tr>
                    <th className="p-2.5">Contributor</th>
                    <th className="p-2.5">Claimed Encrypted Reward</th>
                    <th className="p-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#320C1A]/20 bg-[#FFFFFF]">
                  {(['alice', 'bob', 'carol'] as ContributorId[]).map((id) => {
                    const c = sim.contributors[id];
                    const visible = canSeeBuyerAmount(id);
                    const entitled =
                      totalAcceptedReal > 0
                        ? Math.floor((sim.contributorRewardPool * c.accepted) / totalAcceptedReal)
                        : 0;
                    const claimable = Math.max(0, entitled - c.claimedTaxReward);
                    return (
                      <tr key={id}>
                        <td className="p-2.5 font-bold">{c.name}</td>
                        <td className="p-2.5 font-mono">
                          {visible ? (
                            <span className="font-bold text-[#0D6361]">
                              {fmtUsd(c.claimedTaxReward)} cUSD
                            </span>
                          ) : (
                            <span className="text-xs text-[#320C1A]/70">
                              🔒 Encrypted euint64 balance
                            </span>
                          )}
                        </td>
                        <td className="p-2.5">
                          <button
                            type="button"
                            disabled={sim.state !== 'LAUNCHED' || claimable <= 0}
                            onClick={() => setSim((prev) => claimEncryptedTaxReward(prev, id))}
                            className="px-2.5 py-1 text-xs font-bold border border-[#320C1A] bg-[#FAF0F2] hover:bg-[#F4AEBE] disabled:opacity-40 cursor-pointer"
                          >
                            {claimable > 0 ? 'claimEncryptedReward()' : 'Up to date'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* STEP 4 & STEP 5: PQ TREASURY & SILENT DURESS FREEZE */}
      {(activeStep === 4 || activeStep === 5) && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Panel */}
          <div className="lg:col-span-5 card-swiss p-5 space-y-4">
            <h2 className="font-bold text-lg flex items-center gap-2">
              {activeStep === 4 ? (
                <KeyRound className="w-5 h-5 text-[#0D6361]" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-[#CC3419]" />
              )}
              {activeStep === 4
                ? 'Step 4: Post-Quantum Creator Treasury'
                : 'Step 5: Silent Duress Freeze'}
            </h2>

            <p className="text-sm text-[#320C1A]/80">
              {activeStep === 4
                ? 'Creator tax funds require 2-of-3 BEP-736 ML-DSA-65 signatures verified by BNB Chain precompile 0x71 (1,952-byte public key + 3,309-byte signature per signer).'
                : 'If an attacker forces a signer to approve a payout, they enter their secret duress passphrase. On chain, the transaction looks identical to a normal payout — but moves 0 cUSD, alerts signers privately, and freezes the vault.'}
            </p>

            {/* Signer Roster */}
            <div className="p-3 bg-[#FAF0F2] border border-[#320C1A]/30 space-y-1.5 text-xs font-mono">
              <div className="font-bold text-[#320C1A]/75 uppercase">
                2-of-3 ML-DSA-65 Signers (BEP-736 0x71)
              </div>
              {TREASURY_SIGNERS.map((s) => (
                <div key={s.index} className="flex justify-between">
                  <span>
                    #{s.index} {s.name}
                  </span>
                  <span className="text-[#320C1A]/65">{s.keyHash}</span>
                </div>
              ))}
            </div>

            {sim.state !== 'LAUNCHED' || sim.creatorTreasuryBalance <= 0 ? (
              <div className="p-4 bg-[#E5A93C]/20 border-[1.5px] border-[#320C1A] text-sm space-y-2">
                <div>Load a launched vault with tax revenue to test treasury withdrawals.</div>
                <button
                  type="button"
                  onClick={loadSuccessPreset}
                  className="btn-primary px-3 py-1.5 text-xs font-bold cursor-pointer"
                >
                  Load Launched Preset ($2,400 Treasury)
                </button>
              </div>
            ) : (
              <div className="p-4 bg-[#FAF0F2] border border-[#320C1A]/30 space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-mono font-bold mb-1">Recipient</label>
                    <input
                      type="text"
                      value={withdrawTo}
                      onChange={(e) => setWithdrawTo(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#FFFFFF] border-[1.5px] border-[#320C1A]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-mono font-bold mb-1">
                      Amount (cUSD)
                    </label>
                    <input
                      type="number"
                      min={100}
                      step={100}
                      value={withdrawAmount}
                      onChange={(e) => setWithdrawAmount(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#FFFFFF] border-[1.5px] border-[#320C1A]"
                    />
                  </div>
                </div>

                {/* Signer 1 & Signer 2 Passphrase Modes */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold">Signer 1 (Founder):</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setSigner1Mode('normal')}
                        className={`px-2 py-1 font-mono font-semibold border border-[#320C1A] cursor-pointer ${
                          signer1Mode === 'normal' ? 'bg-[#0D6361] text-[#FAF0F2]' : 'bg-[#FFFFFF]'
                        }`}
                      >
                        Normal
                      </button>
                      <button
                        type="button"
                        onClick={() => setSigner1Mode('duress')}
                        className={`px-2 py-1 font-mono font-semibold border border-[#320C1A] cursor-pointer ${
                          signer1Mode === 'duress' ? 'bg-[#CC3419] text-[#FAF0F2]' : 'bg-[#FFFFFF]'
                        }`}
                      >
                        Duress
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold">Signer 2 (Ops Lead):</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setSigner2Mode('normal')}
                        className={`px-2 py-1 font-mono font-semibold border border-[#320C1A] cursor-pointer ${
                          signer2Mode === 'normal' ? 'bg-[#0D6361] text-[#FAF0F2]' : 'bg-[#FFFFFF]'
                        }`}
                      >
                        Normal
                      </button>
                      <button
                        type="button"
                        onClick={() => setSigner2Mode('duress')}
                        className={`px-2 py-1 font-mono font-semibold border border-[#320C1A] cursor-pointer ${
                          signer2Mode === 'duress' ? 'bg-[#CC3419] text-[#FAF0F2]' : 'bg-[#FFFFFF]'
                        }`}
                      >
                        Duress
                      </button>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() =>
                    setSim((prev) =>
                      executePqWithdrawal(prev, {
                        to: withdrawTo,
                        amount: Number(withdrawAmount) || 0,
                        signer1: 'Founder',
                        signer1Mode,
                        signer2: 'Ops Lead',
                        signer2Mode,
                      })
                    )
                  }
                  className={`w-full py-2.5 text-xs font-bold cursor-pointer ${
                    signer1Mode === 'duress' || signer2Mode === 'duress'
                      ? 'btn-madder'
                      : 'btn-primary'
                  }`}
                >
                  Execute 2-of-3 ML-DSA-65 Withdrawal
                </button>
              </div>
            )}

            {/* Clean Unfreeze Button */}
            {sim.treasuryFrozen && (
              <div className="p-4 bg-[#CC3419]/10 border-[1.5px] border-[#CC3419] space-y-2">
                <div className="text-xs font-bold text-[#CC3419] flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" />
                  {isTreasuryView
                    ? 'MEMBER ALERT: Vault is FROZEN (all payouts silently move 0)'
                    : 'Vault freeze state is encrypted (switch to Treasury Signer lens to see alert)'}
                </div>
                <button
                  type="button"
                  onClick={() => setSim((prev) => unfreezeTreasuryClean(prev))}
                  className="w-full btn-secondary py-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" /> Clean 2-of-3 Unfreeze (unfreezeTreasury)
                </button>
              </div>
            )}
          </div>

          {/* Right Panel: Treasury Status & Side-by-Side Indistinguishability */}
          <div className="lg:col-span-7 card-swiss p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-bold text-base">Treasury State &amp; On-Chain Footprint</h3>
              <span className="font-mono text-xs px-2.5 py-1 bg-[#FAF0F2] border border-[#320C1A]">
                Balance: {isTreasuryView ? fmtUsd(sim.creatorTreasuryBalance) + ' cUSD' : '🔒 euint64'}
              </span>
            </div>

            {/* Member-only duress alert banner */}
            {sim.duressAlertCount > 0 && isTreasuryView && (
              <div className="p-3.5 bg-[#CC3419] text-[#FAF0F2] border-[1.5px] border-[#320C1A] text-xs sm:text-sm font-medium">
                <strong>PRIVATE MEMBER-ONLY DURESS ALERT ({sim.duressAlertCount}):</strong> A signer
                used their duress passphrase. The attacker saw a normal transaction succeed, but{' '}
                <strong>0 cUSD moved</strong> and the treasury is{' '}
                <strong>{sim.treasuryFrozen ? 'FROZEN' : 'UNFROZEN'}</strong>.
              </div>
            )}

            {/* Side-by-side Indistinguishability Proof */}
            <div className="border-[1.5px] border-[#320C1A] bg-[#FAF0F2] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono font-bold uppercase text-[#0D6361]">
                  Side-by-Side On-Chain Indistinguishability Proof
                </span>
                <ShieldCheck className="w-4 h-4 text-[#0D6361]" />
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs font-mono border-collapse bg-[#FFFFFF] border border-[#320C1A]/40">
                  <thead className="bg-[#320C1A] text-[#FAF0F2]">
                    <tr>
                      <th className="p-2">Field (Public Chain)</th>
                      <th className="p-2">Normal Approval Tx</th>
                      <th className="p-2">Duress Approval Tx</th>
                      <th className="p-2">Match?</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#320C1A]/20">
                    <tr>
                      <td className="p-2 font-semibold">Function Selector</td>
                      <td className="p-2">{normalWithdrawSample?.selector ?? '0x9a4c7e12'}</td>
                      <td className="p-2">{duressWithdrawSample?.selector ?? '0x9a4c7e12'}</td>
                      <td className="p-2 text-[#0D6361] font-bold">IDENTICAL</td>
                    </tr>
                    <tr>
                      <td className="p-2 font-semibold">Calldata Length</td>
                      <td className="p-2">
                        {(normalWithdrawSample?.calldataBytes ?? 11140).toLocaleString()} bytes
                      </td>
                      <td className="p-2">
                        {(duressWithdrawSample?.calldataBytes ?? 11140).toLocaleString()} bytes
                      </td>
                      <td className="p-2 text-[#0D6361] font-bold">IDENTICAL</td>
                    </tr>
                    <tr>
                      <td className="p-2 font-semibold">Event Log Count</td>
                      <td className="p-2">{normalWithdrawSample?.logCount ?? 1} log</td>
                      <td className="p-2">{duressWithdrawSample?.logCount ?? 1} log</td>
                      <td className="p-2 text-[#0D6361] font-bold">IDENTICAL</td>
                    </tr>
                    <tr>
                      <td className="p-2 font-semibold">Outsider Sees</td>
                      <td className="p-2">Encrypted euint64</td>
                      <td className="p-2">Encrypted euint64</td>
                      <td className="p-2 text-[#0D6361] font-bold">IDENTICAL</td>
                    </tr>
                    <tr className="bg-[#FAF0F2]">
                      <td className="p-2 font-semibold">Actual Funds Moved</td>
                      <td className="p-2 font-bold text-[#0D6361]">
                        {isTreasuryView
                          ? normalWithdrawSample
                            ? fmtUsd(normalWithdrawSample.movedAmount)
                            : 'Requested amount'
                          : '🔒 Hidden'}
                      </td>
                      <td className="p-2 font-bold text-[#CC3419]">
                        {isTreasuryView ? '$0 (Frozen!)' : '🔒 Hidden'}
                      </td>
                      <td className="p-2 font-bold">Members Only</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Withdrawal Log */}
            <div className="space-y-2">
              <div className="text-xs font-mono font-bold uppercase text-[#320C1A]/70">
                Executed Withdrawals ({sim.withdrawals.length})
              </div>
              {sim.withdrawals.length === 0 ? (
                <div className="p-5 text-center text-xs bg-[#FAF0F2] border border-dashed border-[#320C1A]/40">
                  Run one <strong>Normal</strong> withdrawal and one <strong>Duress</strong>{' '}
                  withdrawal on the left to compare them live.
                </div>
              ) : (
                <div className="space-y-2">
                  {sim.withdrawals.map((w) => (
                    <div
                      key={w.id}
                      className="p-3 bg-[#FFFFFF] border border-[#320C1A] text-xs font-mono flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div>
                        <div className="font-bold">
                          Tx #{w.id} → {w.to} · {w.calldataBytes.toLocaleString()}B · {w.logCount}{' '}
                          log
                        </div>
                        <div className="text-[#320C1A]/65">
                          selector {w.selector} · moved handle {w.movedHandle.slice(0, 14)}...
                        </div>
                      </div>
                      <div className="shrink-0">
                        {isTreasuryView ? (
                          w.duressTriggered ? (
                            <span className="px-2 py-0.5 bg-[#CC3419] text-[#FAF0F2] font-bold">
                              DURESS → MOVED $0 (FROZEN)
                            </span>
                          ) : w.blockedByFreeze ? (
                            <span className="px-2 py-0.5 bg-[#E5A93C] text-[#320C1A] font-bold">
                              BLOCKED BY FREEZE → $0
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-[#0D6361] text-[#FAF0F2] font-bold">
                              MOVED {fmtUsd(w.movedAmount)}
                            </span>
                          )
                        ) : (
                          <span className="px-2 py-0.5 bg-[#FAF0F2] border border-[#320C1A]">
                            WithdrawalExecuted ✓
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
      </div>
    </div>
  );
}
