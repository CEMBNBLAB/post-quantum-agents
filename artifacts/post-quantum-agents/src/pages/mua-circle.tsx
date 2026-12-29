import { useEffect, useMemo, useState, lazy, Suspense, type FormEvent } from 'react';
import { useParams } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { formatEther, getAddress, isAddress, parseEther } from 'ethers';
import { Check, Copy, Share2, Upload } from 'lucide-react';
import {
  getGetMuaCircleQueryKey, useApproveMuaPayment, useGetMuaCircle, useJoinMuaCircle, useProposeMuaPayment,
  useSetMuaTransaction, useSetMuaVault, type MuaCircle, type MuaPayment,
} from '@workspace/api-client-react';
import { toBase64 } from '@workspace/hub-protocol';
import { signDigest, signPayment, transactionRecordDigest, vaultRecordDigest, verifyPayment } from '@workspace/hub-protocol/circle';
import { Field } from '@/components/field';
import { Block, Explorer, TimeLeft } from '@/components/mua-shared';
import { MuaSays, type MuaMood } from '@/components/mua';
import { PqCheck, fingerprint } from '@/components/pq-check';
import { useLang, usePageMeta } from '@/lib/i18n';
import { KeyRotation } from '@/components/key-rotation';
import { Note, noteContext } from '@/components/note';
import { adoptNextSeed, ensureSeed, nextSeed, remember, restoreKey, storedName, storedSeed } from '@/lib/mua';
import { KeysPanel, useKeys } from '@/lib/keys';
import { canSeal, kemFields, sealNote } from '@/lib/notes';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';
import { deployVault, memberKeys, readVault, sendPayment } from '@/lib/onchain/circle';
import { testnetSigner } from '@/lib/onchain/signer';

// Private circles load the FHE libraries; open circles never do.
const PrivateVault = lazy(() => import('@/components/private-vault'));

const reader = testnetProvider();
const DAY = 24 * 60 * 60;

function toWei(value: string): bigint | null {
  try {
    const wei = parseEther(value.trim().replace(',', '.'));
    return wei > 0n ? wei : null;
  } catch {
    return null;
  }
}

const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

