// The vault and payments of a private circle: balance, amounts, spending limit, and sealed counter-offers stay encrypted on chain.
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { formatUnits, getAddress, isAddress, parseUnits, ZeroHash } from 'ethers';
import { AlertTriangle, Check, Copy, Eye, EyeOff, Lock, Scale, ShieldCheck } from 'lucide-react';
import {
  useApproveMuaPayment, useProposeMuaPayment, useSetMuaTransaction, useSetMuaVault,
  type MuaCircle, type MuaMember, type MuaPayment,
} from '@workspace/api-client-react';
import { fromBase64, toBase64 } from '@workspace/hub-protocol';
import {
  activateLimitDigest, clearLimitDigest, settleOffersDigest, signDigest, signPrivatePayment,
  transactionRecordDigest, vaultRecordDigest, verifyDigest, verifyPrivatePayment,
} from '@workspace/hub-protocol/circle';
import { Block, Explorer, TimeLeft } from '@/components/mua-shared';
import { Field } from '@/components/field';
import { PqCheck } from '@/components/pq-check';
import { Note, noteContext } from '@/components/note';
import { canSeal, sealNote } from '@/lib/notes';
import { useLang } from '@/lib/i18n';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';
import {
  CUSDC, activateSpendingLimit, clearSpendingLimit, decrypt, decryptBool, deployPrivateVault,
  fundPrivateVault, preparePayment, prepareSpendingLimit, readMemberOffer, readPrivateVault,
  sendPrivatePayment, settleCounterOffers, submitCounterOffer,
  type ApprovalInput, type PrivatePaymentOnChain,
} from '@/lib/onchain/private';
import { testnetSigner } from '@/lib/onchain/signer';

const reader = testnetProvider();
const DAY = 24 * 60 * 60;
const FUNDING = 100_000_000n; // 100 test cUSDC

export interface PrivateVaultProps {
  circle: MuaCircle;
  me: MuaMember | undefined;
  seed: string | null;
  secretKey: Uint8Array | null;
  busy: boolean;
  run: (work: () => Promise<void>) => Promise<void>;
  update: (circle: MuaCircle) => void;
  fail: (message: string) => void;
  celebrate: () => void;
}

/** An encrypted euint64 number, readable only by allowed members. */
function Secret({ seed, handle, contract, allowed, onRead, hiddenLabel }: {
  seed: string | null; handle: string; contract: string; allowed: boolean;
  onRead?: (handle: string) => void; hiddenLabel?: string;
}) {
  const { t } = useLang();
  const query = useQuery({
    queryKey: ['mua-secret', handle, seed && allowed],
    queryFn: async () => formatUnits(await decrypt(seed!, reader, handle, contract), 6),
    enabled: !!seed && allowed && handle !== ZeroHash,
    staleTime: Infinity,
    retry: 4,
  });
  const read = query.data !== undefined;
  useEffect(() => { if (read) onRead?.(handle); }, [read, handle]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!allowed) return <span className="inline-flex items-center gap-2"><Lock className="size-4" aria-hidden="true" />{hiddenLabel ?? t('Hidden (members only)', 'Gizli (yalnızca üyeler)', '已隐藏（仅成员可见）')}</span>;
  if (handle === ZeroHash) return <span>0 cUSDC</span>;
  if (query.data !== undefined) return <span data-testid="text-mua-secret">{query.data} cUSDC</span>;
  if (query.isError) return <button type="button" className="link min-h-11" onClick={() => void query.refetch()}>{t('Could not decrypt. Retry', 'Çözülemedi. Yeniden dene', '无法解密。重试')}</button>;
  return <span role="status">{t('Decrypting…', 'Şifre çözülüyor…', '正在解密…')}</span>;
}

/** Decrypts an encrypted ebool (needsMore) privately for members. */
function useSecretBool(seed: string | null, handle: string, contract: string, allowed: boolean) {
  return useQuery({
    queryKey: ['mua-secret-bool', handle, seed && allowed],
    queryFn: () => decryptBool(seed!, reader, handle, contract),
    enabled: !!seed && allowed && handle !== ZeroHash,
    staleTime: Infinity,
    retry: 3,
  });
}

/** Shows the current member's own sealed counter-offer ceiling (never readable by other members). */
function MyOffer({ seed, vault, refId, memberPosition, allowed }: {
  seed: string | null; vault: string; refId: number; memberPosition: number; allowed: boolean;
}) {
  const { t } = useLang();
  const handleQuery = useQuery({
    queryKey: ['mua-my-offer', vault, refId, memberPosition],
    queryFn: () => readMemberOffer(reader, vault, refId, memberPosition),
    enabled: allowed,
    staleTime: Infinity,
  });
  if (!allowed) return null;
  if (!handleQuery.data || handleQuery.data === ZeroHash) return null;
  return (
    <span className="text-sm font-semibold">
      {t('Your sealed ceiling (only you can read):', 'Senin kapalı tavanın (yalnızca sen okuyabilirsin):', '你的密封上限（仅你本人可读）：')}{' '}
      <Secret seed={seed} handle={handleQuery.data} contract={vault} allowed={allowed} />
    </span>
  );
}

/**
 * Collects verified ML-DSA-65 signatures from distinct members for v5 on-chain governance actions
 * (activating/clearing the encrypted spending limit and settling sealed counter-offers).
 * Members sign locally in their browser and can copy/paste verified signature tokens without trusting the server.
 */
