import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'wouter';
import { usePageMeta } from '@/lib/i18n';
import type { OrbitScene, OrbitDatum, OrbitKind } from '@/lib/orbit-scene';
import { KIND_COLORS } from '@/lib/orbit-colors';
import { ORBIT_SNAPSHOT } from '@/lib/orbit-initial';

interface OrbitTx extends OrbitDatum {
  action: string;
  contractName: string;
  selector: string;
  duress: boolean;
  url: string;
}

interface OrbitPayload {
  chainId: number;
  network: string;
  updatedAt: string;
  scannedToBlock: number;
  total: number;
  byKind: Record<string, number>;
  transactions: OrbitTx[];
  stale: boolean;
}

const KIND_LABELS: { kind: OrbitKind; label: string }[] = [
  { kind: 'fastlane-vault', label: 'Fast Lane vault' },
  { kind: 'fastlane-swap', label: 'Fast Lane swap' },
  { kind: 'flap-buy', label: 'Flap buy' },
  { kind: 'receipt-anchor', label: 'Receipt anchor' },
  { kind: 'mua-vault', label: 'Mua vault' },
  { kind: 'agent-account', label: 'Agent account' },
  { kind: 'launchpad', label: 'Sealed bid' },
  { kind: 'token-launch', label: 'Token launch' },
  { kind: 'sealed-launch', label: 'Sealed launch' },
];

