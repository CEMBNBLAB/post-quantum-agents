// Configure a sample launch, sign its manifest with ML-DSA-65, and list it. Plus the list itself.
import { useState, type FormEvent } from 'react';
import { useListLaunches, useProposeLaunch } from '@workspace/api-client-react';
import { fromBase64, toBase64 } from '@workspace/hub-protocol';
import { manifestError, manifestId, signManifest, verifyManifest, type LaunchManifest } from '@workspace/hub-protocol/launchpad';
import { formatEther, keccak256, parseEther } from 'ethers';
import { Check, Download, X } from 'lucide-react';
import { Field } from '@/components/field';
import { CapBar, Stepper } from '@/components/launchpad/status';
import { launchKeys, VerifyLink, type Signed } from '@/components/launchpad/shared';
import { downloadJson } from '@/lib/download';
import { browserLocale, useLang } from '@/lib/i18n';
import { useKeys } from '@/lib/keys';

const START = { name: '', symbol: '', network: 'testnet', treasury: '', threshold: '2', members: '3', soft: '1', hard: '5', max: '0.5', days: '7', agent: '0.5' };

export function Builder() {
  const { t, lang } = useLang();
  const { unlock } = useKeys();
  const [form, setForm] = useState(START);
  const [built, setBuilt] = useState<(Signed & { manifest: LaunchManifest }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listed, setListed] = useState(false);
  const list = useListLaunches();
  const propose = useProposeLaunch();
  const set = (key: keyof typeof START) => (e: { target: { value: string } }) => { setForm((f) => ({ ...f, [key]: e.target.value })); setBuilt(null); setListed(false); };

  const problems: Record<string, string> = {
    name: t('Give the token a name (up to 40 characters).', 'Tokene bir ad ver (en fazla 40 karakter).', '为代币命名（最多 40 个字符）。'),
    symbol: t('The symbol is 2 to 10 letters or digits.', 'Sembol 2-10 harf ya da rakam olmalı.', '符号须为 2 到 10 个字母或数字。'),
    treasury: t('The treasury is a vault address, or empty.', 'Hazine bir kasa adresi olmalı ya da boş kalmalı.', '金库地址可填写，也可留空。'),
    threshold: t('Choose 2 to 5 members and at least 2 signatures, no more than the members.', '2-5 üye ve en az 2, üye sayısını aşmayan imza seç.', '选择 2 到 5 位成员，并设置至少 2 个签名，且不得超过成员人数。'),
    caps: t('Caps must be above zero; soft cap and per-wallet cap cannot exceed the hard cap.', 'Tutarlar sıfırdan büyük olmalı; alt hedef ve cüzdan limiti üst hedefi aşamaz.', '所有限额必须大于零；软顶和单钱包上限不能超过硬顶。'),
    window: t('The sale runs 1 to 90 days.', 'Satış 1-90 gün sürer.', '销售期为 1 到 90 天。'),
    agent: t('Enter the agent’s 30 day payout cap.', 'Ajanın 30 günlük ödeme tavanını gir.', '输入代理 30 天的付款上限。'),
  };

  const build = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const wei = (x: string) => {
      try {
        return parseEther(x.trim().replace(',', '.')).toString();
      } catch {
        return '';
      }
    };
    const now = Math.floor(Date.now() / 1000);
    const manifest: LaunchManifest = {
      name: form.name.trim(), symbol: form.symbol.trim().toUpperCase(), network: form.network as LaunchManifest['network'],
      treasury: form.treasury.trim().toLowerCase(), threshold: Number(form.threshold), members: Number(form.members),
      softCapWei: wei(form.soft), hardCapWei: wei(form.hard), maxPerWalletWei: wei(form.max),
      startTime: now + 86400, endTime: now + 86400 + Math.round(Number(form.days) * 86400), agentCapWei: wei(form.agent), issuedAt: now,
    };
    const bad = manifestError(manifest);
    if (bad) return setError(problems[bad] ?? bad);
    try {
      if (!(await unlock())) return;
      const keys = await launchKeys();
      const signature = signManifest(keys.secretKey, manifest);
      setBuilt({ manifest, publicKey: keys.publicKey, signature, digest: manifestId(manifest) });
      setListed(false);
    } catch {
      setError(t('This browser blocks storage, so your key cannot be saved.', 'Bu tarayıcı depolamayı engelliyor, anahtarın kaydedilemiyor.', '此浏览器禁止存储，因此无法保存你的密钥。'));
    }
  };

  const packed = () => ({ manifest: built!.manifest, publicKey: toBase64(built!.publicKey), signature: toBase64(built!.signature) });
  const submit = async () => {
    setError(null);
    try {
      await propose.mutateAsync({ data: packed() });
      setListed(true);
      await list.refetch();
    } catch {
      setError(t('The registry did not take it. A signature is accepted for 10 minutes: sign again and retry.', 'Kayıt defteri kabul etmedi. İmza 10 dakika geçerlidir: yeniden imzalayıp dene.', '注册表未接受。签名有效期为 10 分钟：重新签名后重试。'));
    }
  };

  const input = (key: keyof typeof START, label: string, props: Record<string, string> = {}) => (
    <Field id={`b-${key}`} label={label}><input id={`b-${key}`} className="field" value={form[key]} onChange={set(key)} data-testid={`input-build-${key}`} {...props} /></Field>
  );

  return (
    <>
      <form onSubmit={build} noValidate className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          {input('name', t('Token name', 'Token adı', '代币名称'), { maxLength: '40' })}
          {input('symbol', t('Symbol', 'Sembol', '符号'), { maxLength: '10' })}
          <Field id="b-network" label={t('Planned network', 'Planlanan ağ', '计划使用的网络')}><select id="b-network" className="field" value={form.network} onChange={set('network')}><option value="testnet">BSC Testnet</option><option value="mainnet">{t('BNB Chain mainnet (later)', 'BNB Chain ana ağ (sonra)', 'BNB Chain 主网（稍后）')}</option></select></Field>
          {input('soft', t('Soft cap (BNB)', 'Alt hedef (BNB)', '软顶（BNB）'), { inputMode: 'decimal' })}
          {input('hard', t('Hard cap (BNB)', 'Üst hedef (BNB)', '硬顶（BNB）'), { inputMode: 'decimal' })}
          {input('max', t('Cap per wallet (BNB)', 'Cüzdan başı tavan (BNB)', '单钱包上限（BNB）'), { inputMode: 'decimal' })}
          {input('threshold', t('Treasury signatures (M)', 'Hazine imzası (M)', '金库签名数（M）'), { inputMode: 'numeric' })}
          {input('members', t('Treasury members (N)', 'Hazine üyesi (N)', '金库成员数（N）'), { inputMode: 'numeric' })}
          {input('days', t('Sealed raise (days)', 'Gizli satış (gün)', '封闭式募资（天）'), { inputMode: 'numeric' })}
          {input('agent', t('Agent payout cap, 30 days (BNB)', 'Ajan ödeme tavanı, 30 gün (BNB)', '代理付款上限，30 天（BNB）'), { inputMode: 'decimal' })}
          <div className="sm:col-span-2">{input('treasury', t('Mua vault address (optional)', 'Mua kasa adresi (isteğe bağlı)', 'Mua 金库地址（可选）'), { placeholder: '0x…', spellCheck: 'false' })}</div>
        </div>
        {error && <p role="alert" className="bg-madder p-3 font-semibold text-paper" data-testid="status-build-error">{error}</p>}
        <button type="submit" className="btn btn-ink" data-testid="button-build-sign">{t('Sign the launch manifest (ML-DSA-65)', 'Lansman bildirimini imzala (ML-DSA-65)', '签署发行清单（ML-DSA-65）')}</button>
      </form>

      {built && (
        <div className="mt-6 border-2 border-ink bg-card p-5" data-testid="card-manifest">
          <p className="font-bold">{t('Signed. The sale would open in 24 hours.', 'İmzalandı. Satış 24 saat sonra açılacak şekilde ayarlandı.', '已签署。销售将在 24 小时后开放。')}</p>
          <p className="mt-2 text-sm">{t('Commitment hash (launch ID)', 'Taahhüt özeti (lansman kimliği)', '承诺哈希（发行 ID）')}</p>
          <p className="mono break-all text-xs" data-testid="text-manifest-id">{built.digest}</p>
          <pre className="mono mt-3 max-h-56 overflow-auto border border-ink/40 p-3 text-xs">{JSON.stringify(built.manifest, null, 2)}</pre>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-ink" onClick={submit} disabled={listed || propose.isPending} data-testid="button-build-list">{listed ? t('Listed below', 'Aşağıda listelendi', '已在下方列出') : t('List it publicly', 'Herkese açık listele', '公开列出')}</button>
            <VerifyLink signed={built} />
            <button type="button" className="link inline-flex min-h-11 items-center gap-2" onClick={() => downloadJson(JSON.stringify(packed(), null, 2), `${built.manifest.symbol}.pqa-launch.json`)}><Download className="size-4" /> {t('Download', 'İndir', '下载')}</button>
          </div>
          <p className="mt-2 text-sm text-muted-foreground">{t('Listing is public. It records a proposal; it does not create a sale on chain.', 'Listeleme herkese açıktır. Bir öneriyi kaydeder; zincirde satış açmaz.', '列表公开可见。这只会记录一项提案，不会在链上创建销售。')}</p>
        </div>
      )}

      <h3 className="display mt-12 text-2xl">{t('Proposed Pre-Sales', 'Önerilen ön satışlar', '拟议预售')}</h3>
      <p className="mt-1 max-w-[62ch] text-sm text-muted-foreground">{t('Unreviewed. A valid signature proves who holds the listing’s key, nothing about the project. This is not an offer to buy anything.', 'İncelenmemiştir. Geçerli imza yalnızca kaydı imzalayan anahtarı gösterir, proje hakkında bir şey söylemez. Satın alma teklifi değildir.', '未经审核。有效签名只能证明谁持有该列表项的密钥，无法证明项目的任何情况。这不是购买要约。')}</p>
      {list.isError && <p role="status" className="mt-3">{t('The registry could not be read.', 'Kayıt defteri okunamadı.', '无法读取注册表。')}</p>}
      {list.data?.length === 0 && <p className="mt-3" data-testid="text-launch-empty">{t('Nothing listed yet. Be the first.', 'Henüz kayıt yok. İlk sen ol.', '尚无列出内容。来做第一个吧。')}</p>}
      <ul className="mt-4 grid gap-4 md:grid-cols-2" data-testid="list-launches">
        {list.data?.map((entry) => {
          const m = entry.manifest as LaunchManifest;
          let valid = false;
          let key = '';
          try {
            const publicKey = fromBase64(entry.publicKey);
            valid = manifestId(m) === entry.launchId && verifyManifest(publicKey, fromBase64(entry.signature), m);
            key = keccak256(publicKey).slice(0, 14);
          } catch {
            // Shown as not verified.
          }
          return (
            <li key={entry.id} className="border-2 border-ink bg-card p-4">
              <p className="display break-words text-xl">{m.name} <span className="mono text-sm">{m.symbol}</span></p>
              <p className="text-sm font-bold">{m.network === 'mainnet' ? t('Planned for mainnet', 'Ana ağ için planlanıyor', '计划在主网上推出') : 'BSC Testnet'} · {m.threshold}/{m.members} Mua {m.treasury ? '' : t('(vault not created)', '(kasa kurulmadı)', '（尚未创建金库）')}</p>
              <p className="my-2 inline-block bg-rose px-2 py-0.5 text-xs font-bold">{t('Proposal: no sale on chain', 'Öneri: zincirde satış yok', '提案：链上没有销售')}</p>
              <div className="space-y-3"><Stepper phase="soon" /><CapBar soft={BigInt(m.softCapWei)} hard={BigInt(m.hardCapWei)} raised={0n} ceiling={0n} /></div>
              <p className="mono mt-2 text-xs">{formatEther(m.softCapWei)} / {formatEther(m.hardCapWei)} BNB · ≤ {formatEther(m.maxPerWalletWei)} · {new Date(m.startTime * 1000).toLocaleDateString(browserLocale(lang))} – {new Date(m.endTime * 1000).toLocaleDateString(browserLocale(lang))}</p>
              <p className={`mt-2 inline-flex items-center gap-1 text-sm font-semibold ${valid ? 'text-teal' : 'text-madder'}`}>{valid ? <Check className="size-4" /> : <X className="size-4" />}{valid ? t('Signature checked here', 'İmza burada doğrulandı', '已在此处验证签名') : t('Signature does not verify', 'İmza doğrulanmadı', '签名验证失败')} <span className="mono text-xs text-ink">{key}…</span></p>
            </li>
          );
        })}
      </ul>
    </>
  );
}
