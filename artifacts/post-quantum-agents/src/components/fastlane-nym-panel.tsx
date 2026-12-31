import { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, EyeOff, Loader2, Network, ShieldCheck } from 'lucide-react';

type Route = 'mixnet' | 'clearnet-exception';

interface Flow {
  id: string;
  name: string;
  destination: string;
  route: Route;
  justification: string;
}

interface LatencyRow {
  flow: string;
  clearnetAvgMs: number;
  mixnetAvgMs: number;
  overheadMs: number;
}

interface Proof {
  generatedAtUtc?: string;
  nymSession?: {
    bscSwapRun?: { clearnetIp?: string; mixnetIp?: string; entryGateway?: string };
    anchorRun?: { clearnetIp?: string; mixnetIp?: string };
  };
  latencyComparison?: LatencyRow[];
  bscTestnetSwap?: { txHash: string; bscscanUrl: string; blockNumber: number; pair: string };
  receiptAnchor?: { network: string; contractAddress: string; explorerContractUrl: string; anchorTxHash: string; anchorExplorerUrl: string };
  opbnbL1ToL2Bridge?: { depositTxHash: string; depositBscscanUrl: string };
  opbnbAnchor?: { status: string; contractAddress?: string; deployTxHash?: string; anchorTxHash?: string; note?: string };
  greenfieldReceipt?: { bucketName: string; objectName: string; objectUrl: string; createObjectTx: string; status: string };
}

interface StatusResponse {
  mode: string;
  sdk: string;
  scope: string;
  failClosedGuards: string[];
  flows: Flow[];
  proof: Proof | null;
}

interface CheckResult {
  ok: boolean;
  cached?: boolean;
  ranAt: string;
  tunnelSetupMs: number;
  tunnelReused: boolean;
  bypassCheck: { passed: boolean; clearnetIp: string; mixnetIp: string; clearnetMs: number; mixnetMs: number };
  reads: { name: string; network: string; method: string; value: string; mixnetMs: number; clearnetMs: number | null }[];
  guards: string[];
  error?: string;
  note?: string;
  detail?: string;
  message?: string;
}

const short = (h?: string) => (h ? h.slice(0, 10) + '…' + h.slice(-6) : '');

