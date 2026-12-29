// The vault and payments of a private circle: balance and amounts are encrypted on chain.
import { useEffect, useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { formatUnits, getAddress, isAddress, parseUnits } from 'ethers';
import { Check, Eye, EyeOff, Lock } from 'lucide-react';
import {
  useApproveMuaPayment, useProposeMuaPayment, useSetMuaTransaction, useSetMuaVault,
  type MuaCircle, type MuaMember, type MuaPayment,
} from '@workspace/api-client-react';
import { toBase64 } from '@workspace/hub-protocol';
import {
  signDigest, signPrivatePayment, transactionRecordDigest, vaultRecordDigest, verifyPrivatePayment,
} from '@workspace/hub-protocol/circle';
import { Block, Explorer, TimeLeft } from '@/components/mua-shared';
import { Field } from '@/components/field';
import { PqCheck } from '@/components/pq-check';
import { Note, noteContext } from '@/components/note';
import { canSeal, sealNote } from '@/lib/notes';
import { useLang } from '@/lib/i18n';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';
import {
  CUSDC, decrypt, deployPrivateVault, fundPrivateVault, preparePayment, readPrivateVault, sendPrivatePayment,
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

/** An encrypted number, readable only by members. */
function Secret({ seed, handle, contract, allowed, onRead }: {
  seed: string | null; handle: string; contract: string; allowed: boolean; onRead?: (handle: string) => void;
}) {
  const { t } = useLang();
  const query = useQuery({
    queryKey: ['mua-secret', handle, seed && allowed],
    queryFn: async () => formatUnits(await decrypt(seed!, reader, handle, contract), 6),
    enabled: !!seed && allowed,
    staleTime: Infinity,
    retry: 4,
  });
  const read = query.data !== undefined;
  useEffect(() => { if (read) onRead?.(handle); }, [read, handle]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!allowed) return <span className="inline-flex items-center gap-2"><Lock className="size-4" aria-hidden="true" />{t('Hidden (members only)', 'Gizli (yalnızca üyeler)', '已隐藏（仅成员可见）')}</span>;
  if (query.data !== undefined) return <span data-testid="text-mua-secret">{query.data} cUSDC</span>;
  if (query.isError) return <button type="button" className="link min-h-11" onClick={() => void query.refetch()}>{t('Could not decrypt. Retry', 'Çözülemedi. Yeniden dene', '无法解密。重试')}</button>;
  return <span role="status">{t('Decrypting…', 'Şifre çözülüyor…', '正在解密…')}</span>;
}

export default function PrivateVault({ circle, me, seed, secretKey, busy, run, update, fail, celebrate }: PrivateVaultProps) {
  const { t } = useLang();
  const setVault = useSetMuaVault();
  const propose = useProposeMuaPayment();
  const approve = useApproveMuaPayment();
  const setTransaction = useSetMuaTransaction();
  const deployKey = `pqa-mua-deploy-${circle.id}`;
  const [deployTx, setDeployTx] = useState(() => {
    try {
      return localStorage.getItem(deployKey);
    } catch {
      return null;
    }
  });
  // Nobody can sign an amount this screen has not shown them.
  const [asOutsider, setAsOutsider] = useState(false);
  const [fundStep, setFundStep] = useState(0);
  const [shown, setShown] = useState<ReadonlySet<string>>(new Set());
  const markShown = (handle: string) => setShown((s) => new Set(s).add(handle));
  const [form, setForm] = useState({ to: '', amount: '25', note: '' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const refs = circle.payments.flatMap((p) => (p.ref === null ? [] : [p.ref]));
  const query = useQuery({
    queryKey: ['mua-private-vault', circle.vault, circle.members.map((m) => m.publicKey).join(), refs.join()],
    queryFn: () => readPrivateVault(reader, circle.vault!, circle.members, circle.threshold, refs),
    enabled: !!circle.vault,
    refetchInterval: 10_000,
    // A new payment changes the key; keep the vault on screen while its record is read.
    placeholderData: keepPreviousData,
  });
  const vault = query.data?.genuine ? query.data : null;
  const inVault = !!me && !!vault && me.position < vault.size;
  const canRead = inVault && !asOutsider;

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
    try {
      amount = parseUnits(form.amount.trim().replace(',', '.'), 6);
    } catch {
      // Handled below.
    }
    if (!vault || !me || !seed || !secretKey) return;
    if (!isAddress(form.to.trim()) || amount <= 0n || amount >= 2n ** 64n) return fail(t('Enter a valid address and an amount above zero.', 'Geçerli bir adres ve sıfırdan büyük bir tutar gir.', '请输入有效地址和大于零的金额。'));
    void run(async () => {
      const to = getAddress(form.to.trim());
      const signer = await testnetSigner();
      const member = { position: me.position, publicKey: circle.members[me.position]!.publicKey, sign: (digest: Uint8Array) => signDigest(secretKey, digest) };
      const { ref, handle } = await preparePayment(seed, reader, signer, circle.vault!, to, amount, vault.version < 3 ? null : member);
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

  const pay = (p: MuaPayment) => run(async () => {
    const signer = await testnetSigner();
    const approvals = p.approvals.slice(0, circle.threshold).map((a) => ({ member: a.position, publicKey: circle.members[a.position]!.publicKey, signature: a.signature }));
    const hash = await sendPrivatePayment(signer, circle.vault!, p.ref!, approvals, p.deadline);
    await confirm(reader, hash);
    const record = toBase64(signDigest(secretKey!, transactionRecordDigest(circle.id, p.id, hash)));
    update(await setTransaction.mutateAsync({ circleId: circle.id, paymentId: p.id, data: { txHash: hash, position: me!.position, signature: record } }));
    await query.refetch();
    celebrate();
  });

  return (
    <>
      <Block title={t('Private vault', 'Gizli kasa', '私密金库')}>
        {!circle.vault ? (
          <>
            <p className="max-w-[60ch]">{t('One member with a wallet creates the vault and pays the gas.', 'Cüzdanı olan bir üye kasayı kurar ve gas öder.', '一位拥有钱包的成员创建金库并支付 Gas。')}{' '}
              <a className="link" href={TESTNET.faucet} target="_blank" rel="noopener noreferrer">{t('Get tBNB', 'tBNB al', '获取 tBNB')}</a>
            </p>
            <button type="button" className="btn btn-ink mt-4" onClick={deploy} disabled={busy || !me || circle.members.length < circle.threshold} data-testid="button-mua-deploy">
              {deployTx ? t('Check the deployment', 'Kurulumu kontrol et', '检查部署情况') : t('Create the private vault', 'Gizli kasayı kur', '创建私密金库')}
            </button>
          </>
        ) : vault ? (
          <>
            <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
              <div><dt className="text-sm text-muted-foreground">{t('Balance (encrypted on chain)', 'Bakiye (zincirde şifreli)', '余额（已在链上加密）')}</dt><dd className="mono font-semibold" data-testid="text-mua-balance"><Secret seed={seed} handle={vault.balanceHandle} contract={CUSDC} allowed={canRead} /></dd></div>
              <div><dt className="text-sm text-muted-foreground">{t('Vault contract', 'Kasa kontratı', '金库合约')}</dt><dd><Explorer path="address" value={circle.vault} /></dd></div>
            </dl>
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
            {circle.payments.map((p) => {
              const found = onChain(p);
              const sent = !!found && BigInt(found.moved) !== 0n;
              // Not read yet is different from read and not matching.
              const loading = p.ref !== null && !vault.payments.has(p.ref);
              const state = loading ? 'checking' : !found ? 'unverified' : sent ? 'paid' : p.nonce < vault.nonce ? 'closed' : p.deadline < vault.now ? 'expired'
                : p.approvals.length >= circle.threshold ? 'ready' : 'open';
              const signed = p.approvals.some((a) => a.position === me?.position);
              return (
                <li key={p.id} className="border-2 border-ink p-4" data-testid={`card-payment-${state}`}>
                  <p className="display text-2xl">{found ? <Secret seed={seed} handle={found.amount} contract={circle.vault!} allowed={canRead} onRead={markShown} /> : '—'}</p>
                  <p className="mono mt-1 select-all break-all text-sm">{p.to}</p>
                  <Note payment={p} vault={circle.vault!} seed={seed} position={canRead ? me?.position : undefined} />
                  <p className="mt-2 text-sm font-semibold">{t('Signed', 'İmzalayan', '已签名')} {p.approvals.length}/{circle.threshold}: {p.approvals.map((a) => circle.members[a.position]?.name).join(', ')}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    {state === 'open' && inVault && !signed && <button type="button" className="btn btn-ink" disabled={busy || asOutsider || !shown.has(found!.amount)} onClick={() => sign(p)} data-testid="button-mua-sign">{t('Sign', 'İmzala', '签名')}</button>}
                    {(state === 'open' || state === 'ready') && <TimeLeft seconds={p.deadline - vault.now} />}
                    {state === 'checking' && <span role="status">{t('Checking on chain…', 'Zincirde kontrol ediliyor…', '正在链上检查…')}</span>}
                    {state === 'open' && signed && <span className="text-muted-foreground">{t('Waiting for the others.', 'Diğerleri bekleniyor.', '等待其他成员。')}</span>}
                    {state === 'ready' && me && <button type="button" className="btn btn-ink" disabled={busy} onClick={() => pay(p)} data-testid="button-mua-pay">{t('Send it (needs a wallet)', 'Gönder (cüzdan gerekir)', '发送（需要钱包）')}</button>}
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
                  {found && <PqCheck circle={circle} payment={p} verify={(key, signature) => verifyPrivatePayment(key, signature, { vault: circle.vault!, nonce: p.nonce, ref: p.ref!, to: found.to, handle: found.amount, deadline: p.deadline })} />}
                </li>
              );
            })}
          </ul>
        </Block>
      )}
    </>
  );
}
