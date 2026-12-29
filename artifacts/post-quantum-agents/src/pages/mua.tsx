import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { useCreateMuaCircle } from '@workspace/api-client-react';
import { toBase64 } from '@workspace/hub-protocol';
import { Field } from '@/components/field';
import { MuaSays } from '@/components/mua';
import { useLang, usePageMeta } from '@/lib/i18n';
import { KeysPanel, useKeys } from '@/lib/keys';
import { ensureSeed, myCircles, remember, storedName } from '@/lib/mua';
import { kemFields } from '@/lib/notes';
import { memberKeys } from '@/lib/onchain/circle';

export default function MuaPage() {
  const { t } = useLang();
  usePageMeta(
    t('Shared Wallets | Post-Quantum Agents', 'Ortak Cüzdanlar | Post-Quantum Agents', '共享钱包 | Post-Quantum Agents'),
    t('A wallet several people control together: transfers go out only when enough members approve, optionally with private amounts. BNB testnet.', 'Birkaç kişinin birlikte yönettiği cüzdan: transferler ancak yeterli sayıda üye onaylayınca çıkar; tutarlar istersen gizli kalır. BNB testnet.', '多人共同管理的钱包：只有获得足够多成员批准后，转账才会发出；金额也可以选择保密。BNB 测试网。'),
  );
  const [, navigate] = useLocation();
  const create = useCreateMuaCircle();
  const { unlock } = useKeys();
  const [form, setForm] = useState({ circle: '', you: storedName(), threshold: 2, private: true, inviteHours: 0 });
  const [error, setError] = useState<string | null>(null);
  const [circles] = useState(myCircles);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const name = form.circle.trim();
    const you = form.you.trim();
    if (!name || !you) return setError(t('Give the circle and yourself a name.', 'Kasaya ve kendine bir ad ver.', '给圈子和自己起个名字。'));
    let publicKey: string;
    let viewer: string | undefined;
    let kem: ReturnType<typeof kemFields>;
    try {
      if (!(await unlock())) return;
      const seed = await ensureSeed();
      kem = kemFields(seed);
      publicKey = toBase64(memberKeys(seed).publicKey);
      if (form.private) viewer = (await import('@/lib/onchain/private')).viewAddress(seed);
    } catch {
      return setError(t('This browser blocks storage, so your key cannot be saved.', 'Bu tarayıcı depolamayı engelliyor, anahtarın kaydedilemiyor.', '此浏览器禁止存储，因此无法保存你的密钥。'));
    }
    try {
      const circle = await create.mutateAsync({ data: { name, threshold: form.threshold, private: form.private, inviteHours: form.inviteHours || undefined, member: { name: you, publicKey, viewer, ...kem } } });
      remember(circle, you);
      navigate(`/mua/${circle.id}`);
    } catch {
      setError(t('The circle could not be created. Try again.', 'Kasa oluşturulamadı. Yeniden dene.', '无法创建圈子。请重试。'));
    }
  };

  const steps = [
    t('Start a circle and send the invite link to your friends.', 'Kasayı aç, davet linkini arkadaşlarına gönder.', '创建圈子，并把邀请链接发给朋友。'),
    t('Each person joins with a post-quantum key made in their own browser.', 'Herkes kendi tarayıcısında oluşan post-quantum anahtarla katılır.', '每个人都使用在自己浏览器中生成的后量子密钥加入。'),
    t('One of you deploys the vault. Payments leave only when enough of you sign.', 'Üyelerden biri kasayı zincire kurar. Ödeme ancak yeterince kişi imzalayınca çıkar.', '由其中一人部署金库。只有获得足够多人的签名后，付款才会发出。'),
  ];

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap grid gap-8 py-10 lg:grid-cols-2 lg:items-center lg:py-14">
          <div>
            <h1 className="display text-4xl sm:text-6xl">{t('Shared Wallets', 'Ortak Cüzdanlar', '共享钱包')}</h1>
            <p className="mt-2 text-lg font-bold">{t('Shared Wallets, guarded by Mua', 'Mua’nın koruduğu Ortak Cüzdanlar', 'Mua 守护的共享钱包')}</p>
            <p className="mt-4 max-w-[52ch] text-lg leading-relaxed">{t('A shared wallet is one that several people control together: a transfer goes out only when enough of them approve it, and amounts can optionally be kept private.', 'Ortak cüzdan, birkaç kişinin birlikte yönettiği cüzdandır: transfer ancak yeterli sayıda kişi onaylayınca çıkar; istersen tutarlar gizli tutulur.', '共享钱包由多人共同管理：只有获得足够多成员批准后，转账才会发出；金额也可以选择保密。')}</p>
            <p className="mt-3 max-w-[52ch] text-sm leading-relaxed">{t('Good for a trip fund, a club or a small team. Friends sign in their browser, without a wallet or gas. BSC testnet only; the contract is unaudited, so never send real BNB.', 'Tatil kumbarası, topluluk ya da küçük ekipler için. Arkadaşların cüzdan ve gas olmadan, tarayıcıda imzalar. Yalnızca BSC testneti; sözleşme denetlenmedi, asla gerçek BNB gönderme.', '适合旅行基金、社团或小团队。朋友们无需钱包或 Gas，就能在浏览器中签名。仅限 BSC 测试网；合约未经审计，切勿发送真实 BNB。')}</p>
          </div>
          <MuaSays mood="hello">{t('Hi, I’m Mua! I guard your circle’s vault. Let’s start one together.', 'Merhaba, ben Mua! Kasanı ben beklerim. Hadi birlikte kuralım.', '嗨，我是 Mua！我会守护你们圈子的金库。我们一起创建一个吧。')}</MuaSays>
        </div>
      </div>

      <div className="wrap grid gap-12 py-10 lg:grid-cols-[1.2fr_1fr] lg:py-14">
        <form onSubmit={submit} noValidate className="space-y-5">
          <h2 className="display text-2xl sm:text-3xl">{t('Start a circle', 'Kasa aç', '创建圈子')}</h2>
          {error && <p role="alert" className="bg-madder p-4 font-semibold text-paper" data-testid="status-mua-error">{error}</p>}
          <Field id="m-circle" label={t('Circle name', 'Kasa adı', '圈子名称')}><input id="m-circle" className="field" maxLength={32} value={form.circle} onChange={(e) => setForm({ ...form, circle: e.target.value })} data-testid="input-mua-circle" /></Field>
          <Field id="m-you" label={t('Your name', 'Senin adın', '你的名字')}><input id="m-you" className="field" maxLength={32} value={form.you} onChange={(e) => setForm({ ...form, you: e.target.value })} data-testid="input-mua-name" /></Field>
          <Field id="m-threshold" label={t('Signatures needed for a payment', 'Ödeme için gereken imza', '付款所需签名数')} hint={t('Up to 5 people can join. This cannot be changed later.', 'En fazla 5 kişi katılabilir. Sonradan değiştirilemez.', '最多可有 5 人加入，之后无法更改。')}>
            <select id="m-threshold" className="field" value={form.threshold} onChange={(e) => setForm({ ...form, threshold: Number(e.target.value) })} data-testid="select-mua-threshold">
              {[2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          <Field id="m-invite" label={t('The invite link accepts new members for', 'Davet linki ne kadar süre yeni üye kabul etsin', '邀请链接接受新成员的期限')}>
            <select id="m-invite" className="field" value={form.inviteHours} onChange={(e) => setForm({ ...form, inviteHours: Number(e.target.value) })} data-testid="select-mua-invite">
              <option value={0}>{t('Until the vault is created', 'Kasa kurulana kadar', '直到金库创建为止')}</option>
              <option value={24}>{t('24 hours', '24 saat', '24 小时')}</option>
              <option value={168}>{t('7 days', '7 gün', '7 天')}</option>
            </select>
          </Field>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 border-2 border-ink p-4">
            <input type="checkbox" className="mt-1 size-5 shrink-0 accent-ink" checked={form.private} onChange={(e) => setForm({ ...form, private: e.target.checked })} data-testid="checkbox-mua-private" />
            <span>
              <span className="block font-bold">{t('Private vault', 'Gizli kasa', '私密金库')}</span>
              <span className="block text-sm text-muted-foreground">{t('Balance and amounts are encrypted with Zama FHE and held as test cUSDC. Unticked: a plain tBNB vault.', 'Bakiye ve tutarlar Zama FHE ile şifrelenir, test cUSDC tutulur. İşaretsizse: açık bir tBNB kasası.', '余额和金额使用 Zama FHE 加密，并以测试 cUSDC 持有。若不勾选：则创建普通 tBNB 金库。')}</span>
            </span>
          </label>
          <button type="submit" className="btn btn-ink" disabled={create.isPending} data-testid="button-mua-create">{t('Start the circle', 'Kasayı aç', '创建圈子')}</button>
        </form>

        <div>
          <KeysPanel className="mb-8" />
          <ol className="border-t-2 border-ink">
            {steps.map((s, i) => (
              <li key={s} className="flex gap-4 border-b-2 border-ink py-4 leading-relaxed"><span className="display text-2xl text-madder">{i + 1}</span>{s}</li>
            ))}
          </ol>
          {circles.length > 0 && (
            <>
              <h2 className="display mt-8 text-2xl">{t('Your circles', 'Kasaların', '你的圈子')}</h2>
              <ul className="mt-3">
                {circles.map((c) => <li key={c.id}><Link href={`/mua/${c.id}`} className="link inline-flex min-h-11 items-center">{c.name}</Link></li>)}
              </ul>
            </>
          )}
        </div>
      </div>
    </>
  );
}
