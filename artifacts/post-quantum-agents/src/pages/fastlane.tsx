import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'wouter';
import {
  ArrowUpDown,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Wallet,
  Zap,
} from 'lucide-react';
import { Selvedge } from '@/components/shell';
import { FastLaneNymPanel } from '@/components/fastlane-nym-panel';
import { Switch } from '@/components/ui/switch';
import { keystore, useKeys } from '@/lib/keys';
import { readWalletOwnerKeys } from '@/lib/fastlane-flap-wallet';
import { useWalletConnect } from '@/lib/wallet-connect';
import { cn } from '@/lib/utils';
import FlapLaunchBuy from '@/components/flap-launch-buy';
import {
  BEP736_PRECOMPILE_0X71,
  BSC_TESTNET_CHAIN_ID,
  DEMO_SWAP_VAULT,
  FASTLANE_TOKENS,
  PANCAKE_V2_ROUTER,
  buildMetaMaskProtectRpcParams,
  buildQuoteQuery,
  type ApiFeeTier,
  computeVaultIntentDigest,
  encodeSwapExactEthForTokens,
  encryptForRelayerHybrid,
  formatTokenAmount,
  generateClientMlDsa65KeyPair,
  sha256Hex,
  shortHex,
  signDigestMlDsa65,
  verifyReceiptSignatureMlDsa65,
  type FastLaneSubmitResponse,
  type Hex,
  type HybridKemPublicKey,
  type QuoteResponse,
} from '@/lib/fastlane';

type SwapMode = 'vault' | 'standard';
type StepState = 'idle' | 'active' | 'done' | 'error';

interface PipelineSteps {
  sign: StepState;
  encrypt: StepState;
  bundle: StepState;
  receipt: StepState;
}

const INITIAL_STEPS: PipelineSteps = {
  sign: 'idle',
  encrypt: 'idle',
  bundle: 'idle',
  receipt: 'idle',
};

const SLIPPAGE_PRESETS = [
  { label: '0.5%', bps: 50 },
  { label: '1.0%', bps: 100 },
  { label: '2.0%', bps: 200 },
];

const AMOUNT_PRESETS = ['0.001', '0.005', '0.01'];

const DEFAULT_API_TIERS: readonly ApiFeeTier[] = [
  { afterMonthlyTx: 0, feePerTxUsd: '$0.02', pqaFeePerTxUsd: '$0.018' },
  { afterMonthlyTx: 100_000, feePerTxUsd: '$0.01', pqaFeePerTxUsd: '$0.009' },
  { afterMonthlyTx: 1_000_000, feePerTxUsd: '$0.005', pqaFeePerTxUsd: '$0.0045' },
];

