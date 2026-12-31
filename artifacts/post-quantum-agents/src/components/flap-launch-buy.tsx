import { useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { keystore, useKeys } from '@/lib/keys';
import { cn } from '@/lib/utils';
import {
  FLAP_DEMO_VAULT,
  FLAP_EXAMPLE_TOKEN,
  FLAP_PORTAL,
  encodeFlapLaunchBuy,
  type FlapLaunchBuyQuote,
} from '@/lib/fastlane-flap';
import {
  assertJudgeDemoPayload,
  readWalletOwnerKeys,
  signOwnFlapBuy,
  type SignedFlapPayload,
} from '@/lib/fastlane-flap-wallet';
import {
  encryptForRelayerHybrid,
  type FastLaneSubmitResponse,
  type HybridKemPublicKey,
} from '@/lib/fastlane';

import {
  createFlapReceiptCheck,
  type ReceiptCheck,
  type ReceiptCheckState,
} from '@/lib/fastlane-receipt-check';

type FlapMode = 'demo' | 'own';
interface DemoStatus {
  available: boolean;
  amountIn: string;
  remainingToday: number;
  dailyCap: number;
}
interface VaultCheck {
  matched: boolean;
  message: string;
  vaultAddress?: string;
  ownerPublicKeyHex?: string;
  balanceWei?: string;
}

const inputClass = 'mono mt-1 w-full border-2 border-ink bg-paper px-2.5 py-1.5 text-xs';
const buttonClass = 'inline-flex h-10 items-center border-2 border-ink bg-paper px-3 text-xs font-bold disabled:opacity-50';

async function readJson(res: Response, fallback: string): Promise<any> {
  let json: any;
  try { json = await res.json(); } catch { throw new Error(fallback); }
  if (!res.ok) throw new Error(typeof json?.error === 'string' ? json.error : fallback);
  return json;
}

export default function FlapLaunchBuy() {
  const { status, version, unlock } = useKeys();
  const [mode, setMode] = useState<FlapMode>('demo');
  const [demo, setDemo] = useState<DemoStatus | null>(null);
  const [token, setToken] = useState(FLAP_EXAMPLE_TOKEN);
  const [amount, setAmount] = useState('0.001');
  const [vault, setVault] = useState('');
  const [own, setOwn] = useState<VaultCheck | null>(null);
  const [quote, setQuote] = useState<FlapLaunchBuyQuote | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<string[]>([]);
  const [result, setResult] = useState<FastLaneSubmitResponse | null>(null);
  const [verified, setVerified] = useState<ReceiptCheckState>('idle');
  const receiptCheck = useRef<ReceiptCheck | null>(null);

  const resetReceiptCheck = () => {
    receiptCheck.current?.cancel();
    receiptCheck.current = null;
    setVerified('idle');
  };
  const checkId = useRef(0);

  const loadStatus = async () => {
    try {
      setDemo(await readJson(await fetch('/api/fastlane/flap-demo'), 'Could not load judge demo status.'));
    } catch {
      setDemo({ available: false, amountIn: '0.0005', remainingToday: 0, dailyCap: 35 });
    }
  };

  useEffect(() => { void loadStatus(); }, []);

  const checkOwn = async (): Promise<{ check: VaultCheck; owners: ReturnType<typeof readWalletOwnerKeys> }> => {
    const id = ++checkId.current;
    let response: VaultCheck;
    let owners: ReturnType<typeof readWalletOwnerKeys> = [];
    if (keystore.status() === 'none') {
      response = { matched: false, message: 'No /wallet keystore was found in this browser. Open /wallet to create or import one, or use Judge demo.' };
    } else if (keystore.status() !== 'unlocked') {
      response = { matched: false, message: 'Unlock your /wallet keystore to check for your own Fast Lane vault.' };
    } else {
      owners = readWalletOwnerKeys((name) => keystore.get(name));
      const entered = vault.trim();
      if (entered && !/^0x[0-9a-fA-F]{40}$/.test(entered)) {
        response = { matched: false, message: 'Enter a valid Fast Lane vault address starting with 0x.' };
      } else if (owners.length === 0) {
        response = { matched: false, message: 'Your /wallet keystore has no post-quantum owner key. Open /wallet to create one, or use Judge demo.' };
      } else {
        const addresses = entered ? [entered] : owners.flatMap((o) => (o.address ? [o.address] : []));
        response = await readJson(await fetch('/api/fastlane/flap-vault-check', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ publicKeys: owners.map((o) => o.publicKeyHex), vaultAddresses: addresses }),
        }), 'Could not check your vault.');
      }
    }
    if (id === checkId.current) setOwn(response);
    return { check: response, owners };
  };

  useEffect(() => {
    if (mode !== 'own') return;
    const timer = window.setTimeout(() => {
      void checkOwn().catch((err) => setOwn({ matched: false, message: err instanceof Error ? err.message : 'Could not check your vault.' }));
    }, 300);
    return () => { window.clearTimeout(timer); ++checkId.current; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, status, version, vault]);

  const switchMode = (next: FlapMode) => {
    if (busyRef.current) return;
    setMode(next);
    setError(null);
    setSteps([]);
    setResult(null);
    resetReceiptCheck();
    setQuote(null);
  };

  const getQuote = async (): Promise<FlapLaunchBuyQuote> => {
    const qs = new URLSearchParams({ token: token.trim(), amountIn: amount.trim(), slippageBps: '100' });
    const q = (await readJson(await fetch('/api/fastlane/flap-quote?' + qs.toString()), 'Flap quote failed')) as FlapLaunchBuyQuote;
    setQuote(q);
    return q;
  };

  const run = async (work: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try { await work(); } catch (err) {
      setError(err instanceof Error ? err.message : 'Flap launch buy failed');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const buy = () => run(async () => {
    setResult(null);
    resetReceiptCheck();
    setSteps([]);
    let payload: SignedFlapPayload;
    try {
      if (mode === 'demo') {
        setSteps(['Signing a tiny testnet buy with the server-held demo key...']);
        const signed = await readJson(await fetch('/api/fastlane/flap-demo/sign', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        }), 'Judge demo could not sign the buy.');
        payload = signed.payload as SignedFlapPayload;
        assertJudgeDemoPayload(payload, { portal: FLAP_PORTAL, vault: FLAP_DEMO_VAULT, token: FLAP_EXAMPLE_TOKEN });
        setSteps(['Signed with ML-DSA-65 by the server-held demo key.']);
      } else {
        const { check, owners } = await checkOwn();
        if (!check.matched || !check.vaultAddress) {
          setSteps([]);
          throw new Error(check.message);
        }
        const owner = owners.find((o) => o.publicKeyHex.toLowerCase() === check.ownerPublicKeyHex?.toLowerCase());
        if (!owner) throw new Error('No matching owner key is unlocked in your /wallet keystore. Nothing was sent.');
        const q = await getQuote();
        if (check.balanceWei !== undefined && BigInt(check.balanceWei) < BigInt(q.amountInWei)) {
          throw new Error('Your Fast Lane vault does not have enough tBNB for this buy. Nothing was sent.');
        }
        payload = signOwnFlapBuy({
          owner,
          vaultAddress: check.vaultAddress,
          portal: FLAP_PORTAL,
          valueWei: q.amountInWei,
          data: encodeFlapLaunchBuy({ token: q.token, inputAmountWei: q.amountInWei, minOutputAmountWei: q.amountOutMinWei }),
          nonce: BigInt(Date.now()),
          deadline: Math.floor(Date.now() / 1000) + 300,
        });
        setSteps(['Signed in your browser with your /wallet owner key (ML-DSA-65).']);
      }

      const kem = (await readJson(await fetch('/api/fastlane/kem-public-key'), 'Could not fetch the relayer encryption key.')) as HybridKemPublicKey;
      const packet = await encryptForRelayerHybrid(payload, kem);
      setSteps((s) => [...s, 'Encrypted with X25519 + ML-KEM-768 and sent to the relayer.']);
      const submitted = (await readJson(await fetch('/api/fastlane/submit-encrypted', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(packet),
      }), 'Fast Lane relayer rejected the Flap launch buy.')) as FastLaneSubmitResponse;
      if (!submitted.ok || !submitted.txHash) {
        throw new Error(submitted.error || 'The relayer did not send a transaction.');
      }
      setSteps((s) => [...s, 'Confirmed on BSC testnet after on-chain verification of the ML-DSA-65 signature (0x71).']);
      setResult(submitted);
      const check = createFlapReceiptCheck(submitted, payload.intentDigest, setVerified);
      receiptCheck.current = check;
      await check.verify();
    } finally {
      if (mode === 'demo') void loadStatus();
    }
  });

  return (
    <section id="flap-launch-buy" className="wrap py-10 sm:py-14" data-testid="section-flap-launch-buy">
      <div className="border-2 border-ink bg-paper p-5 sm:p-7">
        <p className="text-xs font-bold uppercase tracking-wide text-teal">Flap launch buy</p>
        <h2 className="display mt-1 text-2xl">Buy a Flap-launched token through Fast Lane</h2>
        <p className="mt-2 max-w-3xl text-sm text-ink/80">
          The buy goes through the official Flap Portal on BSC testnet. It is signed with ML-DSA-65 and sent encrypted with X25519 + ML-KEM-768.
          BSC testnet delivers transactions through the public mempool. Private builder routing is planned for mainnet.
        </p>

        <div role="tablist" aria-label="Flap launch buy mode" className="mt-4 inline-flex flex-wrap border-2 border-ink">
          <button type="button" role="tab" aria-selected={mode === 'demo'} disabled={busy}
            onClick={() => switchMode('demo')} data-testid="tab-flap-demo"
            className={cn('px-3 py-2 text-xs font-bold', mode === 'demo' ? 'bg-ink text-paper' : 'bg-paper text-ink')}>
            Judge demo (no wallet needed)
          </button>
          <button type="button" role="tab" aria-selected={mode === 'own'} disabled={busy}
            onClick={() => switchMode('own')} data-testid="tab-flap-own"
            className={cn('border-l-2 border-ink px-3 py-2 text-xs font-bold', mode === 'own' ? 'bg-ink text-paper' : 'bg-paper text-ink')}>
            Your own vault
          </button>
        </div>

        {mode === 'demo' ? (
          <div className="mt-4 border-2 border-teal bg-teal/5 p-3.5 text-sm" data-testid="panel-flap-demo">
            <p>
              Judge demo sends a real BSC testnet transaction using a shared demo vault. The server signs a fixed purchase of{' '}
              <strong>{demo?.amountIn ?? '0.0005'} tBNB</strong> of PSEAL, a Flap-launched test token, and the tokens go to the demo vault.
              Testnet funds have no real value. Demo purchases are rate-limited.
            </p>
            {demo && (
              <p className="mt-2 text-xs" data-testid="text-flap-demo-status">
                {demo.available
                  ? demo.remainingToday + ' of ' + demo.dailyCap + ' demo purchases remaining today.'
                  : 'Judge demo is currently unavailable on this server.'}
              </p>
            )}
            <button type="button" onClick={() => void buy()} disabled={busy || !demo?.available}
              className="mt-3 inline-flex h-11 items-center border-2 border-ink bg-gold px-4 text-sm font-bold disabled:opacity-50"
              data-testid="button-flap-demo-buy">
              {busy ? 'Running demo purchase...' : 'Run judge demo buy'}
            </button>
          </div>
        ) : (
          <div className="mt-4" data-testid="panel-flap-own">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-xs font-bold">Flap token
                <input className={inputClass} value={token} disabled={busy} onChange={(e) => { setToken(e.target.value); setQuote(null); }} data-testid="input-flap-token" />
              </label>
              <label className="text-xs font-bold">Amount (tBNB)
                <input className={inputClass} value={amount} disabled={busy} onChange={(e) => { setAmount(e.target.value); setQuote(null); }} data-testid="input-flap-amount" />
              </label>
              <label className="text-xs font-bold">Your Fast Lane vault (optional)
                <input className={inputClass} value={vault} disabled={busy} placeholder="Leave empty to check your /wallet address"
                  onChange={(e) => { setVault(e.target.value); setOwn(null); }} data-testid="input-flap-vault" />
              </label>
            </div>
            {own && <p className={cn('mt-3 text-sm', !own.matched && 'font-bold')} role="status" data-testid="text-flap-own-status">
              {own.message}{own.matched && own.vaultAddress ? ' (' + own.vaultAddress + ')' : ''}
            </p>}
            <div className="mt-4 flex flex-wrap gap-2">
              {status !== 'unlocked' && status !== 'none' && (
                <button type="button" className={buttonClass} disabled={busy} onClick={() => void unlock()}>Unlock /wallet</button>
              )}
              {status === 'none' && <Link href="/wallet" className={buttonClass}>Open /wallet</Link>}
              <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(async () => { await getQuote(); })} data-testid="button-flap-quote">
                Get Flap quote
              </button>
              <button type="button"
                className="inline-flex h-10 items-center border-2 border-ink bg-gold px-3 text-xs font-bold disabled:opacity-50"
                disabled={busy || !own?.matched} onClick={() => void buy()} data-testid="button-flap-buy">
                {busy ? 'Working...' : 'Sign with my wallet and buy'}
              </button>
            </div>
            {quote && <p className="mt-3 text-sm" data-testid="text-flap-quote">
              Quote: {quote.amountIn} tBNB to {quote.amountOut} {quote.symbol}. Minimum received {quote.amountOutMin} {quote.symbol}.
            </p>}
          </div>
        )}

        {steps.length > 0 && (
          <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm" aria-live="polite" data-testid="list-flap-steps">
            {steps.map((step, i) => <li key={i}>{step}</li>)}
          </ol>
        )}
        {error && <p className="mt-3 text-sm font-bold" role="alert" data-testid="text-flap-error">{error}</p>}
        {result?.txHash && (
          <div className="mt-3 break-all text-sm">
            <a className="underline" href={result.bscscanUrl ?? '#'} target="_blank" rel="noreferrer" data-testid="link-flap-tx">{result.txHash}</a>
            <button type="button" className="ml-3 underline" aria-busy={verified === 'verifying'}
              onClick={() => { void receiptCheck.current?.verify(); }}>
              Verify post-quantum receipt
            </button>
            {verified !== 'idle' && (
              <span className="ml-2 font-bold" role="status" data-testid="text-flap-receipt">
                {verified === 'verifying'
                  ? 'Verifying…'
                  : verified === 'verified'
                    ? 'Receipt verified in your browser'
                    : verified === 'invalid'
                      ? 'Receipt invalid'
                      : 'Could not complete verification. Please try again.'}
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