const short = (h: string) => h.slice(0, 8) + '…' + h.slice(-6);
const when = (t: number) => (t ? new Date(t * 1000).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC' : '');


function initialOrbit(): OrbitPayload {
  const transactions = ORBIT_SNAPSHOT.transactions as OrbitTx[];
  const byKind: Record<string, number> = {};
  for (const t of transactions) byKind[t.kind] = (byKind[t.kind] ?? 0) + 1;
  return { chainId: 97, network: 'BSC testnet', updatedAt: '', scannedToBlock: ORBIT_SNAPSHOT.scannedToBlock, total: transactions.length, byKind, transactions, stale: false };
}

export default function OrbitPage() {
  usePageMeta(
    'PQ Orbit | Post-Quantum Agents',
    'Watch real post-quantum-signed transactions on BSC testnet orbit the Post-Quantum Agents mark. Every comet is a transaction protected by ML-DSA-65 signatures.',
  );
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<OrbitScene | null>(null);
  const dataRef = useRef<OrbitPayload>(initialOrbit());
  const knownRef = useRef(new Set<string>(dataRef.current.transactions.map((t) => t.hash)));
  const controlsRef = useRef({ query: '', kinds: new Set<string>(), selected: null as string | null });
  const [data, setData] = useState<OrbitPayload>(dataRef.current);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<OrbitTx | null>(null);
  const [hover, setHover] = useState<{ tx: OrbitDatum; x: number; y: number } | null>(null);
  const [query, setQuery] = useState('');
  const [off, setOff] = useState<Set<string>>(new Set());
  const [fresh, setFresh] = useState<OrbitTx[]>([]);
  const [panel, setPanel] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let scene: OrbitScene | null = null;
    let frame = 0;
    const onVis = () => {
      if (!scene) return;
      if (document.hidden) scene.stop(); else scene.start();
    };
    // Let the page shell paint first, then load and start the animated renderer.
    frame = requestAnimationFrame(() => {
      void import('@/lib/orbit-scene').then(({ OrbitScene: Scene }) => {
        if (cancelled) return;
        scene = new Scene(canvas, {
          onHover: (tx, x, y) => setHover(tx ? { tx, x, y } : null),
          onSelect: (tx) => setSelected(tx as OrbitTx),
        });
        sceneRef.current = scene;
        scene.setTransactions(dataRef.current.transactions, true);
        scene.setQuery(controlsRef.current.query);
        scene.setKinds(controlsRef.current.kinds);
        scene.setSelected(controlsRef.current.selected);
        scene.start();
      }).catch(() => {
        if (!cancelled) setError('The animated view could not be loaded. Reload the page to try again.');
      });
    });
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', onVis);
      (scene as OrbitScene | null)?.destroy();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    let active = true;
    let busy = false;
    const w = window as Window & { __pqOrbitPrefetch?: Promise<OrbitPayload | null> };
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        let body: OrbitPayload | null = null;
        if (w.__pqOrbitPrefetch) {
          const pre = w.__pqOrbitPrefetch;
          delete w.__pqOrbitPrefetch;
          body = await pre;
        }
        if (!body) {
          const res = await fetch('/api/orbit/transactions');
          if (!res.ok) throw new Error('unavailable');
          body = (await res.json()) as OrbitPayload;
        }
        if (!active) return;
        // Keep every known transaction even if a cached response is older.
        const incoming = new Set(body.transactions.map((t) => t.hash));
        const missing = dataRef.current.transactions.filter((t) => !incoming.has(t.hash));
        if (missing.length) {
          const transactions = [...body.transactions, ...missing].sort((a, b) => a.block - b.block || a.hash.localeCompare(b.hash));
          const byKind: Record<string, number> = {};
          for (const t of transactions) byKind[t.kind] = (byKind[t.kind] ?? 0) + 1;
          body = { ...body, transactions, byKind, total: transactions.length };
        }
        dataRef.current = body;
        setData(body);
        setError(null);
        const added = body.transactions.filter((t) => !knownRef.current.has(t.hash));
        sceneRef.current?.setTransactions(body.transactions, false);
        for (const t of added) knownRef.current.add(t.hash);
        if (added.length) setFresh((prev) => [...added.reverse(), ...prev].slice(0, 5));
      } catch {
        if (active) setError('Showing the saved snapshot. Live testnet data could not be loaded right now. Retrying automatically.');
      } finally {
        busy = false;
      }
    };
    void load();
    const id = window.setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    return () => {
      active = false;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    controlsRef.current.query = query;
    sceneRef.current?.setQuery(query);
  }, [query]);

  useEffect(() => {
    const enabled = new Set<string>(KIND_LABELS.map((k) => k.kind).filter((k) => !off.has(k)));
    controlsRef.current.kinds = off.size ? enabled : new Set<string>();
    sceneRef.current?.setKinds(controlsRef.current.kinds);
  }, [off]);

  useEffect(() => {
    controlsRef.current.selected = selected?.hash ?? null;
    sceneRef.current?.setSelected(selected?.hash ?? null);
  }, [selected]);

  useEffect(() => {
    const stage = stageRef.current;
    const change = () => {
      if (document.fullscreenElement === stage) setFullscreen(true);
      else if (!stage?.dataset.cssFullscreen) setFullscreen(false);
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && stage?.dataset.cssFullscreen) {
        delete stage.dataset.cssFullscreen;
        setFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', change);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('fullscreenchange', change);
      document.removeEventListener('keydown', key);
    };
  }, []);

  useEffect(() => {
    if (!fullscreen) return;
    const stage = stageRef.current;
    const previous = document.body.style.overflow;
    if (stage?.dataset.cssFullscreen) document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [fullscreen]);

  const toggleFullscreen = async () => {
    const stage = stageRef.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null;
    if (!stage) return;
    if (fullscreen) {
      delete stage.dataset.cssFullscreen;
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
      setFullscreen(false);
      return;
    }
    try {
      if (!stage.requestFullscreen) throw new Error('fullscreen unavailable');
      await stage.requestFullscreen();
      setFullscreen(true);
    } catch {
      // iPhone browsers may not support fullscreen for page elements; fill the browser window instead.
      stage.dataset.cssFullscreen = 'true';
      setFullscreen(true);
    }
  };

  const recent = useMemo(() => (data ? [...data.transactions].reverse().slice(0, 12) : []), [data]);
  const presentKinds = KIND_LABELS.filter((k) => (data?.byKind[k.kind] ?? 0) > 0 || k.kind === 'sealed-launch');
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q || !data) return null;
    return data.transactions.filter((t) => t.hash.includes(q) || t.from.includes(q) || t.contract.includes(q) || t.label.toLowerCase().includes(q));
  }, [query, data]);

  const toggle = (k: string) =>
    setOff((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });

  return (
    <div className="bg-paper text-ink">
      <div
        ref={stageRef}
        className={fullscreen ? 'fixed inset-0 z-[100] overflow-hidden bg-ink' : 'relative overflow-hidden border-b-2 border-ink bg-ink'}
        data-testid="orbit-stage"
      >
        <canvas
          ref={canvasRef}
          className={fullscreen ? 'block h-full w-full' : 'block h-[calc(100svh-74px)] min-h-[560px] w-full sm:min-h-[480px]'}
          aria-label="Orbit of real post-quantum transactions on BSC testnet. Drag to spin, use the buttons or pinch to zoom, tap a comet to see it."
          data-testid="canvas-orbit"
        />

        <div className="pointer-events-none absolute left-3 top-3 z-10 max-w-[calc(100%-1.5rem)] text-paper sm:left-6 sm:top-5">
          <div className="flex flex-wrap items-center gap-2 sm:gap-4">
            <h1 className="display text-3xl leading-none sm:text-5xl">PQ Orbit</h1>
            <span className="inline-flex items-center gap-2 border-2 border-ink bg-rose px-2 py-1 text-[10px] font-bold uppercase text-ink sm:px-2.5 sm:text-xs sm:tracking-wider" data-testid="badge-orbit-network">
              <span className="relative inline-flex size-2 rounded-full bg-ink" aria-hidden="true" />
              Live on BSC testnet · Mainnet coming soon
            </span>
          </div>
          <p className="mt-2 max-w-md text-xs leading-snug text-paper/85 sm:text-sm">
            BSC testnet. Every comet is a real transaction approved by a <strong>post-quantum signature</strong>.
          </p>
        </div>

        <button
          type="button"
          onClick={() => { setPanel((v) => !v); setSelected(null); }}
          aria-expanded={panel}
          aria-controls="orbit-explorer"
          className="absolute right-3 bottom-3 z-20 h-9 border-2 border-paper/70 bg-ink/85 px-3 text-xs font-bold text-paper hover:bg-paper hover:text-ink sm:bottom-auto sm:right-6 sm:top-5 sm:h-10 sm:text-sm"
          data-testid="button-orbit-panel"
        >
          {panel ? 'Close panel' : 'Explore transactions'}
        </button>

        <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex items-end gap-3 text-paper sm:bottom-6 sm:left-6">
          <div>
            <p className="display text-4xl leading-none sm:text-6xl" data-testid="text-orbit-total">{data.total}</p>
            <p className="mt-1 max-w-[9rem] text-[10px] font-bold uppercase tracking-wider text-rose sm:max-w-none sm:text-xs">post-quantum transactions</p>
          </div>
          <div className="mb-1 hidden flex-wrap gap-2 text-xs font-bold md:flex">
            <span className="border border-paper/50 px-2 py-1">BEP-736 0x71 · ML-DSA-65</span>
            <span className="mono bg-saffron px-2 py-1 text-ink">@qpagents</span>
          </div>
        </div>

        <div className="absolute bottom-14 right-3 z-10 flex flex-wrap justify-end gap-1.5 sm:bottom-6 sm:right-6">
          <button type="button" onClick={() => sceneRef.current?.zoomBy(1.2)} className="size-9 border-2 border-paper/70 bg-ink/80 text-lg font-bold text-paper hover:bg-paper hover:text-ink" aria-label="Zoom in">+</button>
          <button type="button" onClick={() => sceneRef.current?.zoomBy(0.83)} className="size-9 border-2 border-paper/70 bg-ink/80 text-lg font-bold text-paper hover:bg-paper hover:text-ink" aria-label="Zoom out">−</button>
          <button type="button" onClick={() => sceneRef.current?.resetView()} className="h-9 border-2 border-paper/70 bg-ink/80 px-2 text-xs font-bold text-paper hover:bg-paper hover:text-ink">Reset</button>
          <button type="button" onClick={() => void toggleFullscreen()} aria-pressed={fullscreen} className="h-9 border-2 border-saffron bg-ink/80 px-2.5 text-xs font-bold text-saffron hover:bg-saffron hover:text-ink" data-testid="button-orbit-fullscreen">
            {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
          </button>
        </div>

        {hover && (
          <div
            className="pointer-events-none absolute z-10 border-2 border-paper bg-ink/90 px-2 py-1 text-xs text-paper"
            style={{ left: hover.x + 14, top: hover.y + 14 }}
          >
            <span className="font-bold">{hover.tx.label}</span> · <span className="mono">{short(hover.tx.hash)}</span>
          </div>
        )}

        {selected && (              <div className="absolute inset-x-2 top-28 z-30 max-h-[calc(100%-9rem)] overflow-y-auto border-2 border-paper bg-paper p-3 text-ink shadow-lg sm:inset-x-auto sm:top-20 sm:right-6 sm:left-auto sm:w-[24rem]" data-testid="panel-orbit-detail">
                <div className="flex items-start justify-between gap-3">
                  <p className="flex items-center gap-2 font-bold">
                    <span className="inline-block size-3 border border-ink" style={{ background: KIND_COLORS[selected.kind] }} aria-hidden="true" />
                    {selected.label}
                  </p>
                  <button type="button" onClick={() => setSelected(null)} className="text-sm font-bold underline" aria-label="Close details">Close</button>
                </div>
                <p className="mt-1 text-sm">{selected.action}.</p>
                <dl className="mono mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
                  <dt className="font-bold">Tx</dt><dd className="break-all">{selected.hash}</dd>
                  <dt className="font-bold">Block</dt><dd>{selected.block.toLocaleString('en-US')}</dd>
                  <dt className="font-bold">Time</dt><dd>{when(selected.time)}</dd>
                  <dt className="font-bold">Contract</dt><dd className="break-all">{selected.contractName}</dd>
                </dl>
                <a
                  href={selected.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn mt-3 min-h-10 bg-ink px-4 text-sm text-paper hover:bg-madder"
                  data-testid="link-orbit-bscscan"
                >
                  Open on testnet BscScan
                </a>
              </div>
            )}

        <aside
          id="orbit-explorer"
          hidden={!panel}
          className="absolute inset-x-2 top-28 z-20 max-h-[calc(100%-9rem)] flex-col gap-3 overflow-y-auto sm:inset-x-auto sm:right-6 sm:top-20 sm:w-[22rem]"
          style={{ display: panel ? 'flex' : 'none' }}
          aria-label="Transaction search and filters"
        >
            <form role="search" className="border-2 border-ink bg-paper p-3" onSubmit={(e) => e.preventDefault()}>
              <label htmlFor="orbit-search" className="text-sm font-bold">Find a transaction</label>
              <input
                id="orbit-search"
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Hash, address or type"
                autoComplete="off"
                spellCheck={false}
                className="mono mt-2 h-11 w-full border-2 border-ink bg-paper px-3 text-sm"
                data-testid="input-orbit-search"
              />
              {matches && (
                <p className="mt-2 text-xs" aria-live="polite">
                  {matches.length} matching {matches.length === 1 ? 'comet stays' : 'comets stay'} bright.
                </p>
              )}
            </form>

            <div className="border-2 border-ink bg-paper p-3">
              <p className="text-sm font-bold">Types</p>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {presentKinds.map((k) => {
                  const active = !off.has(k.kind);
                  return (
                    <li key={k.kind}>
                      <button
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggle(k.kind)}
                        className={'inline-flex min-h-9 items-center gap-1.5 border-2 border-ink px-2 text-xs font-bold ' + (active ? 'bg-paper' : 'bg-paper opacity-45')}
                        data-testid={'filter-orbit-' + k.kind}
                      >
                        <span className="inline-block size-2.5 rounded-full border border-ink" style={{ background: KIND_COLORS[k.kind] }} aria-hidden="true" />
                        {k.label} · {data?.byKind[k.kind] ?? 0}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="border-2 border-ink bg-paper p-3">
              <p className="text-sm font-bold">Latest in orbit</p>
              {fresh.length > 0 && (
                <p className="mt-1 text-xs font-bold text-madder" aria-live="polite">New post-quantum transaction just arrived.</p>
              )}
              <ol className="mt-2 divide-y divide-ink/20">
                {recent.map((t) => (
                  <li key={t.hash}>
                    <button
                      type="button"
                      onClick={() => { setSelected(t); setPanel(false); }}
                      className="flex w-full items-center gap-2 py-2 text-left text-xs hover:text-madder"
                      data-testid={'row-orbit-' + t.hash.slice(2, 10)}
                    >
                      <span className="inline-block size-2.5 shrink-0 rounded-full border border-ink" style={{ background: KIND_COLORS[t.kind] }} aria-hidden="true" />
                      <span className="shrink-0 font-bold">{t.label}</span>
                      <span className="mono ml-auto min-w-0 truncate text-[10px]">{short(t.hash)}</span>
                    </button>
                  </li>
                ))}
                {!data && !error && <li className="py-2 text-xs">Reading BSC testnet…</li>}
              </ol>
            </div>
        </aside>
      </div>

      <section className="wrap py-4 sm:py-5">
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
          <p data-testid="text-orbit-caption">BSC testnet. Every comet is a real post-quantum-signed transaction.</p>
          <p className="text-ink/70">
            Drag to spin · Ctrl + scroll or pinch to zoom · tap a comet for details
            {data?.stale ? ' · showing the last successful read' : ''}
          </p>
        </div>
        {error && <p className="mt-2 border-2 border-ink bg-rose p-2 text-sm" role="status">{error}</p>}

        <p className="mt-6 max-w-3xl border-2 border-ink bg-rose p-4 text-sm leading-relaxed sm:text-base">
          Every comet is a real transaction on BNB Smart Chain testnet that was approved by a{' '}
          <strong>post-quantum signature</strong> (ML-DSA-65, checked on chain by the BEP-736 precompile). Today&apos;s
          wallets use signatures that a future quantum computer could forge. These transactions stay safe even then.
          <span className="mono ml-2 inline-block bg-saffron px-2 py-0.5 text-xs font-bold">@qpagents</span>
        </p>

        <div className="mt-8 grid gap-4 md:grid-cols-3">
          <div className="border-2 border-ink bg-paper p-4">
            <h2 className="display text-xl">What am I seeing?</h2>
            <p className="mt-2 text-sm leading-relaxed">
              Each comet is one transaction that our contracts accepted only after checking a post-quantum ML-DSA-65
              signature. Nothing is simulated: the history stays in orbit, and a new transaction arrives with a bright flash.
            </p>
          </div>
          <div className="border-2 border-ink bg-paper p-4">
            <h2 className="display text-xl">Why post-quantum?</h2>
            <p className="mt-2 text-sm leading-relaxed">
              ML-DSA-65 is a NIST standard signature designed to resist quantum computers. BNB Smart Chain testnet can
              already verify it, so vault payments, swaps, shared-wallet approvals and launches can be protected today.
            </p>
          </div>
          <div className="border-2 border-ink bg-paper p-4">
            <h2 className="display text-xl">Try it yourself</h2>
            <p className="mt-2 text-sm leading-relaxed">
              Make a post-quantum protected swap on <Link href="/fastlane" className="font-bold underline">PQ Fast Lane</Link> or
              explore <Link href="/mua" className="font-bold underline">shared wallets</Link>. Your transaction will join the orbit.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