function SigCollector({
  members, me, secretKey, digest, required, label, submitLabel, busy, onSubmit, fail,
}: {
  members: MuaMember[];
  me: MuaMember | undefined;
  secretKey: Uint8Array | null;
  digest: Uint8Array;
  required: number;
  label: string;
  submitLabel: string;
  busy: boolean;
  onSubmit: (approvals: ApprovalInput[]) => void;
  fail: (msg: string) => void;
}) {
  const { t } = useLang();
  const [sigs, setSigs] = useState<Record<number, string>>({});
  const [paste, setPaste] = useState('');
  const [copied, setCopied] = useState(false);

  const digestKey = useMemo(() => toBase64(digest), [digest]);
  useEffect(() => { setSigs({}); setPaste(''); }, [digestKey]);

  const signMine = () => {
    if (!me || !secretKey) return;
    const sig = toBase64(signDigest(secretKey, digest));
    setSigs((prev) => ({ ...prev, [me.position]: sig }));
  };

  const copyMine = async () => {
    if (!me || !sigs[me.position]) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify({ m: me.position, s: sigs[me.position] }));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      fail(t('Could not copy to clipboard.', 'Panoya kopyalanamadı.', '无法复制到剪贴板。'));
    }
  };

  const addPasted = () => {
    try {
      const parsed = JSON.parse(paste.trim()) as { m?: unknown; s?: unknown };
      if (typeof parsed.m !== 'number' || typeof parsed.s !== 'string') throw new Error('format');
      const member = members[parsed.m];
      if (!member) throw new Error('member');
      const ok = verifyDigest(fromBase64(member.publicKey), fromBase64(parsed.s), digest);
      if (!ok) throw new Error('sig');
      setSigs((prev) => ({ ...prev, [parsed.m as number]: parsed.s as string }));
      setPaste('');
    } catch {
      fail(t('Invalid or mismatched member signature token.', 'Geçersiz veya uyuşmayan üye imza kodu.', '无效或不匹配的成员签名令牌。'));
    }
  };

  const collected = Object.entries(sigs).map(([pos, signature]) => {
    const member = Number(pos);
    return { member, publicKey: members[member]!.publicKey, signature };
  });

  return (
    <div className="mt-3 space-y-2 border-2 border-ink bg-paper p-3">
      <p className="text-sm font-semibold">
        {label} ({collected.length}/{required}):{' '}
        {collected.length > 0 ? collected.map((c) => members[c.member]?.name).join(', ') : t('none yet', 'henüz yok', '暂无')}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {me && secretKey && !sigs[me.position] && (
          <button type="button" className="btn btn-line !py-1.5 text-sm" disabled={busy} onClick={signMine}>
            {t('Sign with my PQ key', 'PQ anahtarımla imzala', '使用我的 PQ 密钥签名')}
          </button>
        )}
        {me && sigs[me.position] && (
          <button type="button" className="btn btn-line !py-1.5 text-sm" onClick={copyMine}>
            <Copy className="mr-1.5 inline size-3.5" aria-hidden="true" />
            {copied ? t('Copied!', 'Kopyalandı!', '已复制！') : t('Copy my signature token', 'İmza kodumu kopyala', '复制我的签名令牌')}
          </button>
        )}
        {collected.length >= required && (
          <button type="button" className="btn btn-ink !py-1.5 text-sm" disabled={busy} onClick={() => onSubmit(collected.slice(0, required))}>
            {submitLabel}
          </button>
        )}
      </div>
      {collected.length < required && (
        <div className="flex gap-2">
          <input
            className="field mono flex-1 !py-1.5 !text-xs"
            placeholder={t('Paste another member’s signature token…', 'Başka bir üyenin imza kodunu yapıştır…', '粘贴另一位成员的签名令牌…')}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
          />
          <button type="button" className="btn btn-line !py-1.5 text-sm" disabled={!paste.trim()} onClick={addPasted}>
            {t('Add', 'Ekle', '添加')}
          </button>
        </div>
      )}
    </div>
  );
}