export function FastLaneNymPanel() {
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [checkError, setCheckError] = useState<{ message: string; detail: string } | null>(null);
  const [showReport, setShowReport] = useState(false);
  const [report, setReport] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/fastlane/nym/status')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('status ' + r.status))))
      .then((d: StatusResponse) => active && setStatus(d))
      .catch(() => active && setStatusError('Routing status is unavailable right now.'));
    return () => {
      active = false;
    };
  }, []);

  async function runCheck() {
    setChecking(true);
    setCheckError(null);
    try {
      const res = await fetch('/api/fastlane/nym/check', {
        method: 'POST',
        signal: AbortSignal.timeout(100_000),
      });
      const text = await res.text();
      let data: CheckResult | null = null;
      try {
        data = JSON.parse(text) as CheckResult;
      } catch {
        data = null;
      }
      if (!res.ok || !data?.ok) {
        setCheck(null);
        const message =
          res.status === 429
            ? 'You have run this check several times recently. Please try again in a few minutes.'
            : 'The Nym mixnet is busy right now. Nothing was sent over the normal internet. Please try again in a few seconds.';
        const detail = [
          'HTTP ' + res.status,
          data?.detail ?? data?.error,
          data?.note,
        ].filter(Boolean).join('\n');
        setCheckError({ message, detail });
      } else {
        setCheck(data);
      }
    } catch (err) {
      setCheck(null);
      setCheckError({
        message: 'We could not complete the Nym check right now. Please try again in a few seconds. This check does not switch to the normal internet.',
        detail: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setChecking(false);
    }
  }

  async function toggleReport() {
    setShowReport((v) => !v);
    if (report === null) {
      try {
        const res = await fetch('/api/fastlane/nym/routing-report');
        setReport(res.ok ? await res.text() : 'Routing report unavailable.');
      } catch {
        setReport('Routing report unavailable.');
      }
    }
  }

  const proof = status?.proof ?? null;
  const session = proof?.nymSession?.bscSwapRun;

  return (
    <section id="private-over-nym" className="wrap py-12 sm:py-16" aria-labelledby="nym-heading" data-testid="section-private-over-nym">
      <div className="border-2 border-ink bg-paper p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <span className="mono inline-flex items-center gap-1.5 border-2 border-ink bg-ink px-2.5 py-1 text-xs font-bold uppercase text-paper">
            <Network className="size-3.5" aria-hidden="true" />
            Private over Nym
          </span>
          <span className="mono border-2 border-ink bg-gold px-2.5 py-1 text-xs font-bold">@qpagents</span>
          <span className="mono border-2 border-ink bg-paper px-2.5 py-1 text-xs font-bold">Testnet staging</span>
        </div>
        <h2 id="nym-heading" className="display mt-3 text-3xl sm:text-4xl">
          Hide who is asking, keep post-quantum protection
        </h2>
        <p className="mt-3 max-w-3xl text-sm leading-relaxed sm:text-base">
          Every RPC call normally shows the RPC provider your IP address. The private RPC check below sends
          its reads through the <strong>Nym mixnet</strong>, so the RPC sees a Nym exit IP instead of this server&apos;s IP.
          The vault swaps and Flap buys on this page still use the standard Fast Lane route, not Nym; vault transactions
          remain protected by ML-DSA-65 signatures and X25519 + ML-KEM-768 encryption. The post-quantum vault swap and
          receipt anchoring over Nym were demonstrated separately (see the testnet proofs below). Nym adds delay,
          so it is not meant for latency-sensitive trading.
        </p>

        {/* Live check */}
        <div className="mt-6 border-2 border-ink bg-rose/20 p-4" data-testid="panel-nym-live-check">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="display text-xl">Run a private RPC check over Nym</h3>
              <p className="mt-1 text-xs sm:text-sm">
                The server opens a Nym tunnel, compares the IP an echo service sees with and without Nym, then
                reads the BSC testnet block number, the PQ vault state and the opBNB testnet block number
                through the mixnet. If any guard fails, the check stops instead of using a direct connection.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void runCheck()}
              disabled={checking}
              data-testid="button-nym-private-rpc-check"
              className="inline-flex h-12 items-center gap-2 border-2 border-ink bg-ink px-4 text-sm font-bold text-paper hover:bg-madder disabled:opacity-60"
            >
              {checking ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <EyeOff className="size-4" aria-hidden="true" />}
              {checking ? 'Routing through Nym…' : 'Run private RPC check over Nym'}
            </button>
          </div>
          {checking && (
            <p role="status" className="mt-3 text-xs font-bold">
              This can take 10–40 seconds: the mixnet adds delay on purpose.
            </p>
          )}
          {checkError && (
            <div role="alert" className="mt-3 border-2 border-ink bg-paper p-3 text-xs" data-testid="status-nym-check-error">
              <p className="font-bold text-madder">{checkError.message}</p>
              <button
                type="button"
                onClick={() => void runCheck()}
                disabled={checking}
                data-testid="button-nym-retry"
                className="mt-2 border-2 border-ink bg-paper px-3 py-1.5 text-xs font-bold hover:bg-ink hover:text-paper disabled:opacity-60"
              >
                Try again
              </button>
              {checkError.detail && (
                <details className="mt-2" data-testid="details-nym-check-error">
                  <summary className="cursor-pointer">Technical details</summary>
                  <pre className="mt-1 whitespace-pre-wrap break-words text-xs">{checkError.detail}</pre>
                </details>
              )}
            </div>
          )}
          {check && (
            <div className="mt-4 space-y-3" data-testid="panel-nym-check-result">
              <p className="flex items-center gap-2 text-sm font-bold text-teal">
                <CheckCircle2 className="size-4" aria-hidden="true" />
                Bypass check passed: server IP {check.bypassCheck.clearnetIp} → Nym exit IP {check.bypassCheck.mixnetIp}
                {check.cached ? ' (recent result)' : ''}
              </p>
              <p className="text-xs">
                Tunnel {check.tunnelReused ? 'reused (already open)' : 'opened in ' + check.tunnelSetupMs + ' ms'} ·{' '}
                {new Date(check.ranAt).toLocaleString('en-GB')}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b-2 border-ink">
                      <th scope="col" className="py-2 pr-2">Read over Nym</th>
                      <th scope="col" className="py-2 pr-2">Result</th>
                      <th scope="col" className="py-2 pr-2">Over Nym</th>
                      <th scope="col" className="py-2">Direct</th>
                    </tr>
                  </thead>
                  <tbody>
                    {check.reads.map((r) => (
                      <tr key={r.name} className="border-b border-ink/20">
                        <th scope="row" className="py-2 pr-2 font-normal">{r.name}</th>
                        <td className="mono py-2 pr-2 font-bold">
                          {r.value.startsWith('unavailable: ') ? (
                            <>
                              Currently unavailable
                              <details className="font-normal">
                                <summary className="cursor-pointer">Technical details</summary>
                                <span className="break-words">{r.value.slice(13)}</span>
                              </details>
                            </>
                          ) : r.value}
                        </td>
                        <td className="mono py-2 pr-2">{r.mixnetMs} ms</td>
                        <td className="mono py-2">{r.clearnetMs === null ? '—' : r.clearnetMs + ' ms'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="flex flex-wrap gap-2 text-xs">
                {check.guards.map((g) => (
                  <li key={g} className="border border-ink bg-paper px-2 py-1 font-bold">✓ {g}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {statusError && <p className="mt-4 text-xs font-bold text-madder">{statusError}</p>}

        {status && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-2">
            {/* Flow table */}
            <div className="min-w-0 border-2 border-ink p-4" data-testid="panel-nym-flows">
              <h3 className="display text-xl">Which traffic goes through Nym</h3>
              <p className="mt-1 text-xs">SDK: {status.sdk}</p>
            <p className="mt-1 text-xs" data-testid="text-nym-flow-scope">
              This table describes the separate Nym prototype. On this website, only the private RPC check reads through Nym.
            </p>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b-2 border-ink">
                      <th scope="col" className="py-2 pr-2">Flow</th>
                      <th scope="col" className="py-2 pr-2">Route</th>
                      <th scope="col" className="py-2">Why</th>
                    </tr>
                  </thead>
                  <tbody>
                    {status.flows.map((f) => (
                      <tr key={f.id} className="border-b border-ink/20 align-top">
                        <th scope="row" className="py-2 pr-2 font-normal">{f.name}</th>
                        <td className="py-2 pr-2">
                          <span className={'mono inline-block border border-ink px-1.5 py-0.5 font-bold ' + (f.route === 'mixnet' ? 'bg-teal text-paper' : 'bg-gold')}>
                            {f.route === 'mixnet' ? 'Nym mixnet' : 'Clearnet exception'}
                          </span>
                        </td>
                        <td className="py-2">{f.justification}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="min-w-0 space-y-6">
              {/* Guards */}
              <div className="border-2 border-ink p-4" data-testid="panel-nym-guards">
                <h3 className="display flex items-center gap-2 text-xl">
                  <ShieldCheck className="size-5 text-teal" aria-hidden="true" /> Fail-closed guards
                </h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs sm:text-sm">
                  {status.failClosedGuards.map((g) => <li key={g}>{g}</li>)}
                </ul>
              </div>

              {/* IP comparison */}
              {session && (
                <div className="border-2 border-ink p-4" data-testid="panel-nym-ip-comparison">
                  <h3 className="display text-xl">IP seen by an echo service</h3>
                  <dl className="mt-2 grid grid-cols-2 gap-2 text-xs sm:text-sm">
                    <dt className="font-bold">Without Nym</dt>
                    <dd className="mono">{session.clearnetIp}</dd>
                    <dt className="font-bold">Through Nym</dt>
                    <dd className="mono">{session.mixnetIp}</dd>
                  </dl>
                  {proof?.nymSession?.anchorRun && (
                    <p className="mt-2 text-xs">
                      Second session: {proof.nymSession.anchorRun.clearnetIp} → {proof.nymSession.anchorRun.mixnetIp}
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Latency table */}
        {proof?.latencyComparison && (
          <div className="mt-6 border-2 border-ink p-4" data-testid="panel-nym-latency">
            <h3 className="display text-xl">Measured latency: direct vs Nym</h3>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead>
                  <tr className="border-b-2 border-ink">
                    <th scope="col" className="py-2 pr-2">Flow</th>
                    <th scope="col" className="py-2 pr-2">Direct</th>
                    <th scope="col" className="py-2 pr-2">Over Nym</th>
                    <th scope="col" className="py-2">Added delay</th>
                  </tr>
                </thead>
                <tbody>
                  {proof.latencyComparison.map((row) => (
                    <tr key={row.flow} className="border-b border-ink/20">
                      <th scope="row" className="py-2 pr-2 font-normal">{row.flow}</th>
                      <td className="mono py-2 pr-2">{row.clearnetAvgMs} ms</td>
                      <td className="mono py-2 pr-2">{row.mixnetAvgMs} ms</td>
                      <td className="mono py-2">+{row.overheadMs} ms</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Proof links */}
        {proof && (
          <div className="mt-6 border-2 border-ink p-4" data-testid="panel-nym-proofs">
            <h3 className="display text-xl">Live testnet proofs</h3>
            <ul className="mt-3 space-y-2 text-xs sm:text-sm">
              {proof.bscTestnetSwap && (
                <li>
                  PQ vault swap ({proof.bscTestnetSwap.pair}) sent over Nym:{' '}
                  <a className="mono font-bold underline" href={proof.bscTestnetSwap.bscscanUrl} target="_blank" rel="noreferrer">
                    {short(proof.bscTestnetSwap.txHash)} <ExternalLink className="inline size-3" aria-hidden="true" />
                  </a>
                </li>
              )}
              {proof.receiptAnchor && (
                <li>
                  PQ receipt anchored on {proof.receiptAnchor.network} over Nym:{' '}
                  <a className="mono font-bold underline" href={proof.receiptAnchor.anchorExplorerUrl} target="_blank" rel="noreferrer">
                    {short(proof.receiptAnchor.anchorTxHash)} <ExternalLink className="inline size-3" aria-hidden="true" />
                  </a>{' '}
                  · contract{' '}
                  <a className="mono font-bold underline" href={proof.receiptAnchor.explorerContractUrl} target="_blank" rel="noreferrer">
                    {short(proof.receiptAnchor.contractAddress)}
                  </a>
                </li>
              )}
              {proof.opbnbAnchor && (
                <li data-testid="text-opbnb-anchor-status">
                  opBNB testnet anchor: <strong>{proof.opbnbAnchor.status}</strong>
                  {proof.opbnbAnchor.anchorTxHash && (
                    <>
                      {' '}·{' '}
                      <a className="mono font-bold underline" href={'https://opbnb-testnet.bscscan.com/tx/' + proof.opbnbAnchor.anchorTxHash} target="_blank" rel="noreferrer">
                        {short(proof.opbnbAnchor.anchorTxHash)}
                      </a>
                    </>
                  )}
                  {proof.opbnbAnchor.note ? ' — ' + proof.opbnbAnchor.note : ''}
                </li>
              )}
              {proof.greenfieldReceipt && (
                <li>
                  PQ receipt stored on BNB Greenfield testnet ({proof.greenfieldReceipt.status}):{' '}
                  <a className="mono font-bold underline" href={proof.greenfieldReceipt.objectUrl} target="_blank" rel="noreferrer">
                    {proof.greenfieldReceipt.bucketName}/{proof.greenfieldReceipt.objectName} <ExternalLink className="inline size-3" aria-hidden="true" />
                  </a>
                </li>
              )}
              {proof.opbnbL1ToL2Bridge && (
                <li>
                  opBNB testnet bridge deposit (0.01 tBNB):{' '}
                  <a className="mono font-bold underline" href={proof.opbnbL1ToL2Bridge.depositBscscanUrl} target="_blank" rel="noreferrer">
                    {short(proof.opbnbL1ToL2Bridge.depositTxHash)}
                  </a>
                </li>
              )}
            </ul>
          </div>
        )}

        <div className="mt-6">
          <button
            type="button"
            onClick={() => void toggleReport()}
            data-testid="button-nym-routing-report"
            className="inline-flex h-10 items-center border-2 border-ink bg-paper px-3 text-xs font-bold hover:bg-ink hover:text-paper"
          >
            {showReport ? 'Hide routing report' : 'Show routing report'}
          </button>
          {showReport && (
            <p className="mt-3 border-2 border-ink bg-gold/30 p-3 text-sm" data-testid="text-nym-routing-report-scope">
              <strong>On this website:</strong> Normal website swaps and Flap buys do not use Nym. Only the private RPC check
              sends its reads through Nym. The report below describes the separate Nym prototype, except where it discusses this page.
            </p>
          )}
          {showReport && (
            <pre className="mono mt-3 max-h-96 overflow-auto whitespace-pre-wrap border-2 border-ink bg-paper p-3 text-[11px] leading-relaxed" data-testid="text-nym-routing-report">
              {report ?? 'Loading…'}
            </pre>
          )}
        </div>
      </div>
    </section>
  );
}