export default function FastLanePage() {
  const { status: keystoreStatus, unlock } = useKeys();
  const { address: connectedEvmAddress } = useWalletConnect();

  const [mode, setMode] = useState<SwapMode>('vault');
  const [tokenIn, setTokenIn] = useState('tBNB');
  const [tokenOut, setTokenOut] = useState('BUSD');
  const [amountIn, setAmountIn] = useState('0.001');
  const [slippageBps, setSlippageBps] = useState(100);
  const [customSlippage, setCustomSlippage] = useState('');
  const [fastLaneEnabled, setFastLaneEnabled] = useState(true);
  const [payFeeInPqa, setPayFeeInPqa] = useState(false);
  const [apiTiers, setApiTiers] = useState<readonly ApiFeeTier[]>(DEFAULT_API_TIERS);

  useEffect(() => {
    let active = true;
    fetch('/api/fastlane/pricing?channel=api')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { apiTiers?: ApiFeeTier[] } | null) => {
        if (active && data?.apiTiers) setApiTiers(data.apiTiers);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  const [vaultAddress, setVaultAddress] = useState(DEMO_SWAP_VAULT);
  const [vaultSigner, setVaultSigner] = useState<'wallet' | 'demo'>('demo');
  const [health, setHealth] = useState<{ relayerConfigured?: boolean; demoOwnerConfigured?: boolean } | null>(null);
  const [demoStatus, setDemoStatus] = useState<{ available: boolean; note?: string; remainingToday?: number; dailyCap?: number } | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/fastlane/health').then((r) => (r.ok ? r.json() : null)).then((d) => { if (active && d) setHealth(d); }).catch(() => undefined);
    fetch('/api/fastlane/swap-demo').then((r) => (r.ok ? r.json() : null)).then((d) => { if (active && d) setDemoStatus(d); }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);

  const [steps, setSteps] = useState<PipelineSteps>(INITIAL_STEPS);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [result, setResult] = useState<FastLaneSubmitResponse | null>(null);
  const [receiptVerified, setReceiptVerified] = useState<boolean | null>(null);

  const [rpcStatus, setRpcStatus] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [devTab, setDevTab] = useState<'sdk' | 'curl'>('sdk');

  const rpcUrl = useMemo(() => {
    if (typeof window === 'undefined') return 'https://pqagents.fun/api/fastlane/rpc';
    return `${window.location.origin}/api/fastlane/rpc`;
  }, []);

  const fetchQuote = useCallback(async () => {
    const parsed = Number(amountIn);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      setQuote(null);
      setQuoteError('Enter an amount greater than 0.');
      return;
    }
    if (tokenIn === tokenOut) {
      setQuote(null);
      setQuoteError('Choose two different tokens.');
      return;
    }
    setQuoteLoading(true);
    setQuoteError(null);
    try {
      const qs = buildQuoteQuery({ tokenIn, tokenOut, amountIn, slippageBps, payFeeInPqa });
      const res = await fetch(`/api/fastlane/quote?${qs.toString()}`);
      const json = (await res.json()) as QuoteResponse & { error?: string };
      if (!res.ok) {
        throw new Error(json.error || 'Could not fetch PancakeSwap V2 testnet quote');
      }
      setQuote(json);
    } catch (err) {
      setQuote(null);
      setQuoteError(err instanceof Error ? err.message : 'Quote unavailable');
    } finally {
      setQuoteLoading(false);
    }
  }, [tokenIn, tokenOut, amountIn, slippageBps, payFeeInPqa]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchQuote();
    }, 250);
    return () => window.clearTimeout(timer);
  }, [fetchQuote]);

  const flipTokens = () => {
    setTokenIn(tokenOut);
    setTokenOut(tokenIn);
  };

  const applyCustomSlippage = (val: string) => {
    setCustomSlippage(val);
    const num = Number(val);
    if (Number.isFinite(num) && num >= 0.1 && num <= 50) {
      setSlippageBps(Math.round(num * 100));
    }
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      setCopiedId(null);
    }
  };

  const handleAddProtectRpc = async () => {
    setRpcStatus(null);
    const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
    if (!eth) {
      setRpcStatus('No browser wallet detected. Copy the RPC URL below and add Chain ID 97 in MetaMask manually.');
      return;
    }
    try {
      const params = buildMetaMaskProtectRpcParams(window.location.origin);
      await eth.request({
        method: 'wallet_addEthereumChain',
        params: [params],
      });
      setRpcStatus('PQ Protect RPC (BSC Testnet, Chain ID 97) added to your wallet.');
    } catch (err) {
      setRpcStatus(
        err instanceof Error ? err.message : 'Wallet request was cancelled or rejected.',
      );
    }
  };

  const handleExecuteSwap = async () => {
    if (!quote) return;
    setSubmitting(true);
    setSubmitError(null);
    setResult(null);
    setReceiptVerified(null);
    setSteps({ sign: 'active', encrypt: 'idle', bundle: 'idle', receipt: 'idle' });

    try {
      const deadline = Math.floor(Date.now() / 1000) + 900;
      const nonce = BigInt(Date.now());
      const recipient = connectedEvmAddress || vaultAddress;
      const useVault = mode === 'vault' && quote.tokenIn.isNative;
      const useDemo = useVault && vaultSigner === 'demo';

      let intentDigest: Hex;
      let payload: Record<string, unknown>;

      if (useDemo) {
        const signed = await fetch('/api/fastlane/swap-demo/sign', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: '{}',
        });
        const signedJson = await signed.json();
        if (!signed.ok) throw new Error(signedJson?.error || 'The demo swap is not available on this server. Nothing was sent.');
        payload = signedJson.payload as Record<string, unknown>;
        intentDigest = signedJson.payload.intentDigest as Hex;
      } else if (useVault) {
        if (keystore.status() === 'none') throw new Error('No /wallet keystore was found in this browser. Open /wallet to create one, or choose the demo swap. Nothing was sent.');
        if (keystore.status() !== 'unlocked') throw new Error('Unlock your /wallet keystore to sign with your own vault key, or choose the demo swap. Nothing was sent.');
        const owners = readWalletOwnerKeys((name) => keystore.get(name));
        if (owners.length === 0) throw new Error('Your /wallet keystore has no post-quantum owner key. Nothing was sent.');
        const checkRes = await fetch('/api/fastlane/vault-check', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ publicKeys: owners.map((o) => o.publicKeyHex), vaultAddresses: [vaultAddress] }),
        });
        const check = await checkRes.json();
        if (!checkRes.ok || !check?.matched) throw new Error(check?.message || check?.error || 'Your /wallet key does not own this vault. Nothing was sent.');
        const owner = owners.find((o) => o.publicKeyHex.toLowerCase() === String(check.ownerPublicKeyHex).toLowerCase());
        if (!owner) throw new Error('No matching owner key is unlocked in your /wallet keystore. Nothing was sent.');
        const calldata = encodeSwapExactEthForTokens({
          amountOutMinWei: quote.amountOutMinWei,
          path: quote.path,
          recipient,
          deadline,
        });
        intentDigest = computeVaultIntentDigest({
          chainId: BSC_TESTNET_CHAIN_ID,
          vaultAddress,
          nonce,
          target: PANCAKE_V2_ROUTER,
          valueWei: BigInt(quote.amountInWei),
          data: calldata,
          deadline: BigInt(deadline),
        });
        const pqSignatureHex = signDigestMlDsa65(intentDigest, owner.secretKey);
        payload = {
          mode: 'vault_swap',
          fastLaneEnabled,
          vaultAddress,
          nonce: nonce.toString(),
          target: PANCAKE_V2_ROUTER,
          valueWei: quote.amountInWei,
          data: calldata,
          deadline,
          intentDigest,
          pqPublicKeyHex: owner.publicKeyHex,
          pqSignatureHex,
          tokenInSymbol: quote.tokenIn.symbol,
          tokenOutSymbol: quote.tokenOut.symbol,
          amountIn: quote.amountIn,
          amountOutMin: quote.amountOutMin,
          recipient,
        };
      } else {
        // Standard preview: an ephemeral key signs a preview intent only. Nothing is sent on-chain.
        const pqKey = generateClientMlDsa65KeyPair();
        intentDigest = sha256Hex(
          JSON.stringify({
            chainId: BSC_TESTNET_CHAIN_ID,
            mode,
            tokenIn: quote.tokenIn.symbol,
            tokenOut: quote.tokenOut.symbol,
            amountInWei: quote.amountInWei,
            amountOutMinWei: quote.amountOutMinWei,
            deadline,
            nonce: nonce.toString(),
          }),
        );
        const pqSignatureHex = signDigestMlDsa65(intentDigest, pqKey.secretKey);
        payload = {
          mode: 'intent_preview',
          fastLaneEnabled,
          intentDigest,
          pqPublicKeyHex: pqKey.publicKeyHex,
          pqSignatureHex,
          tokenInSymbol: quote.tokenIn.symbol,
          tokenOutSymbol: quote.tokenOut.symbol,
          amountIn: quote.amountIn,
          amountOutMin: quote.amountOutMin,
          recipient,
        };
      }

      setSteps({ sign: 'done', encrypt: 'active', bundle: 'idle', receipt: 'idle' });

      let submitRes: Response;
      if (fastLaneEnabled || useDemo) {
        const kemRes = await fetch('/api/fastlane/kem-public-key');
        if (!kemRes.ok) throw new Error('Could not fetch relayer ML-KEM-768 public key');
        const kemPub = (await kemRes.json()) as HybridKemPublicKey;
        const encryptedPacket = await encryptForRelayerHybrid(payload, kemPub);

        setSteps({ sign: 'done', encrypt: 'done', bundle: 'active', receipt: 'idle' });

        submitRes = await fetch('/api/fastlane/submit-encrypted', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(encryptedPacket),
        });
      } else {
        setSteps({ sign: 'done', encrypt: 'done', bundle: 'active', receipt: 'idle' });
        submitRes = await fetch('/api/fastlane/submit', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
      }

      const submitJson = (await submitRes.json()) as FastLaneSubmitResponse;
      if (!submitRes.ok || !submitJson.ok) {
        throw new Error(submitJson.error || 'Fast Lane relayer rejected the swap');
      }

      setSteps({ sign: 'done', encrypt: 'done', bundle: 'done', receipt: 'done' });
      setResult(submitJson);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Swap failed');
      setSteps((prev) => ({
        sign: prev.sign === 'active' ? 'error' : prev.sign,
        encrypt: prev.encrypt === 'active' ? 'error' : prev.encrypt,
        bundle: prev.bundle === 'active' ? 'error' : prev.bundle,
        receipt: prev.receipt === 'active' ? 'error' : prev.receipt,
      }));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyReceipt = () => {
    if (!result?.receipt) return;
    setReceiptVerified(verifyReceiptSignatureMlDsa65(result.receipt));
  };

  const sdkSnippet = `// Fast Lane REST API example (plain fetch). These helpers are part of the Fast Lane page,
// not exports of @qpagents/sdk. @qpagents/sdk does export signMlDsa65 for ML-DSA-65 signing.

// 1. Fetch live PancakeSwap V2 quote and estimated API fee (month-to-date volume)
// API fee: $0.02/tx base; $0.01/tx above 100,000 tx/month; $0.005/tx above 1,000,000 tx/month.
const quote = await fetch('/api/fastlane/quote?tokenIn=tBNB&tokenOut=BUSD&amountIn=0.005&channel=api&monthlyTxCount=0&payFeeInPqa=true').then(r => r.json());

// 2. Fetch relayer hybrid X25519 + ML-KEM-768 public key
const kemPub = await fetch('/api/fastlane/kem-public-key').then(r => r.json());

// 3. Sign swap intent with ML-DSA-65 & encrypt against Harvest-Now-Decrypt-Later
const packet = await encryptForRelayerHybrid({
  mode: 'vault_swap',
  vaultAddress: '${DEMO_SWAP_VAULT}',
  pqPublicKeyHex,
  pqSignatureHex: signDigestMlDsa65(intentDigest, secretKey),
  ...swapParams,
}, kemPub);

// 4. Submit to PQ Fast Lane relayer and get an ML-DSA-65 signed delivery receipt
const { receipt, txHash } = await fetch('/api/fastlane/submit-encrypted', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(packet),
}).then(r => r.json());`;

  const curlSnippet = `# 1. Live PancakeSwap V2 Testnet quote
curl -s "${rpcUrl.replace('/rpc', '/quote')}?tokenIn=tBNB&tokenOut=BUSD&amountIn=0.001" | jq

# API pricing estimate: pass your monthly volume. Set payFeeInPqa=true for 10% off.
curl -s "${rpcUrl.replace('/rpc', '/pricing')}?channel=api&monthlyTxCount=100000&payFeeInPqa=true" | jq

# 2. Fetch relayer hybrid X25519 + ML-KEM-768 transport key
curl -s "${rpcUrl.replace('/rpc', '/kem-public-key')}" | jq

# 3. Verify any issued PQ delivery receipt by ID
curl -s "${rpcUrl.replace('/rpc', '/receipt')}/<receiptId>" | jq`;

  const pipelineItems: { key: keyof PipelineSteps; title: string; detail: string }[] = [
    {
      key: 'sign',
      title: '1. ML-DSA-65 Sign',
      detail: 'Authorize the swap intent with NIST FIPS 204 post-quantum signature (0x71 compatible).',
    },
    {
      key: 'encrypt',
      title: '2. ML-KEM-768 Encrypt',
      detail: fastLaneEnabled
        ? 'Wrap payload in hybrid X25519 + ML-KEM-768 + AES-256-GCM before it leaves your browser.'
        : 'Fast Lane encryption toggled off (plain relayer submission).',
    },
    {
      key: 'bundle',
      title: '3. Private Builder Fan-Out',
      detail: 'Route to 48 Club, BlockRazor, bloXroute & NodeReal (dry-run on testnet; private on mainnet).',
    },
    {
      key: 'receipt',
      title: '4. Included & PQ Receipt',
      detail: 'Receive a cryptographic ML-DSA-65 delivery receipt you can verify locally.',
    },
  ];

  return (
    <div className="bg-paper text-ink">
      {/* Hero */}
      <section className="bg-rose border-b-2 border-ink">
        <div className="wrap py-10 sm:py-14">
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold uppercase tracking-wider">
            <span className="inline-flex items-center gap-1.5 border-2 border-ink bg-ink px-2.5 py-1 text-paper">
              <Zap className="size-3.5 text-gold" aria-hidden="true" />
              BSC Testnet Staging
            </span>
            <span className="inline-flex items-center gap-1.5 border-2 border-ink bg-paper px-2.5 py-1 text-ink">
              <Shield className="size-3.5 text-teal" aria-hidden="true" />
              BEP-736 0x71 · ML-DSA-65 + ML-KEM-768
            </span>
            <span className="mono border-2 border-ink bg-gold px-2.5 py-1 text-ink">
              @qpagents
            </span>
          </div>

          <h1 className="display mt-5 max-w-3xl text-4xl leading-[1.02] sm:text-5xl lg:text-6xl">
            PQ Fast Lane Swap
          </h1>
          <p className="mt-4 max-w-2xl text-base leading-relaxed sm:text-lg">
            <strong>Faster. Private. Post-quantum.</strong> You send a normal swap on BNB Chain.
            We fast-track it straight to BSC block builders and wrap your funds in NIST ML-DSA-65
            post-quantum protection automatically.
          </p>

          <div
            role="note"
            className="mt-6 flex flex-wrap items-start gap-3 border-2 border-ink bg-paper p-3.5 text-sm"
            data-testid="banner-testnet-notice"
          >
            <Sparkles className="mt-0.5 size-4 shrink-0 text-madder" aria-hidden="true" />
            <p className="leading-snug">
              <strong>Testnet staging notice:</strong> Private BSC block builders (48 Club, BlockRazor,
              bloXroute) operate on mainnet only. On BSC Testnet, Fast Lane runs builder fan-out in
              dry-run mode and falls back to the public testnet mempool while executing real{' '}
              <span className="mono font-bold">0x71</span> ML-DSA-65 verification.
            </p>
          </div>
        </div>
      </section>

      {/* Main Swap + Pipeline Workspace */}
      <section className="wrap py-10 sm:py-14">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Swap Console */}
          <div className="min-w-0 lg:col-span-7">
            <div className="border-2 border-ink bg-paper p-5 sm:p-7">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink/15 pb-4">
                <div>
                  <h2 className="display text-2xl">Swap via PancakeSwap V2</h2>
                  <p className="mt-0.5 text-xs text-ink/75">
                    Live BSC Testnet liquidity · Router{' '}
                    <span className="mono">{shortHex(PANCAKE_V2_ROUTER, 8, 6)}</span>
                  </p>
                </div>
                <div
                  role="tablist"
                  aria-label="Swap security mode"
                  className="inline-flex border-2 border-ink"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'vault'}
                    onClick={() => setMode('vault')}
                    data-testid="button-mode-vault"
                    className={cn(
                      'inline-flex h-10 items-center gap-1.5 px-3 text-xs font-bold transition-colors',
                      mode === 'vault' ? 'bg-ink text-paper' : 'bg-paper text-ink hover:bg-ink/10',
                    )}
                  >
                    <ShieldCheck className="size-3.5" aria-hidden="true" />
                    PQ Vault Mode
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'standard'}
                    onClick={() => setMode('standard')}
                    data-testid="button-mode-standard"
                    className={cn(
                      'inline-flex h-10 items-center gap-1.5 border-l-2 border-ink px-3 text-xs font-bold transition-colors',
                      mode === 'standard' ? 'bg-ink text-paper' : 'bg-paper text-ink hover:bg-ink/10',
                    )}
                  >
                    <Wallet className="size-3.5" aria-hidden="true" />
                    Standard Wallet
                  </button>
                </div>
              </div>

              {mode === 'vault' && (
                <div className="mt-4 border-2 border-teal bg-teal/5 p-3.5 text-xs sm:text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-teal">
                      <Lock className="size-4" aria-hidden="true" />
                      PQ Vault Protection (on-chain 0x71 ML-DSA-65)
                    </span>
                    <span className="mono text-xs text-ink/75">
                      Keystore: <strong>{keystoreStatus}</strong>
                    </span>
                  </div>
                  <p className="mt-1.5 leading-snug text-ink/85">
                    Funds stay locked in <span className="mono font-bold">PQFastLaneVault</span> and
                    move only with an ML-DSA-65 signature verified by BNB Chain precompile{' '}
                    <span className="mono font-bold">0x71</span>. The gas-paying relayer cannot alter
                    the swap target or touch funds.
                  </p>
                  <fieldset className="mt-3">
                    <legend className="text-xs font-bold">Who signs this vault swap?</legend>
                    <div className="mt-1.5 flex flex-wrap gap-2" role="radiogroup" aria-label="Vault signer">
                      <button type="button" role="radio" aria-checked={vaultSigner === 'demo'} onClick={() => setVaultSigner('demo')}
                        data-testid="button-signer-demo"
                        className={cn('inline-flex h-8 items-center border-2 border-ink px-2.5 text-xs font-bold', vaultSigner === 'demo' ? 'bg-ink text-paper' : 'bg-paper text-ink')}>
                        Demo swap (server-held demo key)
                      </button>
                      <button type="button" role="radio" aria-checked={vaultSigner === 'wallet'} onClick={() => setVaultSigner('wallet')}
                        data-testid="button-signer-wallet"
                        className={cn('inline-flex h-8 items-center border-2 border-ink px-2.5 text-xs font-bold', vaultSigner === 'wallet' ? 'bg-ink text-paper' : 'bg-paper text-ink')}>
                        My /wallet key
                      </button>
                    </div>
                    <p className="mt-1.5 leading-snug text-ink/85" data-testid="text-vault-signer-note">
                      {vaultSigner === 'demo'
                        ? 'The server signs a fixed 0.001 tBNB to BUSD swap from the demo vault with its guarded demo owner key. Your amount and token choices are not used.'
                        : 'Your browser signs with the post-quantum key in your /wallet keystore. It only works if that key owns the vault entered below.'}
                    </p>
                    {vaultSigner === 'demo' && demoStatus && !demoStatus.available && (
                      <p role="status" className="mt-1.5 border-2 border-gold bg-gold/15 p-2 font-bold" data-testid="text-demo-unavailable">
                        {demoStatus.note || 'Demo swap is in dry-run mode on this server. Nothing will be sent on-chain.'}
                      </p>
                    )}
                    {health && health.relayerConfigured === false && (
                      <p role="status" className="mt-1.5 border-2 border-gold bg-gold/15 p-2 font-bold" data-testid="text-relayer-dry-run">
                        Dry-run mode: this server has no relayer key, so vault swaps are verified and simulated but not sent on-chain.
                      </p>
                    )}
                  </fieldset>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <label htmlFor="vault-addr" className="text-xs font-bold">
                      Vault:
                    </label>
                    <input
                      id="vault-addr"
                      type="text"
                      value={vaultAddress}
                      onChange={(e) => setVaultAddress(e.target.value)}
                      className="mono w-full min-w-0 flex-1 border-2 border-ink bg-paper px-2.5 py-1.5 text-xs"
                      data-testid="input-vault-address"
                    />
                    {keystoreStatus === 'locked' && (
                      <button
                        type="button"
                        onClick={() => void unlock()}
                        className="inline-flex h-8 items-center gap-1 border-2 border-ink bg-gold px-2.5 text-xs font-bold"
                      >
                        <KeyRound className="size-3.5" aria-hidden="true" />
                        Unlock /wallet
                      </button>
                    )}
                    {keystoreStatus === 'none' && (
                      <Link
                        href="/wallet"
                        className="inline-flex h-8 items-center gap-1 border-2 border-ink bg-paper px-2.5 text-xs font-bold hover:bg-ink hover:text-paper"
                      >
                        Open /wallet
                      </Link>
                    )}
                  </div>
                </div>
              )}

              {/* Token In */}
              <div className="mt-5 border-2 border-ink bg-rose/20 p-4">
                <div className="flex items-center justify-between gap-2 text-xs font-bold">
                  <label htmlFor="amount-in">You pay</label>
                  <div className="flex items-center gap-1.5">
                    {AMOUNT_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setAmountIn(preset)}
                        className={cn(
                          'mono border border-ink px-2 py-0.5 text-[11px] font-bold transition-colors',
                          amountIn === preset ? 'bg-ink text-paper' : 'bg-paper hover:bg-ink/10',
                        )}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="mt-2.5 flex items-center gap-3">
                  <input
                    id="amount-in"
                    type="number"
                    min="0"
                    step="any"
                    value={amountIn}
                    onChange={(e) => setAmountIn(e.target.value)}
                    placeholder="0.001"
                    data-testid="input-amount-in"
                    className="mono min-w-0 flex-1 border-2 border-ink bg-paper px-3 py-2.5 text-xl font-bold focus:outline-none focus:ring-2 focus:ring-madder"
                  />
                  <select
                    aria-label="Token to sell"
                    value={tokenIn}
                    onChange={(e) => setTokenIn(e.target.value)}
                    data-testid="select-token-in"
                    className="h-12 shrink-0 border-2 border-ink bg-paper px-3 text-sm font-bold"
                  >
                    {FASTLANE_TOKENS.map((tok) => (
                      <option key={tok.symbol} value={tok.symbol}>
                        {tok.symbol}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Flip Button */}
              <div className="relative z-10 -my-3 flex justify-center">
                <button
                  type="button"
                  onClick={flipTokens}
                  aria-label="Flip token pair"
                  data-testid="button-flip-tokens"
                  className="inline-flex size-10 items-center justify-center border-2 border-ink bg-gold text-ink transition-transform hover:rotate-180"
                >
                  <ArrowUpDown className="size-4" aria-hidden="true" />
                </button>
              </div>

              {/* Token Out */}
              <div className="border-2 border-ink bg-paper p-4">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span>You receive (live quote)</span>
                  <button
                    type="button"
                    onClick={() => void fetchQuote()}
                    className="inline-flex items-center gap-1 text-teal hover:underline"
                    data-testid="button-refresh-quote"
                  >
                    <RefreshCw className={cn('size-3.5', quoteLoading && 'animate-spin')} aria-hidden="true" />
                    Refresh
                  </button>
                </div>
                <div className="mt-2.5 flex items-center gap-3">
                  <div
                    className="mono min-w-0 flex-1 truncate border-2 border-ink/40 bg-rose/10 px-3 py-2.5 text-xl font-bold"
                    data-testid="text-quote-out"
                  >
                    {quoteLoading ? 'Quoting…' : quote ? formatTokenAmount(quote.amountOut, 6) : '—'}
                  </div>
                  <select
                    aria-label="Token to buy"
                    value={tokenOut}
                    onChange={(e) => setTokenOut(e.target.value)}
                    data-testid="select-token-out"
                    className="h-12 shrink-0 border-2 border-ink bg-paper px-3 text-sm font-bold"
                  >
                    {FASTLANE_TOKENS.map((tok) => (
                      <option key={tok.symbol} value={tok.symbol}>
                        {tok.symbol}
                      </option>
                    ))}
                  </select>
                </div>
                {quoteError && (
                  <p role="alert" className="mt-2 text-xs font-bold text-madder">
                    {quoteError}
                  </p>
                )}
              </div>

              {/* Slippage + Fast Lane Toggle */}
              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <div className="border-2 border-ink/30 p-3">
                  <span className="block text-xs font-bold">Max slippage</span>
                  <div className="mt-2 flex items-center gap-1.5">
                    {SLIPPAGE_PRESETS.map((p) => (
                      <button
                        key={p.bps}
                        type="button"
                        onClick={() => {
                          setSlippageBps(p.bps);
                          setCustomSlippage('');
                        }}
                        className={cn(
                          'mono h-8 border border-ink px-2 text-xs font-bold',
                          slippageBps === p.bps && !customSlippage
                            ? 'bg-ink text-paper'
                            : 'bg-paper hover:bg-ink/10',
                        )}
                      >
                        {p.label}
                      </button>
                    ))}
                    <input
                      type="number"
                      min="0.1"
                      max="50"
                      step="0.1"
                      value={customSlippage}
                      onChange={(e) => applyCustomSlippage(e.target.value)}
                      placeholder="%"
                      aria-label="Custom slippage percentage"
                      className="mono h-8 w-16 border border-ink bg-paper px-2 text-xs font-bold"
                    />
                  </div>
                </div>

                <div className="border-2 border-ink bg-rose/30 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="fastlane-toggle" className="text-xs font-bold">
                      Send via Fast Lane
                    </label>
                    <Switch
                      id="fastlane-toggle"
                      checked={fastLaneEnabled}
                      onCheckedChange={setFastLaneEnabled}
                      data-testid="switch-fastlane"
                    />
                  </div>
                  <p className="mt-1.5 text-[11px] leading-snug text-ink/85">
                    {fastLaneEnabled
                      ? 'Encrypted with X25519 + ML-KEM-768 and routed via private builder bundles + PQ receipt.'
                      : 'Direct submission without hybrid ML-KEM-768 transport encryption.'}
                  </p>
                </div>
              </div>

              {/* Quote Breakdown */}
              {quote && (
                <dl
                  className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2 border-2 border-ink/25 bg-paper p-3.5 text-xs"
                  data-testid="panel-quote-details"
                >
                  <dt className="text-ink/70">Rate</dt>
                  <dd className="mono text-right font-bold">
                    1 {quote.tokenIn.symbol} ≈ {quote.rate} {quote.tokenOut.symbol}
                  </dd>
                  <dt className="text-ink/70">Min received ({(quote.slippageBps / 100).toFixed(1)}%)</dt>
                  <dd className="mono text-right font-bold">
                    {formatTokenAmount(quote.amountOutMin, 6)} {quote.tokenOut.symbol}
                  </dd>
                  <dt className="text-ink/70">PancakeSwap route</dt>
                  <dd className="mono text-right font-bold">{quote.pathSymbols.join(' → ')}</dd>
                  <dt className="text-ink/70">On-chain 0x71 PQ verify cost</dt>
                  <dd className="mono text-right font-bold text-teal">
                    {quote.estimatedPqCostUsd} (~465k gas @ 0.05 gwei)
                  </dd>
                  <dt className="text-ink/70">Fast Lane service fee</dt>
                  <dd className="mono text-right font-bold">
                    Flat {quote.feeModel.relayerFeeUsd} / tx{quote.feeModel.payFeeInPqa ? ' in $PQA' : ''}
                  </dd>
                </dl>
              )}

              {!quote && (
                <p className="mt-5 text-xs font-bold">
                  Fast Lane service fee: flat {payFeeInPqa ? '$0.018 per tx in $PQA' : '$0.02 per tx'}
                </p>
              )}
              <div className="mt-3 border-2 border-ink/25 p-3.5 text-xs">
                <label className="flex min-h-8 cursor-pointer items-center gap-2 text-sm font-bold">
                  <input
                    type="checkbox"
                    checked={payFeeInPqa}
                    onChange={(e) => setPayFeeInPqa(e.target.checked)}
                    className="size-4 accent-[#0D6361]"
                    data-testid="checkbox-pay-fee-pqa"
                  />
                  Pay fee in $PQA (−10%)
                </label>
                <p className="mt-1 leading-relaxed text-ink/80" aria-live="polite">
                  {payFeeInPqa
                    ? '$0.018 total: $0.010 buyback & burn + $0.006 infrastructure + $0.002 treasury, rewards and partners.'
                    : '$0.02 total: 50% $PQA buyback & burn ($0.010), 30% infrastructure ($0.006), 20% treasury, rewards and partners ($0.004).'}
                </p>
                <p className="mt-1 text-ink/70">
                  Preview of mainnet pricing. No Fast Lane service fee is collected on this testnet.
                </p>
              </div>

              {/* Submit Button */}
              <button
                type="button"
                disabled={submitting || !quote || (mode === 'vault' && vaultSigner === 'demo' && Boolean(quote?.tokenIn.isNative) && demoStatus !== null && !demoStatus.available)}
                onClick={() => void handleExecuteSwap()}
                data-testid="button-execute-swap"
                className="mt-6 flex h-14 w-full items-center justify-center gap-2 border-2 border-ink bg-madder px-6 text-base font-bold text-paper transition-colors hover:bg-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Zap className="size-5" aria-hidden="true" />
                {submitting
                  ? 'Signing & Routing via PQ Fast Lane…'
                  : fastLaneEnabled
                    ? mode === 'vault' && vaultSigner === 'demo' && quote?.tokenIn.isNative
                      ? 'Run demo vault swap (0.001 tBNB)'
                      : 'Swap via PQ Fast Lane'
                    : 'Submit Swap'}
              </button>

              {submitError && (
                <p role="alert" className="mt-3 border-2 border-madder bg-madder/10 p-3 text-xs font-bold text-madder">
                  {submitError}
                </p>
              )}
            </div>
          </div>

          {/* Right Column: Progress Pipeline & PQ-Signed Receipt */}
          <div className="min-w-0 space-y-6 lg:col-span-5">
            <div className="border-2 border-ink bg-paper p-5">
              <h2 className="display text-xl">Post-Quantum Execution Pipeline</h2>
              <p className="mt-1 text-xs text-ink/75">
                Every Fast Lane swap is authorized with ML-DSA-65 and encrypted in transit against
                Harvest-Now-Decrypt-Later interception.
              </p>

              <ol className="mt-4 space-y-3" data-testid="list-pipeline-steps">
                {pipelineItems.map((item) => {
                  const st = steps[item.key];
                  return (
                    <li
                      key={item.key}
                      className={cn(
                        'flex items-start gap-3 border-2 p-3 transition-colors',
                        st === 'done'
                          ? 'border-teal bg-teal/10'
                          : st === 'active'
                            ? 'border-madder bg-gold/25'
                            : st === 'error'
                              ? 'border-madder bg-madder/10'
                              : 'border-ink/20 bg-paper',
                      )}
                    >
                      <span
                        className={cn(
                          'mt-0.5 inline-flex size-6 shrink-0 items-center justify-center border-2 text-xs font-bold',
                          st === 'done'
                            ? 'border-teal bg-teal text-paper'
                            : st === 'active'
                              ? 'border-madder bg-madder text-paper'
                              : 'border-ink/40 bg-paper text-ink',
                        )}
                      >
                        {st === 'done' ? <Check className="size-3.5" /> : item.title.charAt(0)}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-bold">{item.title}</p>
                        <p className="mt-0.5 text-xs leading-snug text-ink/80">{item.detail}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </div>

            <div className="border-2 border-ink bg-paper p-5" data-testid="panel-pq-receipt">
              <div className="flex items-center justify-between gap-2">
                <h2 className="display text-xl">PQ Delivery Receipt</h2>
                <span className="mono border border-ink bg-gold px-2 py-0.5 text-[11px] font-bold">
                  ML-DSA-65
                </span>
              </div>

              {!result ? (
                <p className="mt-3 text-xs leading-relaxed text-ink/75">
                  Run a swap to receive a relayer-signed NIST ML-DSA-65 delivery receipt. You can
                  cryptographically verify the receipt signature directly in your browser.
                </p>
              ) : (
                <div className="mt-3 space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-2 border-2 border-ink/20 bg-rose/15 p-3">
                    <span className="text-ink/70">Status</span>
                    <span className="mono text-right font-bold text-teal">{result.status}</span>
                    <span className="text-ink/70">Receipt ID</span>
                    <span className="mono text-right font-bold">{shortHex(result.receiptId, 10, 6)}</span>
                    <span className="text-ink/70">Intent Digest</span>
                    <span className="mono text-right font-bold">
                      {shortHex(result.receipt.payload.intentDigest, 10, 6)}
                    </span>
                    <span className="text-ink/70">Hybrid PQ Transport</span>
                    <span className="mono text-right font-bold">
                      {result.decryptedViaHybridPq
                        ? `Yes (${result.transportDecryptMs ?? '<1'} ms)`
                        : 'Off'}
                    </span>
                    <span className="text-ink/70">ML-DSA-65 Verified</span>
                    <span className="mono text-right font-bold text-teal">
                      {result.pqVerifiedOffChain ? 'Valid (FIPS 204)' : 'N/A'}
                    </span>
                  </div>

                  {result.txHash && (
                    <a
                      href={result.bscscanUrl ?? `https://testnet.bscscan.com/tx/${result.txHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center justify-between border-2 border-teal bg-teal/10 px-3 py-2 font-bold text-teal hover:bg-teal hover:text-paper"
                    >
                      <span className="mono">Tx: {shortHex(result.txHash, 12, 8)}</span>
                      <ExternalLink className="size-4" aria-hidden="true" />
                    </a>
                  )}

                  <div>
                    <p className="font-bold">Builder Fan-Out (Testnet Dry-Run)</p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {result.builders.map((b) => (
                        <span
                          key={b.builder}
                          className="mono border border-ink bg-paper px-2 py-0.5 text-[11px] font-bold"
                        >
                          {b.label} ✓
                        </span>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={handleVerifyReceipt}
                    data-testid="button-verify-receipt"
                    className="flex h-11 w-full items-center justify-center gap-2 border-2 border-ink bg-ink px-4 text-xs font-bold text-paper transition-colors hover:bg-teal"
                  >
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                    Verify Receipt Signature in Browser
                  </button>

                  {receiptVerified !== null && (
                    <div
                      role="status"
                      data-testid="status-receipt-verified"
                      className={cn(
                        'border-2 p-2.5 text-xs font-bold',
                        receiptVerified
                          ? 'border-teal bg-teal/15 text-teal'
                          : 'border-madder bg-madder/15 text-madder',
                      )}
                    >
                      {receiptVerified
                        ? 'Verified: Relayer ML-DSA-65 signature (3,309 bytes) matches receipt digest and relayer public key.'
                        : 'Verification failed: Receipt signature does not match.'}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <Selvedge from="#FAF0F2" to="#F4AEBE" thread="#0D6361" />

      <FlapLaunchBuy />

      {/* MetaMask PQ Protect RPC Section */}
      <section className="bg-rose border-b-2 border-ink">
        <div className="wrap py-12 sm:py-16">
          <div className="grid items-center gap-8 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-7">
              <span className="mono inline-block border-2 border-ink bg-paper px-2.5 py-1 text-xs font-bold uppercase">
                One-Click MetaMask Protection
              </span>
              <h2 className="display mt-3 text-3xl sm:text-4xl">
                Add PQ Protect RPC to MetaMask
              </h2>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed sm:text-base">
                Want private, faster routing on every dApp you use? Add our staging RPC endpoint to
                MetaMask. It intercepts <span className="mono font-bold">eth_sendRawTransaction</span>{' '}
                and sends it through PQ Fast Lane while forwarding normal read calls to BSC Testnet.
              </p>
              <div className="mt-4 border-2 border-ink bg-paper p-3.5 text-xs sm:text-sm">
                <strong>Honest security scope:</strong> MetaMask RPC mode gives you{' '}
                <strong>speed + sandwich-bot protection</strong> on every swap. Because MetaMask
                cannot natively sign NIST ML-DSA-65, <strong>full post-quantum fund protection</strong>{' '}
                requires holding funds in a <span className="mono font-bold">PQFastLaneVault</span>{' '}
                verified at <span className="mono font-bold">0x71</span>.
              </div>
            </div>

            <div className="min-w-0 lg:col-span-5">
              <div className="border-2 border-ink bg-paper p-5">
                <p className="text-xs font-bold uppercase tracking-wider text-ink/70">
                  Staging RPC Endpoint (Chain ID 97)
                </p>
                <div className="mt-2 flex items-center gap-2 border-2 border-ink bg-rose/20 p-2.5">
                  <code className="mono min-w-0 flex-1 truncate text-xs font-bold">{rpcUrl}</code>
                  <button
                    type="button"
                    onClick={() => void copyText('rpc', rpcUrl)}
                    className="inline-flex h-8 shrink-0 items-center gap-1 border border-ink bg-paper px-2.5 text-xs font-bold hover:bg-ink hover:text-paper"
                    data-testid="button-copy-rpc"
                  >
                    {copiedId === 'rpc' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    {copiedId === 'rpc' ? 'Copied' : 'Copy'}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => void handleAddProtectRpc()}
                  data-testid="button-add-metamask-rpc"
                  className="mt-4 flex h-12 w-full items-center justify-center gap-2 border-2 border-ink bg-ink px-4 text-sm font-bold text-paper transition-colors hover:bg-madder"
                >
                  <Wallet className="size-4" aria-hidden="true" />
                  Add PQ Protect RPC to MetaMask
                </button>

                {rpcStatus && (
                  <p role="status" className="mt-3 text-xs font-bold text-teal">
                    {rpcStatus}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Private over Nym */}
      <FastLaneNymPanel />

      {/* Verified Testnet Contracts & Developer Quickstart */}
      <section id="pricing" className="wrap pt-12 sm:pt-16" aria-labelledby="pricing-heading" data-testid="section-pricing">
        <div className="border-2 border-ink bg-paper p-5 sm:p-6">
          <h2 id="pricing-heading" className="display text-2xl">Fast Lane pricing</h2>
          <p className="mt-2 text-sm">
            Faster, private swaps with post-quantum protection:{' '}
            <strong>$0.02 per transaction</strong> on the swap page, whatever the swap size.
          </p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs sm:text-sm">
              <caption className="mb-2 text-left font-bold">API pricing per API key or partner, by monthly volume</caption>
              <thead>
                <tr className="border-b-2 border-ink">
                  <th scope="col" className="py-2 pr-2">Monthly transactions</th>
                  <th scope="col" className="py-2 pr-2">Per transaction</th>
                  <th scope="col" className="py-2">Pay fee in $PQA (−10%)</th>
                </tr>
              </thead>
              <tbody>
                {apiTiers.map((tier) => (
                  <tr key={tier.afterMonthlyTx} className="border-b border-ink/20">
                    <th scope="row" className="py-2 pr-2 font-normal">
                      {tier.afterMonthlyTx === 0
                        ? 'Up to 100,000'
                        : tier.afterMonthlyTx === 100_000
                          ? 'Above 100,000, up to 1,000,000'
                          : 'Above ' + tier.afterMonthlyTx.toLocaleString('en-US')}
                    </th>
                    <td className="mono py-2 pr-2 font-bold">{tier.feePerTxUsd}</td>
                    <td className="mono py-2">{tier.pqaFeePerTxUsd}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-ink/80">
            Each lower API price applies only to transactions above that monthly threshold.
            The standard fee is split 50% to $PQA buyback &amp; burn, 30% to infrastructure, and
            20% to treasury, rewards and partners. The $PQA discount comes entirely from this last
            allocation, which is halved. Each partner's revenue share is set separately within it.
          </p>
        </div>
      </section>

      <section id="developers" className="wrap py-12 sm:py-16">
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-5">
            <span className="mono inline-block border-2 border-ink bg-gold px-2.5 py-1 text-xs font-bold uppercase">
              Live BSC Testnet Proof
            </span>
            <h2 className="display mt-3 text-3xl">Verified Contracts</h2>
            <p className="mt-2 text-sm leading-relaxed text-ink/80">
              Every piece of the post-quantum vault is open-source, deployed on BSC Testnet, and
              Sourcify exact-match verified. Going live on BNB Chain Mainnet the same day native
              post-quantum verification activates.
            </p>

            <ul className="mt-5 space-y-3 text-xs">
              <li className="border-2 border-ink bg-paper p-3.5">
                <p className="font-bold">PQFastLaneVault (Active Swap Demo · Sourcify Exact Match)</p>
                <a
                  href={`https://testnet.bscscan.com/address/${DEMO_SWAP_VAULT}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mono mt-1 inline-flex items-center gap-1 break-all font-bold text-teal hover:underline"
                >
                  {DEMO_SWAP_VAULT}
                  <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
                </a>
              </li>
              <li className="border-2 border-ink bg-paper p-3.5">
                <p className="font-bold">PancakeSwap V2 Router (BSC Testnet)</p>
                <a
                  href={`https://testnet.bscscan.com/address/${PANCAKE_V2_ROUTER}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mono mt-1 inline-flex items-center gap-1 break-all font-bold text-teal hover:underline"
                >
                  {PANCAKE_V2_ROUTER}
                  <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
                </a>
              </li>
              <li className="border-2 border-ink bg-paper p-3.5">
                <p className="font-bold">BNB Chain Native ML-DSA-65 Precompile (BEP-736)</p>
                <p className="mono mt-1 break-all font-bold">{BEP736_PRECOMPILE_0X71}</p>
              </li>
            </ul>
          </div>

          <div className="min-w-0 lg:col-span-7">
            <div className="border-2 border-ink bg-paper p-5 sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Code2 className="size-5 text-madder" aria-hidden="true" />
                  <h2 className="display text-2xl">Developer Quickstart</h2>
                </div>
                <div className="inline-flex border-2 border-ink">
                  <button
                    type="button"
                    onClick={() => setDevTab('sdk')}
                    className={cn(
                      'px-3 py-1.5 text-xs font-bold',
                      devTab === 'sdk' ? 'bg-ink text-paper' : 'bg-paper hover:bg-ink/10',
                    )}
                  >
                    REST API
                  </button>
                  <button
                    type="button"
                    onClick={() => setDevTab('curl')}
                    className={cn(
                      'border-l-2 border-ink px-3 py-1.5 text-xs font-bold',
                      devTab === 'curl' ? 'bg-ink text-paper' : 'bg-paper hover:bg-ink/10',
                    )}
                  >
                    REST API
                  </button>
                </div>
              </div>

              <p className="mt-2 text-xs text-ink/80">
                Integrate PQ Fast Lane into trading terminals, copy-trade bots, and autonomous AI
                agents with one relayer endpoint. API fees are a fixed amount per transaction: $0.02
                base, $0.01 above 100,000 transactions per month, and $0.005 above 1,000,000.
                Pay the fee in $PQA to get 10% off. Partner revenue share is set separately for each
                partner and comes from the 20% treasury, rewards and partner allocation.
              </p>

              <div className="relative mt-4">
                <pre className="mono overflow-x-auto border-2 border-ink bg-ink p-4 text-[11px] leading-relaxed text-paper">
                  <code>{devTab === 'sdk' ? sdkSnippet : curlSnippet}</code>
                </pre>
                <button
                  type="button"
                  onClick={() => void copyText('dev', devTab === 'sdk' ? sdkSnippet : curlSnippet)}
                  className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 border border-paper/50 bg-ink px-2.5 py-1 text-[11px] font-bold text-paper hover:bg-paper hover:text-ink"
                >
                  {copiedId === 'dev' ? <Check className="size-3" /> : <Copy className="size-3" />}
                  {copiedId === 'dev' ? 'Copied' : 'Copy'}
                </button>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3 text-xs font-bold">
                <Link
                  href="/docs"
                  className="inline-flex h-10 items-center gap-1.5 border-2 border-ink bg-paper px-4 hover:bg-ink hover:text-paper"
                >
                  Read Full Docs
                </Link>
                <Link
                  href="/developers"
                  className="inline-flex h-10 items-center gap-1.5 border-2 border-ink bg-gold px-4 hover:bg-ink hover:text-paper"
                >
                  Agent Wallet API
                </Link>
                <span className="mono ml-auto text-ink/70">@qpagents · $PQA</span>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