export default function MuaCirclePage() {
  const { id = '' } = useParams<{ id: string }>();
  const { t } = useLang();
  usePageMeta(t('Your shared wallet | Post-Quantum Agents', 'Ortak cüzdanın | Post-Quantum Agents', '你的共享钱包 | Post-Quantum Agents'), t('A shared wallet guarded by Mua, on BSC testnet.', 'BSC testnetinde Mua’nın koruduğu ortak cüzdan.', 'Mua 在 BSC 测试网上守护的共享钱包。'));

  const queryClient = useQueryClient();
  const query = useGetMuaCircle(id, { query: { queryKey: getGetMuaCircleQueryKey(id), refetchInterval: 5000 } });
  const circle = query.data;
  const update = (next: MuaCircle) => queryClient.setQueryData(getGetMuaCircleQueryKey(id), next);

  const join = useJoinMuaCircle();
  const setVault = useSetMuaVault();
  const propose = useProposeMuaPayment();
  const approve = useApproveMuaPayment();
  const setTransaction = useSetMuaTransaction();

  const { unlock, version, status: keyStatus } = useKeys();
  const seed = useMemo(() => storedSeed(id), [id, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const keys = useMemo(() => (seed ? memberKeys(seed) : null), [seed]);
  const publicKey = useMemo(() => (keys ? toBase64(keys.publicKey) : null), [keys]);
  const me = circle?.members.find((m) => m.publicKey === publicKey);

  // Once the circle lists the key this browser was waiting on, start using it.
  useEffect(() => {
    const next = nextSeed(id);
    if (next && circle?.members.some((m) => m.publicKey === toBase64(memberKeys(next).publicKey))) void adoptNextSeed(id);
  }, [id, circle?.members, version]);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [celebrate, setCelebrate] = useState(false);
  const deployKey = `pqa-mua-deploy-${id}`;
  const [deployTx, setDeployTx] = useState(() => stored(deployKey));
  const [form, setForm] = useState({ name: storedName(), funding: '0.002', to: '', amount: '0.0005', note: '' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const publicKeys = circle?.members.map((m) => m.publicKey) ?? [];
  const vaultQuery = useQuery({
    queryKey: ['mua-vault', circle?.vault, publicKeys.join()],
    queryFn: () => readVault(reader, circle!.vault!, publicKeys, circle!.threshold),
    enabled: !!circle?.vault && !circle.private,
    refetchInterval: 8000,
  });
  const vault = vaultQuery.data?.genuine ? vaultQuery.data : null;
  const inVault = !!me && !!vault && me.position < vault.size;

  useEffect(() => { if (circle && me) remember(circle); }, [circle?.id, me?.position]); // eslint-disable-line react-hooks/exhaustive-deps

  if (query.isError && !circle) {
    return <div className="wrap py-20"><MuaSays mood="worried">{t('I can’t find this circle. Check the invite link.', 'Bu kasayı bulamadım. Davet linkini kontrol et.', '找不到这个圈子。请检查邀请链接。')}</MuaSays></div>;
  }
  if (!circle) return <p className="wrap py-20" role="status">{t('Loading…', 'Yükleniyor…', '正在加载…')}</p>;

  const explain = (e: unknown) => {
    const err = e as { code?: string | number; message?: string; data?: { error?: string }; info?: { error?: { code?: number } } };
    if (err.message === 'NO_WALLET') return t('No browser wallet found. Open this page inside MetaMask or Binance Wallet.', 'Tarayıcı cüzdanı bulunamadı. Sayfayı MetaMask veya Binance Wallet içinde aç.', '未找到浏览器钱包。请在 MetaMask 或 Binance Wallet 中打开此页面。');
    if (err.code === 'ACTION_REJECTED' || err.code === 4001 || err.info?.error?.code === 4001) return t('You cancelled the request in your wallet.', 'Cüzdandaki isteği iptal ettin.', '你已在钱包中取消此请求。');
    if (err.message === 'WRONG_NETWORK') return t('Switch your wallet to BSC testnet.', 'Cüzdanında BSC testnetine geç.', '请将钱包切换到 BSC 测试网。');
    if (err.code === 'INSUFFICIENT_FUNDS') return t('Not enough tBNB in your wallet. Get some from the faucet.', 'Cüzdanında yeterli tBNB yok. Faucet’ten al.', '你的钱包中 tBNB 不足。请从水龙头获取一些。');
    if (err.data?.error === 'invite_expired') return t('This invite link has expired. Ask the circle to start a new one.', 'Bu davet linkinin süresi dolmuş. Ekipten yeni bir kasa açmasını iste.', '此邀请链接已过期。请让圈子重新生成邀请链接。');
    if (err.data?.error === 'circle_full') return t('This circle already has five people.', 'Bu kasada zaten beş kişi var.', '这个圈子已经有五个人了。');
    return t('That did not go through. Try again.', 'İşlem tamamlanmadı. Yeniden dene.', '操作未能完成。请重试。');
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setCelebrate(false);
    try {
      await work();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };

  const joinCircle = (e: FormEvent) => {
    e.preventDefault();
    const name = form.name.trim();
    if (!name) return setError(t('Enter your name.', 'Adını yaz.', '请输入你的名字。'));
    void run(async () => {
      if (!(await unlock())) return;
      const own = await ensureSeed(id);
      const viewer = circle.private ? (await import('@/lib/onchain/private')).viewAddress(own) : undefined;
      update(await join.mutateAsync({ circleId: id, data: { name, publicKey: toBase64(memberKeys(own).publicKey), viewer, ...kemFields(own) } }));
      remember(circle, name);
    });
  };

  const restore = async (file: File | undefined) => {
    if (!file) return;
    if (!(await unlock())) return;
    if (storedSeed(id) && !window.confirm(t('Replace the key this browser uses for this circle? Download the current one first.', 'Bu tarayıcının bu kasa için kullandığı anahtar değiştirilsin mi? Önce mevcut olanı indir.', '要替换此浏览器用于这个圈子的密钥吗？请先下载当前密钥。'))) return;
    try {
      await restoreKey(await file.text(), id);
      setError(null);
    } catch {
      setError(t('That file is not a Mua key.', 'Bu dosya bir Mua anahtarı değil.', '该文件不是 Mua 密钥。'));
    }
  };

  const invite = window.location.href.split(/[?#]/)[0]!;
  const share = async () => {
    try {
      if (navigator.share) return await navigator.share({ title: `Mua · ${circle.name}`, url: invite });
      await navigator.clipboard.writeText(invite);
      setCopied(true);
    } catch {
      // Sharing was closed or blocked; the link stays selectable.
    }
  };

  const deploy = () => run(async () => {
    let hash = deployTx;
    if (!hash) {
      const funding = toWei(form.funding);
      if (!funding) return setError(t('Enter a starting balance above zero.', 'Sıfırdan büyük bir başlangıç bakiyesi gir.', '请输入大于零的初始余额。'));
      const signer = await testnetSigner();
      hash = await deployVault(signer, publicKeys, circle.threshold, funding);
      localStorage.setItem(deployKey, hash);
      setDeployTx(hash);
    }
    let address: string | null;
    try {
      address = await confirm(reader, hash);
    } catch (e) {
      // A reverted deployment returns the funds; allow another try.
      if ((await reader.getTransactionReceipt(hash))?.status === 0) {
        localStorage.removeItem(deployKey);
        setDeployTx(null);
      }
      throw e;
    }
    const vaultAddress = getAddress(address!);
    const signature = toBase64(signDigest(keys!.secretKey, vaultRecordDigest(id, vaultAddress)));
    update(await setVault.mutateAsync({ circleId: id, data: { vault: vaultAddress, position: me!.position, signature } }));
    setCelebrate(true);
  });

  const topUp = () => run(async () => {
    const amount = toWei(form.funding);
    if (!amount) return;
    const signer = await testnetSigner();
    await confirm(reader, (await signer.sendTransaction({ to: circle.vault!, value: amount })).hash);
    await vaultQuery.refetch();
  });

  const proposePayment = (e: FormEvent) => {
    e.preventDefault();
    const value = toWei(form.amount);
    if (!vault || !me || !keys) return;
    if (!isAddress(form.to.trim()) || !value) return setError(t('Enter a valid address and an amount above zero.', 'Geçerli bir adres ve sıfırdan büyük bir tutar gir.', '请输入有效地址和大于零的金额。'));
    void run(async () => {
      const payment = { nonce: vault.nonce, to: getAddress(form.to.trim()), value: value.toString(), deadline: vault.now + DAY };
      const signature = toBase64(signPayment(keys.secretKey, { vault: circle.vault!, ...payment }));
      const text = form.note.trim();
      const note = text && canSeal(circle.members) ? await sealNote(text, circle.members, noteContext(circle.vault!, payment)) : '';
      update(await propose.mutateAsync({ circleId: id, data: { ...payment, note, position: me.position, signature } }));
      setForm((f) => ({ ...f, note: '' }));
    });
  };

  const sign = (p: MuaPayment) => run(async () => {
    const signature = toBase64(signPayment(keys!.secretKey, { vault: circle.vault!, nonce: p.nonce, to: p.to, value: p.value, deadline: p.deadline }));
    update(await approve.mutateAsync({ circleId: id, paymentId: p.id, data: { position: me!.position, signature } }));
    setCelebrate(true);
  });

  const pay = (p: MuaPayment) => run(async () => {
    if (vault!.balance < BigInt(p.value)) return setError(t('The vault does not hold that much. Top it up first.', 'Kasada o kadar bakiye yok. Önce bakiye ekle.', '金库余额不足。请先充值。'));
    const signer = await testnetSigner();
    const approvals = p.approvals.slice(0, circle.threshold).map((a) => ({
      member: a.position, publicKey: circle.members[a.position]!.publicKey, signature: a.signature,
    }));
    const hash = await sendPayment(signer, circle.vault!, { approvals, to: p.to, value: p.value, deadline: p.deadline });
    await confirm(reader, hash);
    const record = toBase64(signDigest(keys!.secretKey, transactionRecordDigest(id, p.id, hash)));
    update(await setTransaction.mutateAsync({ circleId: id, paymentId: p.id, data: { txHash: hash, position: me!.position, signature: record } }));
    await vaultQuery.refetch();
    setCelebrate(true);
  });

  const status = (p: MuaPayment) => {
    if (!vault) return 'unknown';
    if (p.nonce < vault.nonce) return p.txHash ? 'paid' : 'closed';
    if (p.deadline < vault.now) return 'expired';
    return p.approvals.length >= circle.threshold ? 'ready' : 'open';
  };

  const missing = Math.max(0, circle.threshold - circle.members.length);
  const waitingForMe = !!vault && inVault && circle.payments.some((p) => status(p) === 'open' && !p.approvals.some((a) => a.position === me!.position));

  let mood: MuaMood = 'hello';
  let line: string;
  if (error) [mood, line] = ['worried', error];
  else if (busy) [mood, line] = ['think', t('Working on it… confirm in your wallet if asked.', 'Hallediyorum… istenirse cüzdanında onayla.', '正在处理…如有提示，请在钱包中确认。')];
  else if (celebrate) [mood, line] = ['happy', t('Done! Well signed, team.', 'Oldu! Eline sağlık ekip.', '完成！签得漂亮，大家。')];
  else if (vaultQuery.data && !vaultQuery.data.genuine) [mood, line] = ['worried', t('This vault does not match your circle. Do not send anything to it.', 'Bu kasa ekibinle uyuşmuyor. İçine hiçbir şey gönderme.', '这个金库与该圈子不匹配。请勿向其中转入任何资产。')];
  else if (keyStatus === 'locked') line = t('Unlock your keys below so I know who you are.', 'Kim olduğunu bilmem için aşağıdan anahtarlarının kilidini aç.', '请在下方解锁密钥，让我知道你是谁。');
  else if (!me) line = circle.vault
    ? t('This vault is already locked to its members. If you are one, restore your key below.', 'Bu kasa üyelerine kilitlendi. Üyeysen aşağıdan anahtarını geri yükle.', '这个金库已锁定，仅限其成员使用。如果你是成员，请在下方恢复密钥。')
    : t(`You are invited to “${circle.name}”! Write your name and join.`, `“${circle.name}” kasasına davetlisin! Adını yaz ve katıl.`, `你受邀加入“${circle.name}”！请输入姓名并加入。`);
  else if (!circle.vault) [mood, line] = missing
    ? ['think', t(`We need ${missing} more. Send the invite link!`, `${missing} kişi daha lazım. Davet linkini gönder!`, `还需要 ${missing} 人。把邀请链接发出去吧！`)]
    : ['hello', t('Enough people are here. Once everyone has joined, create the vault. Nobody can be added later.', 'Yeterli kişi var. Herkes katılınca kasayı kur. Sonradan kimse eklenemez.', '人数已经足够。等所有人加入后，就可以创建金库。之后无法再添加成员。')];
  else if (waitingForMe) [mood, line] = ['think', t('A payment is waiting for your signature. Check the address and amount first.', 'Bir ödeme imzanı bekliyor. Önce adresi ve tutarı kontrol et.', '有一笔付款正在等待你的签名。请先检查地址和金额。')];
  else line = t('The vault is safe with me. Propose a payment whenever you like.', 'Kasa bende güvende. İstediğin zaman ödeme öner.', '金库由我守护，很安全。随时可以发起付款。');

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap grid gap-6 py-8 lg:grid-cols-2 lg:items-center">
          <div>
            <h1 className="display break-words text-4xl sm:text-5xl" data-testid="text-circle-name">{circle.name}</h1>
            <p className="mt-3 font-semibold">{t(`${circle.threshold} signatures per payment · BSC testnet, test money only`, `Ödeme başına ${circle.threshold} imza · BSC testneti, yalnızca test parası`, `每笔付款需要 ${circle.threshold} 个签名 · BSC 测试网，仅供测试使用`)}
              {circle.private && t(' · amounts encrypted', ' · tutarlar şifreli', ' · 金额已加密')}</p>
          </div>
          <MuaSays mood={mood}>{line}</MuaSays>
        </div>
      </div>

      <div className="wrap max-w-[56rem] py-4 lg:py-8">
        <KeysPanel className="my-4" />
        <Block title={t('Members', 'Üyeler', '成员')}>
          <ul className="border-t border-ink/40" data-testid="list-mua-members">
            {circle.members.map((m) => (
              <li key={m.position} className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-ink/40 py-2">
                <span>
                  <span className="block break-all font-bold">{m.name}{m.position === me?.position && ` (${t('you', 'sen', '你')})`}</span>
                  <span className="mono block text-xs" data-testid="text-mua-fingerprint">{t('Key', 'Anahtar', '密钥')} {fingerprint(m.publicKey)}</span>
                </span>
                {vault && <span className="text-sm text-muted-foreground">{m.position < vault.size ? t('in the vault', 'kasada', '在金库中') : t('joined too late, not in the vault', 'geç katıldı, kasada değil', '加入过晚，不在金库中')}</span>}
              </li>
            ))}
          </ul>
          <p className="mt-3 max-w-[60ch] text-sm text-muted-foreground">{t('Each code identifies a post-quantum public key. Before creating the vault, compare them with your teammates by phone or in person, so nobody’s key has been swapped.', 'Her kod bir post-quantum açık anahtarı tanımlar. Kasayı kurmadan önce kimsenin anahtarı değiştirilmemiş mi diye kodları ekiple telefonda ya da yüz yüze karşılaştırın.', '每个代码都对应一个后量子公钥。创建金库前，请通过电话或当面与队友核对这些代码，确保没有人的密钥被调换。')}</p>

          {!me && !circle.vault && (
            <form onSubmit={joinCircle} noValidate className="mt-5 flex flex-wrap items-end gap-4">
              <Field id="j-name" label={t('Your name', 'Senin adın', '你的名字')}><input id="j-name" className="field" maxLength={32} value={form.name} onChange={set('name')} data-testid="input-mua-join" /></Field>
              <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-mua-join">{t('Join the circle', 'Kasaya katıl', '加入圈子')}</button>
            </form>
          )}

          {(!circle.vault || me) && (
            <div className="mt-5">
              <button type="button" className="btn btn-line" onClick={share} data-testid="button-mua-share">
                {copied ? <Copy className="size-5" /> : <Share2 className="size-5" />}{copied ? t('Link copied', 'Link kopyalandı', '链接已复制') : circle.vault ? t('Share the circle link', 'Kasa linkini paylaş', '分享圈子链接') : t('Share the invite link', 'Davet linkini paylaş', '分享邀请链接')}
              </button>
              <p className="mono mt-3 select-all break-all text-sm" data-testid="text-mua-invite">{invite}</p>
              <p className="mt-2 text-sm text-muted-foreground">{circle.vault
                ? t('Members use this link to come back. Others can look, but cannot sign.', 'Üyeler bu linkle geri döner. Başkaları bakabilir ama imzalayamaz.', '成员通过此链接返回。其他人可以查看，但不能签名。')
                : t('Anyone with this link can join until the vault is created. Check the names first.', 'Kasa kurulana kadar bu linke sahip olan katılabilir. Kurmadan önce isimleri kontrol et.', '创建金库前，任何拥有此链接的人都可以加入。请先核对姓名。')}</p>
              {!circle.vault && circle.inviteExpiresAt && (
                <p className="mt-1 text-sm font-semibold">{new Date(circle.inviteExpiresAt) > new Date()
                  ? t(`New members can join until ${new Date(circle.inviteExpiresAt).toLocaleString()}.`, `Yeni üyeler ${new Date(circle.inviteExpiresAt).toLocaleString('tr-TR')} tarihine kadar katılabilir.`, `新成员可以在 ${new Date(circle.inviteExpiresAt).toLocaleString('zh-CN')} 前加入。`)
                  : t('The invite has expired: nobody new can join.', 'Davetin süresi doldu: yeni kimse katılamaz.', '邀请已过期：无法再加入新成员。')}</p>
              )}
            </div>
          )}

          <div className="mt-6 flex flex-wrap items-center gap-4">
            <label className="link inline-flex min-h-11 cursor-pointer items-center gap-2">
              <Upload className="size-4" /> {t('Restore an old mua-key.json', 'Eski mua-key.json yükle', '导入旧的 mua-key.json')}
              <input type="file" accept="application/json,.json" className="sr-only" onChange={(e) => void restore(e.target.files?.[0])} data-testid="input-mua-restore" />
            </label>
          </div>
          {me && <p className="mt-3 max-w-[60ch] bg-rose p-4 text-sm leading-relaxed">{t('Your key is encrypted in this browser with your passphrase. Download the backup above: without the key or its backup you cannot sign.', 'Anahtarın bu tarayıcıda parolanla şifreli durur. Yukarıdan yedeğini indir: anahtar ya da yedeği olmadan imzalayamazsın.', '你的密钥使用密码短语加密后保存在此浏览器中。请在上方下载备份：没有密钥或备份就无法签名。')}</p>}
        </Block>

        {circle.private ? (
          <Suspense fallback={<p role="status">{t('Loading encryption tools…', 'Şifreleme araçları yükleniyor…', '正在加载加密工具…')}</p>}>
            <PrivateVault
              circle={circle} me={me} seed={seed} secretKey={keys?.secretKey ?? null} busy={busy} run={run} update={update}
              fail={setError} celebrate={() => setCelebrate(true)}
            />
          </Suspense>
        ) : (
          <>
        <Block title={t('Vault', 'Kasa', '金库')}>
          {!circle.vault ? (
            <>
              <p className="max-w-[60ch]">{t('One member with a wallet creates the vault and pays the gas. The others need no wallet.', 'Cüzdanı olan bir üye kasayı kurar ve gas öder. Diğerlerine cüzdan gerekmez.', '一名拥有钱包的成员创建金库并支付 Gas。其他人不需要钱包。')}{' '}
                <a className="link" href={TESTNET.faucet} target="_blank" rel="noopener noreferrer">{t('Get tBNB', 'tBNB al', '获取 tBNB')}</a>
              </p>
              <div className="mt-4 flex flex-wrap items-end gap-4">
                {!deployTx && <Field id="v-funding" label={t('Starting balance (tBNB)', 'Başlangıç bakiyesi (tBNB)', '初始余额（tBNB）')}><input id="v-funding" className="field mono" inputMode="decimal" value={form.funding} onChange={set('funding')} data-testid="input-mua-funding" /></Field>}
                <button type="button" className="btn btn-ink" onClick={deploy} disabled={busy || !me || missing > 0} data-testid="button-mua-deploy">
                  {deployTx ? t('Check the deployment', 'Kurulumu kontrol et', '检查部署情况') : t('Create the vault', 'Kasayı kur', '创建金库')}
                </button>
              </div>
            </>
          ) : vault ? (
            <>
              <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
                <div><dt className="text-sm text-muted-foreground">{t('Balance', 'Bakiye', '余额')}</dt><dd className="mono font-semibold" data-testid="text-mua-balance">{formatEther(vault.balance)} tBNB</dd></div>
                <div><dt className="text-sm text-muted-foreground">{t('Vault contract (send tBNB here to add money)', 'Kasa kontratı (para eklemek için buraya tBNB gönder)', '金库合约（向此处发送 tBNB 以充值）')}</dt><dd><Explorer path="address" value={circle.vault} /></dd></div>
              </dl>
              <p className="mono mt-1 select-all break-all text-xs">{circle.vault}</p>
              <button type="button" className="btn btn-line mt-4" disabled={busy} onClick={topUp} data-testid="button-mua-topup">{t(`Add ${form.funding} tBNB`, `${form.funding} tBNB ekle`, `充值 ${form.funding} tBNB`)}</button>
            </>
          ) : (
            <p role="status">{vaultQuery.data ? t('The recorded contract failed the check.', 'Kayıtlı kontrat doğrulamayı geçemedi.', '记录的合约未通过检查。') : t('Reading the vault from BSC testnet…', 'Kasa BSC testnetinden okunuyor…', '正在从 BSC 测试网读取金库…')}</p>
          )}
        </Block>

        {vault && (
          <Block title={t('Payments', 'Ödemeler', '付款')}>
            {inVault && (
              <form onSubmit={proposePayment} noValidate className="mb-8 space-y-4">
                <Field id="p-to" label={t('Pay to (address)', 'Kime (adres)', '付款至（地址）')}><input id="p-to" className="field mono !text-sm" spellCheck={false} placeholder="0x…" value={form.to} onChange={set('to')} data-testid="input-mua-to" /></Field>
                <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
                  <Field id="p-amount" label={t('Amount (tBNB)', 'Tutar (tBNB)', '金额（tBNB）')}><input id="p-amount" className="field mono" inputMode="decimal" value={form.amount} onChange={set('amount')} data-testid="input-mua-amount" /></Field>
                  <Field id="p-note" label={canSeal(circle.members) ? t('What is it for? (only members can read)', 'Ne için? (yalnızca üyeler okur)', '付款用途是什么？（仅成员可见）') : t('Notes are off: this circle has no encryption keys', 'Not kapalı: bu kasada şifreleme anahtarı yok', '备注功能已关闭：这个圈子没有加密密钥')}><input id="p-note" className="field" maxLength={120} disabled={!canSeal(circle.members)} value={form.note} onChange={set('note')} data-testid="input-mua-note" /></Field>
                </div>
                <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-mua-propose">{t('Sign and propose', 'İmzala ve öner', '签名并发起')}</button>
              </form>
            )}
            {circle.payments.length === 0 && <p className="text-muted-foreground">{t('No payments yet.', 'Henüz ödeme yok.', '暂无付款。')}</p>}
            <ul className="space-y-4" data-testid="list-mua-payments">
              {circle.payments.map((p) => {
                const state = status(p);
                const signed = p.approvals.some((a) => a.position === me?.position);
                const names = p.approvals.map((a) => circle.members[a.position]?.name).join(', ');
                return (
                  <li key={p.id} className="border-2 border-ink p-4" data-testid={`card-payment-${state}`}>
                    <p className="display text-2xl">{formatEther(p.value)} tBNB</p>
                    <p className="mono mt-1 select-all break-all text-sm">{p.to}</p>
                    <Note payment={p} vault={circle.vault!} seed={seed} position={me?.position} />
                    <p className="mt-2 text-sm font-semibold">{t('Signed', 'İmzalayan', '已签名')} {p.approvals.length}/{circle.threshold}: {names}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      {state === 'open' && inVault && !signed && <button type="button" className="btn btn-ink" disabled={busy} onClick={() => sign(p)} data-testid="button-mua-sign">{t('Sign', 'İmzala', '签名')}</button>}
                      {(state === 'open' || state === 'ready') && <TimeLeft seconds={p.deadline - vault.now} />}
                      {state === 'open' && signed && <span className="text-muted-foreground">{t('Waiting for the others.', 'Diğerleri bekleniyor.', '等待其他成员。')}</span>}
                      {state === 'ready' && me && <button type="button" className="btn btn-ink" disabled={busy} onClick={() => pay(p)} data-testid="button-mua-pay">{t('Send it (needs a wallet)', 'Gönder (cüzdan gerekir)', '发送（需要钱包）')}</button>}
                      {state === 'paid' && <><span className="flex items-center gap-2 bg-teal px-3 py-2 font-bold text-paper"><Check className="size-4" />{t('Paid', 'Ödendi', '已支付')}</span><Explorer path="tx" value={p.txHash!} /></>}
                      {state === 'closed' && <span className="text-muted-foreground">{t('Closed: another payment went through first.', 'Kapandı: önce başka bir ödeme gerçekleşti.', '已关闭：另一笔付款先行完成。')}</span>}
                      {state === 'expired' && <span className="text-muted-foreground">{t('Expired after 24 hours.', '24 saat dolduğu için süresi geçti.', '24 小时后已过期。')}</span>}
                    </div>
                    <PqCheck circle={circle} payment={p} verify={(key, signature) => verifyPayment(key, signature, { vault: circle.vault!, nonce: p.nonce, to: p.to, value: p.value, deadline: p.deadline })} />
                  </li>
                );
              })}
            </ul>
          </Block>
        )}
          </>
        )}
        {circle.vault && (
          <KeyRotation circle={circle} me={me} secretKey={keys?.secretKey ?? null} busy={busy} run={run} update={update} celebrate={() => setCelebrate(true)} />
        )}
      </div>
    </>
  );
}