/** One payment card inside a PrivateVault, supporting v5 encrypted spending limit retries & sealed counter-offers. */
function PaymentCard({
  circle, p, found, vaultVersion, vaultNonce, vaultNow, vaultSize, highThreshold, limitActive,
  me, inVault, canRead, asOutsider, seed, secretKey, busy, shown, markShown,
  onSign, onPay, onStartRetry, onSubmitOffer, onSettleOffers, fail,
}: {
  circle: MuaCircle;
  p: MuaPayment;
  found: PrivatePaymentOnChain | null;
  vaultVersion: number;
  vaultNonce: number;
  vaultNow: number;
  vaultSize: number;
  highThreshold: number;
  limitActive: boolean;
  me: MuaMember | undefined;
  inVault: boolean;
  canRead: boolean;
  asOutsider: boolean;
  seed: string | null;
  secretKey: Uint8Array | null;
  busy: boolean;
  shown: ReadonlySet<string>;
  markShown: (handle: string) => void;
  onSign: (p: MuaPayment) => void;
  onPay: (p: MuaPayment, required: number) => void;
  onStartRetry: (p: MuaPayment) => void;
  onSubmitOffer: (refId: number, ceiling: bigint) => void;
  onSettleOffers: (refId: number, approvals: ApprovalInput[], deadline: number) => void;
  fail: (msg: string) => void;
}) {
  const { t } = useLang();
  const [ceilingInput, setCeilingInput] = useState('');
  const [settleDeadline] = useState(() => vaultNow + DAY);

  const needsMoreQuery = useSecretBool(seed, found?.needsMore ?? ZeroHash, circle.vault!, canRead && !!found && found.stage >= 1);
  const needsMore = needsMoreQuery.data === true;

  const isV5 = vaultVersion >= 5;
  const isRetryRound = isV5 && !!found && found.stage === 1 && p.nonce === vaultNonce;
  const required = isRetryRound ? highThreshold : circle.threshold;
  const finalized = !!found && (isV5 ? found.stage === 2 : BigInt(found.moved) !== 0n);
  const attemptedOnce = isV5 && !!found && found.stage === 1;
  const loading = p.ref !== null && !found;

  const state = loading ? 'checking'
    : !found ? 'unverified'
    : finalized ? 'paid'
    : attemptedOnce && p.nonce < vaultNonce ? (needsMore ? 'needs-more' : 'paid')
    : p.nonce < vaultNonce ? 'closed'
    : p.deadline < vaultNow ? 'expired'
    : p.approvals.length >= required ? 'ready'
    : 'open';

  const signed = p.approvals.some((a) => a.position === me?.position);
  const iOffered = isV5 && !!found && !!me && (found.offeredMask & (1 << me.position)) !== 0;

  const settleDigest = useMemo(() => {
    if (!isV5 || !found || p.ref === null) return null;
    return settleOffersDigest({ vault: circle.vault!, nonce: vaultNonce, ref: p.ref, offeredMask: found.offeredMask, deadline: settleDeadline });
  }, [isV5, found, p.ref, circle.vault, vaultNonce, settleDeadline]);

  const submitMyOffer = (e: FormEvent) => {
    e.preventDefault();
    if (p.ref === null) return;
    let val = 0n;
    try { val = parseUnits(ceilingInput.trim().replace(',', '.'), 6); } catch { /* handled below */ }
    if (val < 0n || val >= 2n ** 64n || !ceilingInput.trim()) {
      return fail(t('Enter a valid maximum amount (0 or higher).', 'Geçerli bir en yüksek tutar gir (0 veya üstü).', '请输入有效的最高金额（0 或更高）。'));
    }
    onSubmitOffer(p.ref, val);
    setCeilingInput('');
  };

  return (
    <li className="border-2 border-ink p-4" data-testid={`card-payment-${state}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="display text-2xl">{found ? <Secret seed={seed} handle={found.amount} contract={circle.vault!} allowed={canRead} onRead={markShown} /> : '—'}</p>
        {isRetryRound && (
          <span className="mono bg-madder px-2 py-0.5 text-xs font-bold text-paper">
            {t(`Over-limit retry (${highThreshold} approvals)`, `Limit üstü yeniden deneme (${highThreshold} onay)`, `超限重试（需 ${highThreshold} 个批准）`)}
          </span>
        )}
      </div>
      <p className="mono mt-1 select-all break-all text-sm">{p.to}</p>
      <Note payment={p} vault={circle.vault!} seed={seed} position={canRead ? me?.position : undefined} />
      <p className="mt-2 text-sm font-semibold">
        {t('Signed', 'İmzalayan', '已签名')} {p.approvals.length}/{required}: {p.approvals.map((a) => circle.members[a.position]?.name).join(', ')}
      </p>

      {state === 'needs-more' && (
        <div className="mt-3 border-2 border-madder bg-rose/40 p-3 text-sm" data-testid="banner-needs-more">
          <p className="flex items-center gap-2 font-bold text-madder">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            {t(`Above the encrypted spending limit — moved 0 cUSDC. Needs ${highThreshold} approvals.`, `Şifreli harcama limitinin üstünde — 0 cUSDC taşındı. ${highThreshold} onay gerekir.`, `超过加密支出限额——已转出 0 cUSDC。需要 ${highThreshold} 个批准。`)}
          </p>
          {inVault && (
            <button type="button" className="btn btn-ink mt-2 !py-1.5 text-sm" disabled={busy} onClick={() => onStartRetry(p)} data-testid="button-mua-retry">
              {t(`Start ${highThreshold}-approval retry`, `${highThreshold} onaylı yeniden deneme başlat`, `发起 ${highThreshold} 人批准重试`)}
            </button>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3">
        {state === 'open' && inVault && !signed && (
          <button type="button" className="btn btn-ink" disabled={busy || asOutsider || !shown.has(found!.amount)} onClick={() => onSign(p)} data-testid="button-mua-sign">
            {t('Sign', 'İmzala', '签名')}
          </button>
        )}
        {state === 'open' && <TimeLeft seconds={p.deadline - vaultNow} />}
        {state === 'ready' && me && (
          <button
            type="button"
            className="btn btn-ink"
            disabled={busy}
            onClick={() => onPay(p, isV5 && limitActive && p.approvals.length >= highThreshold ? highThreshold : required)}
            data-testid="button-mua-pay"
          >
            {isRetryRound
              ? t(`Send retry (${highThreshold} signatures)`, `Yeniden göndermeyi çalıştır (${highThreshold} imza)`, `发送重试（${highThreshold} 个签名）`)
              : t('Send it (needs a wallet)', 'Gönder (cüzdan gerekir)', '发送（需要钱包）')}
          </button>
        )}
        {state === 'paid' && (
          <>
            <span className="flex items-center gap-2 bg-teal px-3 py-2 font-bold text-paper"><Check className="size-4" />{t('Executed', 'Gerçekleşti', '已执行')}</span>
            <span className="text-sm">{t('Actually moved:', 'Gerçekte giden:', '实际转出金额：')} <Secret seed={seed} handle={found!.moved} contract={circle.vault!} allowed={canRead} /></span>
            {p.txHash && <Explorer path="tx" value={p.txHash} />}
          </>
        )}
        {state === 'closed' && <span className="text-muted-foreground">{t('Closed: another payment went through first.', 'Kapandı: önce başka bir ödeme gerçekleşti.', '已关闭：另一笔付款先行完成。')}</span>}
        {state === 'expired' && <span className="text-muted-foreground">{t('Expired after 24 hours.', '24 saat dolduğu için süresi geçti.', '24 小时后已过期。')}</span>}
        {state === 'unverified' && <span className="text-muted-foreground">{t('Not confirmed on chain. Do not sign.', 'Zincirde doğrulanamadı. İmzalama.', '未在链上确认。请勿签名。')}</span>}
      </div>

      {/* Sealed Counter-Offers panel for open v5 payments */}
      {isV5 && found && found.stage === 0 && p.nonce === vaultNonce && p.ref !== null && (
        <div className="mt-4 border-t-2 border-ink/20 pt-3" data-testid="panel-sealed-offers">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="flex items-center gap-1.5 text-sm font-bold">
              <Scale className="size-4 text-madder" aria-hidden="true" />
              {t('Sealed counter-offers (optional, 1 round)', 'Kapalı karşı teklifler (isteğe bağlı, 1 tur)', '密封还价（可选，仅限 1 轮）')}
            </p>
            <span className="mono text-xs text-muted-foreground">
              {found.offerCount}/{vaultSize} {t('submitted', 'gönderildi', '已提交')}
            </span>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {t(
              `Each member encrypts the maximum they will approve. The contract pays the ${circle.threshold}-th highest ceiling (capped at the request). Non-participants count as 0.`,
              `Her üye onaylayabileceği en yüksek tutarı şifreler. Sözleşme ${circle.threshold}. en yüksek tavanı (istenen tutarla sınırlı) öder. Katılmayanlar 0 sayılır.`,
              `每位成员加密自己愿意批准的最高金额。合约支付第 ${circle.threshold} 高上限（不超过请求金额）。未参与成员按 0 计算。`,
            )}
          </p>

          {found.offerCount > 0 && (
            <p className="mt-2 text-xs">
              {t('Submitted by:', 'Teklif verenler:', '已提交成员：')}{' '}
              {circle.members.filter((_, idx) => (found.offeredMask & (1 << idx)) !== 0).map((m) => m.name).join(', ')}
            </p>
          )}

          {inVault && me && !iOffered && (
            <form onSubmit={submitMyOffer} className="mt-2 flex flex-wrap items-center gap-2">
              <input
                className="field mono w-40 !py-1.5 !text-sm"
                inputMode="decimal"
                placeholder={t('Max cUSDC…', 'Maks cUSDC…', '最高 cUSDC…')}
                value={ceilingInput}
                onChange={(e) => setCeilingInput(e.target.value)}
                data-testid="input-offer-ceiling"
              />
              <button type="submit" className="btn btn-line !py-1.5 text-sm" disabled={busy || !ceilingInput.trim()} data-testid="button-submit-offer">
                {t('Seal & submit offer', 'Şifrele ve teklif ver', '加密并提交还价')}
              </button>
            </form>
          )}

          {inVault && me && iOffered && (
            <div className="mt-2">
              <MyOffer seed={seed} vault={circle.vault!} refId={p.ref} memberPosition={me.position} allowed={canRead} />
            </div>
          )}

          {inVault && found.offerCount >= circle.threshold && settleDigest && (
            <SigCollector
              members={circle.members}
              me={me}
              secretKey={secretKey}
              digest={settleDigest}
              required={circle.threshold}
              label={t('Settle sealed offers (closes payment)', 'Kapalı teklifleri sonuçlandır (ödemeyi kapatır)', '结算密封还价（将关闭该笔付款）')}
              submitLabel={t('Settle on chain (needs a wallet)', 'Zincirde sonuçlandır (cüzdan gerekir)', '链上结算（需要钱包）')}
              busy={busy}
              onSubmit={(approvals) => onSettleOffers(p.ref!, approvals, settleDeadline)}
              fail={fail}
            />
          )}
        </div>
      )}

      {found && (
        <PqCheck
          circle={circle}
          payment={p}
          verify={(key, signature) => verifyPrivatePayment(key, signature, { vault: circle.vault!, nonce: p.nonce, ref: p.ref!, to: found.to, handle: found.amount, deadline: p.deadline })}
        />
      )}
    </li>
  );
}

export default function PrivateVault({ circle, me, seed, secretKey, busy, run, update, fail, celebrate }: PrivateVaultProps) {
  const { t } = useLang();
  const setVault = useSetMuaVault();
  const propose = useProposeMuaPayment();
  const approve = useApproveMuaPayment();
  const setTransaction = useSetMuaTransaction();
  const deployKey = `pqa-mua-deploy-${circle.id}`;
  const [deployTx, setDeployTx] = useState(() => {
    try { return localStorage.getItem(deployKey); } catch { return null; }
  });
  // Nobody can sign an amount this screen has not shown them.
  const [asOutsider, setAsOutsider] = useState(false);
  const [fundStep, setFundStep] = useState(0);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const markShown = (handle: string) => setShown((s) => new Set(s).add(handle));
  const [form, setForm] = useState({ to: '', amount: '25', note: '' });
  const [limitInput, setLimitInput] = useState('50');
  const [limitDeadline] = useState(() => Math.floor(Date.now() / 1000) + DAY);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const refs = circle.payments.flatMap((p) => (p.ref === null ? [] : [p.ref]));
  const query = useQuery({
    queryKey: ['mua-private-vault', circle.vault, circle.members.map((m) => m.publicKey).join(), refs.join()],
    queryFn: () => readPrivateVault(reader, circle.vault!, circle.members, circle.threshold, refs),
    enabled: !!circle.vault,
    refetchInterval: 10_000,
    placeholderData: keepPreviousData,
  });
  const vault = query.data?.genuine ? query.data : null;
  const inVault = !!me && !!vault && me.position < vault.size;
  const canRead = inVault && !asOutsider;

  const memberSigner = () => ({
    position: me!.position,
    publicKey: circle.members[me!.position]!.publicKey,
    sign: (digest: Uint8Array) => signDigest(secretKey!, digest),
  });

  const deploy = () => run(async () => {
    let hash = deployTx;
    if (!hash) {
      const signer = await testnetSigner();
      hash = await deployPrivateVault(signer, circle.members.map((m) => m.publicKey), circle.members.map((m) => m.viewer!), circle.threshold);
      localStorage.setItem(deployKey, hash);
      setDeployTx(hash);
    }
    let address: string | null;
    try {
      address = await confirm(reader, hash);
    } catch (e) {
      if ((await reader.getTransactionReceipt(hash))?.status === 0) {
        localStorage.removeItem(deployKey);
        setDeployTx(null);
      }
      throw e;
    }
    const vaultAddress = getAddress(address!);
    const signature = toBase64(signDigest(secretKey!, vaultRecordDigest(circle.id, vaultAddress)));
    update(await setVault.mutateAsync({ circleId: circle.id, data: { vault: vaultAddress, position: me!.position, signature } }));
    celebrate();
  });

  const fund = () => run(async () => {
    try {
      await fundPrivateVault(await testnetSigner(), circle.vault!, FUNDING, setFundStep);
      await query.refetch();
      celebrate();
    } finally {
      setFundStep(0);
    }
  });

  const proposePayment = (e: FormEvent) => {
    e.preventDefault();
    let amount = 0n;
    try { amount = parseUnits(form.amount.trim().replace(',', '.'), 6); } catch { /* handled below */ }
    if (!vault || !me || !seed || !secretKey) return;
    if (!isAddress(form.to.trim()) || amount <= 0n || amount >= 2n ** 64n) {
      return fail(t('Enter a valid address and an amount above zero.', 'Geçerli bir adres ve sıfırdan büyük bir tutar gir.', '请输入有效地址和大于零的金额。'));
    }
    void run(async () => {
      const to = getAddress(form.to.trim());
      const signer = await testnetSigner();
      const { ref, handle } = await preparePayment(seed, reader, signer, circle.vault!, to, amount, vault.version < 3 ? null : memberSigner());
      const payment = { nonce: vault.nonce, to, deadline: vault.now + DAY, ref, handle };
      const signature = toBase64(signPrivatePayment(secretKey, { vault: circle.vault!, ...payment }));
      const text = form.note.trim();
      const note = text && canSeal(circle.members) ? await sealNote(text, circle.members, noteContext(circle.vault!, payment)) : '';
      update(await propose.mutateAsync({ circleId: circle.id, data: { ...payment, value: '0', note, position: me.position, signature } }));
      setForm((f) => ({ ...f, note: '' }));
    });
  };

  /** The chain, not the server, says who is paid and which encrypted amount is signed. */
  const onChain = (p: MuaPayment) => {
    const found = p.ref === null ? null : vault?.payments.get(p.ref);
    return found && found.to.toLowerCase() === p.to.toLowerCase() && found.amount === p.handle ? found : null;
  };

  const sign = (p: MuaPayment) => run(async () => {
    const found = onChain(p)!;
    const signature = toBase64(signPrivatePayment(secretKey!, { vault: circle.vault!, nonce: p.nonce, ref: p.ref!, to: found.to, handle: found.amount, deadline: p.deadline }));
    update(await approve.mutateAsync({ circleId: circle.id, paymentId: p.id, data: { position: me!.position, signature } }));
    celebrate();
  });

  const pay = (p: MuaPayment, requiredCount: number) => run(async () => {
    const signer = await testnetSigner();
    const approvals = p.approvals.slice(0, requiredCount).map((a) => ({ member: a.position, publicKey: circle.members[a.position]!.publicKey, signature: a.signature }));
    const hash = await sendPrivatePayment(signer, circle.vault!, p.ref!, approvals, p.deadline);
    await confirm(reader, hash);
    const record = toBase64(signDigest(secretKey!, transactionRecordDigest(circle.id, p.id, hash)));
    update(await setTransaction.mutateAsync({ circleId: circle.id, paymentId: p.id, data: { txHash: hash, position: me!.position, signature: record } }));
    await query.refetch();
    celebrate();
  });

  const startRetry = (p: MuaPayment) => run(async () => {
    if (!vault || !me || !secretKey || p.ref === null || !p.handle) return;
    const payment = { nonce: vault.nonce, to: p.to, deadline: vault.now + DAY, ref: p.ref, handle: p.handle };
    const signature = toBase64(signPrivatePayment(secretKey, { vault: circle.vault!, ...payment }));
    update(await propose.mutateAsync({ circleId: circle.id, data: { ...payment, value: '0', note: '', position: me.position, signature } }));
    celebrate();
  });

  const proposeLimit = (e: FormEvent) => {
    e.preventDefault();
    if (!vault || !me || !seed || !secretKey) return;
    let val = 0n;
    try { val = parseUnits(limitInput.trim().replace(',', '.'), 6); } catch { /* handled below */ }
    if (val <= 0n || val >= 2n ** 64n) return fail(t('Enter a limit above zero.', 'Sıfırdan büyük bir limit gir.', '请输入大于零的限额。'));
    void run(async () => {
      await prepareSpendingLimit(seed, reader, await testnetSigner(), circle.vault!, val, memberSigner());
      await query.refetch();
      celebrate();
    });
  };

  const activateLimit = (proposalId: number, approvals: ApprovalInput[]) => run(async () => {
    const hash = await activateSpendingLimit(await testnetSigner(), circle.vault!, proposalId, approvals, limitDeadline);
    await confirm(reader, hash);
    await query.refetch();
    celebrate();
  });

  const clearLimit = (approvals: ApprovalInput[]) => run(async () => {
    const hash = await clearSpendingLimit(await testnetSigner(), circle.vault!, approvals, limitDeadline);
    await confirm(reader, hash);
    await query.refetch();
    celebrate();
  });

  const handleSubmitOffer = (refId: number, ceiling: bigint) => run(async () => {
    if (!seed || !me || !secretKey) return;
    const hash = await submitCounterOffer(seed, reader, await testnetSigner(), circle.vault!, refId, ceiling, memberSigner());
    await confirm(reader, hash);
    await query.refetch();
    celebrate();
  });

  const handleSettleOffers = (refId: number, approvals: ApprovalInput[], deadline: number) => run(async () => {
    const hash = await settleCounterOffers(await testnetSigner(), circle.vault!, refId, approvals, deadline);
    await confirm(reader, hash);
    await query.refetch();
    celebrate();
  });

  const latestProp = vault?.limit?.latestProposal ?? null;
  const activateDigest = useMemo(() => {
    if (!vault || !latestProp || !circle.vault) return null;
    return activateLimitDigest({ vault: circle.vault, nonce: vault.nonce, proposalId: latestProp.id, handle: latestProp.handle, deadline: limitDeadline });
  }, [vault, latestProp, circle.vault, limitDeadline]);

  const disableDigest = useMemo(() => {
    if (!vault || !circle.vault) return null;
    return clearLimitDigest({ vault: circle.vault, nonce: vault.nonce, deadline: limitDeadline });
  }, [vault, circle.vault, limitDeadline]);

  return (
    <>
      <Block title={t('Private vault', 'Gizli kasa', '私密金库')}>
        {!circle.vault ? (
          <>
            <p className="max-w-[60ch]">{t('One member with a wallet creates the vault (v5) and pays the gas.', 'Cüzdanı olan bir üye kasayı (v5) kurar ve gas öder.', '一位拥有钱包的成员创建金库（v5）并支付 Gas。')}{' '}
              <a className="link" href={TESTNET.faucet} target="_blank" rel="noopener noreferrer">{t('Get tBNB', 'tBNB al', '获取 tBNB')}</a>
            </p>
            <button type="button" className="btn btn-ink mt-4" onClick={deploy} disabled={busy || !me || circle.members.length < circle.threshold} data-testid="button-mua-deploy">
              {deployTx ? t('Check the deployment', 'Kurulumu kontrol et', '检查部署情况') : t('Create the private vault (v5)', 'Gizli kasayı kur (v5)', '创建私密金库（v5）')}
            </button>
          </>
        ) : vault ? (
          <>
            <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
              <div><dt className="text-sm text-muted-foreground">{t('Balance (encrypted on chain)', 'Bakiye (zincirde şifreli)', '余额（已在链上加密）')}</dt><dd className="mono font-semibold" data-testid="text-mua-balance"><Secret seed={seed} handle={vault.balanceHandle} contract={CUSDC} allowed={canRead} /></dd></div>
              <div>
                <dt className="text-sm text-muted-foreground">{t('Vault contract', 'Kasa kontratı', '金库合约')} <span className="mono ml-1 border border-ink px-1.5 py-0.5 text-xs">v{vault.version}</span></dt>
                <dd><Explorer path="address" value={circle.vault} /></dd>
              </div>
            </dl>
            {vault.version < 5 && (
              <p className="mt-3 border-2 border-ink/30 bg-rose/20 p-3 text-xs text-muted-foreground">
                {t(`This circle runs Private Vault v${vault.version}. Existing payments and key rotation work normally; start a new v5 circle to use encrypted spending limits and sealed counter-offers.`, `Bu kasa Gizli Kasa v${vault.version} sürümünde. Mevcut ödemeler ve anahtar değişimi normal çalışır; şifreli harcama limiti ve kapalı karşı teklif için yeni bir v5 kasası aç.`, `该圈子运行的是私密金库 v${vault.version}。现有付款和密钥轮换均正常工作；如需使用加密支出限额与密封还价，请创建新的 v5 圈子。`)}
              </p>
            )}
            <button type="button" className="btn btn-line mt-4" disabled={busy} onClick={fund} data-testid="button-mua-topup">{fundStep ? t(`Step ${fundStep} of 4…`, `Adım ${fundStep}/4…`, `第 ${fundStep}/4 步…`) : t('Add 100 test cUSDC', '100 test cUSDC ekle', '添加 100 个测试 cUSDC')}</button>
            <p className="mt-2 max-w-[60ch] text-sm text-muted-foreground">{t('Your wallet asks four times: mint, approve, wrap, share. The deposit amount itself is public; balances after payments are not.', 'Cüzdanın dört onay ister: üret, izin ver, sar, paylaş. Yatırılan tutar herkese açıktır; ödemelerden sonraki bakiye değildir.', '你的钱包会请求四次确认：铸造、授权、封装、共享。存入金额本身是公开的；付款后的余额则不是。')}</p>
            {inVault && (
              <button type="button" className="link mt-3 flex min-h-11 items-center gap-2" aria-pressed={asOutsider} onClick={() => setAsOutsider((v) => !v)} data-testid="button-mua-outsider">
                {asOutsider ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                {asOutsider ? t('Back to member view', 'Üye görünümüne dön', '返回成员视图') : t('See what outsiders see', 'Dışarıdakilerin gördüğünü gör', '查看外部用户看到的内容')}
              </button>
            )}
          </>
        ) : (
          <p role="status">{query.data ? t('This contract does not match your circle. Do not send anything to it.', 'Bu kontrat kasanla uyuşmuyor. İçine hiçbir şey gönderme.', '此合约与您的金库不匹配。请勿向其中转入任何资产。') : t('Reading the vault from BSC testnet…', 'Kasa BSC testnetinden okunuyor…', '正在从 BSC 测试网读取金库…')}</p>
        )}
      </Block>

      {vault && vault.version >= 5 && vault.limit && (
        <Block title={t('Encrypted spending limit', 'Şifreli harcama limiti', '加密支出限额')}>
          {circle.threshold >= vault.size ? (
            <p className="max-w-[60ch] text-sm leading-relaxed" data-testid="note-limit-unavailable">
              {t(
                `Encrypted spending limits need at least one extra member beyond the normal threshold (for example 2 of 3). Because every member already signs every payment in this ${circle.threshold}-of-${vault.size} vault, no higher approval tier exists.`,
                `Şifreli harcama limiti, normal eşikten en az bir fazla üye gerektirir (örneğin 3 kişiden 2’si). Bu ${circle.threshold}/${vault.size} kasada her ödemeyi zaten tüm üyeler imzaladığı için daha yüksek bir onay kademesi yoktur.`,
                `加密支出限额要求成员总数至少比常规阈值多一人（例如 3 人中需 2 人）。在这个 ${circle.threshold}/${vault.size} 金库中，每笔付款本身就需要全体成员签名，因此不存在更高的批准层级。`,
              )}
            </p>
          ) : (
            <div className="space-y-4" data-testid="panel-encrypted-limit">
              <p className="flex items-start gap-2 text-sm leading-relaxed">
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-madder" aria-hidden="true" />
                <span>
                  {t(
                    `Payments at or under the encrypted limit need ${circle.threshold} approvals. Payments above it need ${vault.highThreshold} approvals (enforced on ciphertext). Setting or clearing the limit also needs ${vault.highThreshold} approvals.`,
                    `Şifreli limit ve altındaki ödemeler ${circle.threshold} onay ister. Limit üstündeki ödemeler ${vault.highThreshold} onay ister (şifreli veri üzerinde). Limiti koymak veya kaldırmak da ${vault.highThreshold} onay ister.`,
                    `等于或低于加密限额的付款需要 ${circle.threshold} 个批准；高于限额的付款需要 ${vault.highThreshold} 个批准（在密文上执行）。设置或清除限额同样需要 ${vault.highThreshold} 个批准。`,
                  )}
                </span>
              </p>

              <dl className="grid gap-4 sm:grid-cols-2">
                <div>
                  <dt className="text-sm text-muted-foreground">{t('Current per-payment limit', 'Mevcut ödeme başı limit', '当前单笔限额')}</dt>
                  <dd className="mono font-semibold" data-testid="text-mua-limit">
                    {vault.limit.active
                      ? <Secret seed={seed} handle={vault.limit.handle} contract={circle.vault!} allowed={canRead} />
                      : t('Not set (normal threshold applies)', 'Ayarlı değil (normal eşik geçerli)', '未设置（适用常规阈值）')}
                  </dd>
                </div>
                <div>
                  <dt className="text-sm text-muted-foreground">{t('Approval tiers', 'Onay kademeleri', '批准层级')}</dt>
                  <dd className="mono text-sm font-semibold">
                    {t(`Normal: ${circle.threshold}/${vault.size} · Over limit: ${vault.highThreshold}/${vault.size}`, `Normal: ${circle.threshold}/${vault.size} · Limit üstü: ${vault.highThreshold}/${vault.size}`, `常规：${circle.threshold}/${vault.size} · 超限：${vault.highThreshold}/${vault.size}`)}
                  </dd>
                </div>
              </dl>

              {inVault && (
                <form onSubmit={proposeLimit} className="flex flex-wrap items-end gap-3">
                  <Field id="l-amount" label={t('Propose new encrypted limit (cUSDC)', 'Yeni şifreli limit öner (cUSDC)', '提议新的加密限额（cUSDC）')}>
                    <input id="l-amount" className="field mono w-40" inputMode="decimal" value={limitInput} onChange={(e) => setLimitInput(e.target.value)} data-testid="input-limit-amount" />
                  </Field>
                  <button type="submit" className="btn btn-line" disabled={busy} data-testid="button-propose-limit">
                    {t('Encrypt & propose limit', 'Limiti şifrele ve öner', '加密并提议限额')}
                  </button>
                </form>
              )}

              {inVault && latestProp && activateDigest && (
                <div className="border-t-2 border-ink/20 pt-3">
                  <p className="text-sm font-semibold">
                    {t(`Latest limit proposal (#${latestProp.id}):`, `Son limit önerisi (#${latestProp.id}):`, `最新限额提议（#${latestProp.id}）：`)}{' '}
                    <Secret seed={seed} handle={latestProp.handle} contract={circle.vault!} allowed={canRead} />
                  </p>
                  <SigCollector
                    members={circle.members}
                    me={me}
                    secretKey={secretKey}
                    digest={activateDigest}
                    required={vault.highThreshold}
                    label={t(`Approve limit proposal #${latestProp.id}`, `Limit önerisi #${latestProp.id} onayı`, `批准限额提议 #${latestProp.id}`)}
                    submitLabel={t('Activate encrypted limit (needs a wallet)', 'Şifreli limiti etkinleştir (cüzdan gerekir)', '启用加密限额（需要钱包）')}
                    busy={busy}
                    onSubmit={(approvals) => activateLimit(latestProp.id, approvals)}
                    fail={fail}
                  />
                </div>
              )}

              {inVault && vault.limit.active && disableDigest && (
                <div className="border-t-2 border-ink/20 pt-3">
                  <SigCollector
                    members={circle.members}
                    me={me}
                    secretKey={secretKey}
                    digest={disableDigest}
                    required={vault.highThreshold}
                    label={t('Disable spending limit', 'Harcama limitini kapat', '停用支出限额')}
                    submitLabel={t('Clear limit (needs a wallet)', 'Limiti kaldır (cüzdan gerekir)', '清除限额（需要钱包）')}
                    busy={busy}
                    onSubmit={clearLimit}
                    fail={fail}
                  />
                </div>
              )}
            </div>
          )}
        </Block>
      )}

      {vault && (
        <Block title={t('Private payments', 'Gizli ödemeler', '私密付款')}>
          {inVault && (
            <form onSubmit={proposePayment} noValidate className="mb-8 space-y-4">
              <Field id="p-to" label={t('Pay to (address, public on chain)', 'Kime (adres, zincirde herkese açık)', '收款地址（地址在链上公开）')}><input id="p-to" className="field mono !text-sm" spellCheck={false} placeholder="0x…" value={form.to} onChange={set('to')} data-testid="input-mua-to" /></Field>
              <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
                <Field id="p-amount" label={t('Amount (cUSDC, encrypted)', 'Tutar (cUSDC, şifrelenir)', '金额（cUSDC，已加密）')}><input id="p-amount" className="field mono" inputMode="decimal" value={form.amount} onChange={set('amount')} data-testid="input-mua-amount" /></Field>
                <Field id="p-note" label={canSeal(circle.members) ? t('Note (only members can read)', 'Not (yalnızca üyeler okur)', '备注（仅成员可读）') : t('Notes are off: no encryption keys', 'Not kapalı: şifreleme anahtarı yok', '备注功能已关闭：没有加密密钥')}><input id="p-note" className="field" maxLength={120} disabled={!canSeal(circle.members)} value={form.note} onChange={set('note')} data-testid="input-mua-note" /></Field>
              </div>
              <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-mua-propose">{t('Encrypt, sign and propose (needs a wallet)', 'Şifrele, imzala ve öner (cüzdan gerekir)', '加密、签名并提议（需要钱包）')}</button>
            </form>
          )}
          {circle.payments.length === 0 && <p className="text-muted-foreground">{t('No payments yet.', 'Henüz ödeme yok.', '暂无付款。')}</p>}
          <ul className="space-y-4" data-testid="list-mua-payments">
            {circle.payments.map((p) => (
              <PaymentCard
                key={p.id}
                circle={circle}
                p={p}
                found={onChain(p)}
                vaultVersion={vault.version}
                vaultNonce={vault.nonce}
                vaultNow={vault.now}
                vaultSize={vault.size}
                highThreshold={vault.highThreshold}
                limitActive={vault.limit?.active ?? false}
                me={me}
                inVault={inVault}
                canRead={canRead}
                asOutsider={asOutsider}
                seed={seed}
                secretKey={secretKey}
                busy={busy}
                shown={shown}
                markShown={markShown}
                onSign={sign}
                onPay={pay}
                onStartRetry={startRetry}
                onSubmitOffer={handleSubmitOffer}
                onSettleOffers={handleSettleOffers}
                fail={fail}
              />
            ))}
          </ul>
        </Block>
      )}
    </>
  );
}
