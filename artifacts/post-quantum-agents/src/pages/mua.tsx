import { useState, type FormEvent } from 'react';
import { Link, useLocation } from 'wouter';
import { Lock, Scale, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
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
    t('A wallet several people control together: transfers go out only when enough members approve, with encrypted limits and sealed counter-offers on BNB testnet.', 'Birkaç kişinin birlikte yönettiği cüzdan: transferler ancak yeterli üye onaylayınca çıkar; şifreli limit ve kapalı karşı teklif destekler. BNB testnet.', '多人共同管理的钱包：获得足够成员批准后才会发出转账，在 BNB 测试网上支持加密限额与密封还价。'),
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
            <p className="mt-2 text-lg font-bold">{t('Shared Wallets, guarded by Mua (v6)', 'Mua’nın koruduğu Ortak Cüzdanlar (v6)', 'Mua 守护的共享钱包（v6）')}</p>
            <p className="mt-4 max-w-[52ch] text-lg leading-relaxed">{t('A shared wallet is one that several people control together: a transfer goes out only when enough of them approve it, and amounts can be kept private with Zama FHE.', 'Ortak cüzdan, birkaç kişinin birlikte yönettiği cüzdandır: transfer ancak yeterli sayıda kişi onaylayınca çıkar; tutarlar Zama FHE ile gizli tutulabilir.', '共享钱包由多人共同管理：只有获得足够多成员批准后，转账才会发出；金额可通过 Zama FHE 保密。')}</p>
            <p className="mt-3 max-w-[52ch] text-sm leading-relaxed">{t('Good for a trip fund, a club or a small team. Friends sign in their browser, without a wallet or gas. BSC testnet only; the contract is unaudited, so never send real BNB.', 'Tatil kumbarası, topluluk ya da küçük ekipler için. Arkadaşların cüzdan ve gas olmadan, tarayıcıda imzalar. Yalnızca BSC testneti; sözleşme denetlenmedi, asla gerçek BNB gönderme.', '适合旅行基金、社团或小团队。朋友们无需钱包或 Gas，就能在浏览器中签名。仅限 BSC 测试网；合约未经审计，切勿发送真实 BNB。')}</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/mua/sandbox" className="btn btn-ink" data-testid="link-mua-sandbox">
                <Sparkles className="size-4" aria-hidden="true" />
                {t('Try 30-Second Judge Sandbox (No Wallet)', '30 Saniyelik Jüri Test Ortamı (Cüzdansız)', '体验 30 秒评委沙盒（无需钱包）')}
              </Link>
              <Link href="/mua/judges" className="btn btn-line">
                {t('Judges Proof (v6 Testnet)', 'Jüri Kanıtları (v6 Testnet)', '评委验证（v6 测试网）')}
              </Link>
              <a href="https://testnet.bscscan.com/address/0xE3a23153AA3BCFbc8b0f0cd887E5a9819A1fa00C" target="_blank" rel="noopener noreferrer" className="btn btn-line">
                {t('Verified v6 Vault', 'Doğrulanmış v6 Kasası', '已验证 v6 金库')}
              </a>
            </div>
          </div>
          <MuaSays mood="hello">{t('Hi, I’m Mua! I guard your circle’s vault — with silent duress protection, hidden voting weights, private funding proofs, encrypted limits, and sealed counter-offers.', 'Merhaba, ben Mua! Kasanı ben beklerim — sessiz baskı koruması, gizli oy ağırlıkları, özel fonlama kanıtı, şifreli limit ve kapalı karşı tekliflerle.', '嗨，我是 Mua！我守护你们圈子的金库——支持静默胁迫保护、隐藏投票权重、私密资金证明、加密限额与密封还价。')}</MuaSays>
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
              <span className="block font-bold">{t('Private vault (v6)', 'Gizli kasa (v6)', '私密金库（v6）')}</span>
              <span className="block text-sm text-muted-foreground">{t('Balance, amounts, silent duress approvals, hidden voting weights, spending limit and sealed counter-offers are encrypted with Zama FHE and held as test cUSDC. Unticked: a plain tBNB vault.', 'Bakiye, tutarlar, sessiz baskı onayları, gizli oy ağırlıkları, harcama limiti ve kapalı karşı teklifler Zama FHE ile şifrelenir, test cUSDC tutulur. İşaretsizse: açık bir tBNB kasası.', '余额、金额、静默胁迫批准、隐藏投票权重、支出限额和密封还价均使用 Zama FHE 加密，并以测试 cUSDC 持有。若不勾选：则创建普通 tBNB 金库。')}</span>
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

      <section className="border-t-2 border-ink bg-paper py-12 lg:py-16" data-testid="section-mua-v5-features">
        <div className="wrap">
          <p className="mono text-xs font-bold uppercase tracking-widest text-madder">{t('New in Private Vault v6', 'Gizli Kasa v6 Yenilikleri', '私密金库 v6 新特性')}</p>
          <h2 className="display mt-2 text-3xl sm:text-4xl">{t('Confidential rules enforced on encrypted numbers', 'Şifreli sayılar üzerinde çalışan gizli kurallar', '基于密文执行的保密规则')}</h2>
          <p className="mt-3 max-w-[68ch] text-base leading-relaxed text-muted-foreground">{t('Instead of only hiding amounts, Mua v6 runs silent duress approvals, hidden voting weights, private funding proofs, spending limits and sealed counter-offers directly on Zama FHE ciphertexts while keeping every authorization post-quantum (ML-DSA-65). Existing v1–v5 vaults keep working as before.', 'Mua v6 yalnızca tutarları gizlemekle kalmaz; her onayı post-quantum (ML-DSA-65) tutarken sessiz baskı onayları, gizli oy ağırlıkları, özel fonlama kanıtları, harcama limitleri ve kapalı karşı teklifleri doğrudan Zama FHE şifreli verileri üzerinde çalıştırır. Mevcut v1–v5 kasalar çalışmaya devam eder.', 'Mua v6 不仅隐藏金额，还在保持所有授权为后量子（ML-DSA-65）的同时，直接在 Zama FHE 密文上执行静默胁迫批准、隐藏投票权重、私密资金证明、支出限额和密封还价。现有的 v1–v5 金库仍可正常使用。')}</p>

          <div className="mt-8 grid gap-6 lg:grid-cols-2">
            <article className="border-2 border-ink bg-rose/30 p-6" data-testid="card-mua-feature-limit">
              <div className="flex items-center gap-3">
                <ShieldCheck className="size-6 shrink-0 text-madder" aria-hidden="true" />
                <h3 className="display text-2xl">{t('Encrypted spending limit', 'Şifreli harcama limiti', '加密支出限额')}</h3>
              </div>
              <p className="mt-3 leading-relaxed">{t('When your circle has more members than the normal threshold (for example 2 of 3), it can store an encrypted per-payment limit on chain. Payments at or below the limit need the usual M approvals. Payments above it need M+1 approvals (up to all N members).', 'Kasanızda normal eşikten fazla üye varsa (örneğin 3 kişiden 2’si), zincirde şifreli bir ödeme başı limit saklayabilir. Limit ve altındaki ödemeler normal M onay ister. Limit üstündeki ödemeler M+1 onay (en fazla N üye) ister.', '当圈子成员数多于常规阈值时（例如 3 人中需 2 人），可以在链上保存加密的单笔支出限额。等于或低于限额的付款只需常规 M 个批准；高于限额的付款需要 M+1 个批准（上限为全部 N 名成员）。')}</p>
              <ul className="mt-4 space-y-2 text-sm leading-relaxed">
                <li>• {t('Enforced on ciphertext (FHE.select): an over-limit attempt with M signatures silently moves 0 cUSDC.', 'Şifreli veri üzerinde uygulanır (FHE.select): M imzalı limit üstü deneme sessizce 0 cUSDC taşır.', '在密文上强制执行（FHE.select）：仅带 M 个签名的超限尝试会静默转出 0 cUSDC。')}</li>
                <li>• {t('Members privately decrypt an encrypted flag showing more approvals are needed, then retry once with M+1 signatures.', 'Üyeler daha fazla onay gerektiğini gösteren şifreli bayrağı tarayıcıda çözer ve M+1 imzayla tek seferlik yeniden dener.', '成员可在浏览器中私密解密提示标记，得知需要更多批准后，用 M+1 个签名重试一次。')}</li>
                <li>• {t('Setting, changing, or clearing the limit requires M+1 post-quantum approvals so M members cannot bypass it.', 'Limiti belirlemek, değiştirmek veya kaldırmak M+1 post-quantum onay gerektirir; M üye limiti aşamaz.', '设置、修改或清除限额同样需要 M+1 个后量子批准，防止 M 名成员绕过规则。')}</li>
              </ul>
            </article>

            <article className="border-2 border-ink bg-rose/30 p-6" data-testid="card-mua-feature-offers">
              <div className="flex items-center gap-3">
                <Scale className="size-6 shrink-0 text-madder" aria-hidden="true" />
                <h3 className="display text-2xl">{t('Sealed counter-offers', 'Kapalı karşı teklifler', '密封还价')}</h3>
              </div>
              <p className="mt-3 leading-relaxed">{t('When members disagree on how much to pay, each member privately encrypts the maximum they are willing to approve, bound to their ML-DSA-65 signature.', 'Üyeler ne kadar ödeneceği konusunda farklı düşünüyorsa, her üye onaylayabileceği en yüksek tutarı şifreleyip ML-DSA-65 imzasıyla bağlar.', '当成员对付款金额有分歧时，每位成员可私密加密自己愿意批准的最高金额，并绑定 ML-DSA-65 签名。')}</p>
              <ul className="mt-4 space-y-2 text-sm leading-relaxed">
                <li>• {t('The contract sorts encrypted ceilings on chain and pays the largest amount at least M members accept (the M-th highest ceiling, capped at the requested amount).', 'Sözleşme şifreli tavanları zincirde sıralar ve en az M üyenin kabul ettiği en yüksek tutarı (istenen tutarla sınırlı M. en yüksek tavanı) öder.', '合约在链上对加密上限排序，并支付至少 M 名成员同意的最大金额（第 M 高上限，且不超过请求金额）。')}</li>
                <li>• {t('Individual ceilings are readable only by the member who submitted them — never by other members or outsiders.', 'Bireysel tavanları yalnızca gönderen üye çözebilir — diğer üyeler ve dışarıdakiler asla göremez.', '个人上限仅提交者本人可解密，其他成员和外部人员均无法查看。')}</li>
                <li>• {t('Strictly one round per payment so nobody can probe others’ ceilings. Non-participants count as 0.', 'Ödeme başına kesinlikle tek tur yapılır; kimse diğerlerinin tavanını yoklayamaz. Katılmayanlar 0 sayılır.', '每笔付款严格仅限一轮，防止试探他人上限。未参与成员按 0 计算。')}</li>
              </ul>
            </article>
          </div>

          <div className="mt-8 grid gap-6 border-2 border-ink p-6 sm:grid-cols-2" data-testid="card-mua-privacy-limits">
            <div>
              <h3 className="flex items-center gap-2 font-bold"><Lock className="size-4 text-madder" aria-hidden="true" />{t('What stays private', 'Ne gizli kalır', '保持私密的内容')}</h3>
              <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-muted-foreground">
                <li>• {t('Vault balance after payments, payment amounts, and the active spending limit (members only).', 'Ödeme sonrası kasa bakiyesi, ödeme tutarları ve aktif harcama limiti (yalnızca üyeler).', '付款后的金库余额、付款金额及生效中的支出限额（仅成员可见）。')}</li>
                <li>• {t('The over-limit needsMore flag (members only).', 'Limit aşımı bayrağı needsMore (yalnızca üyeler).', '超限标记 needsMore（仅成员可见）。')}</li>
                <li>• {t('Each member’s sealed counter-offer ceiling (only that submitting member).', 'Her üyenin kapalı karşı teklif tavanı (yalnızca teklifi veren üye).', '每位成员的密封还价上限（仅提交该上限的成员本人可见）。')}</li>
                <li>• {t('Silent duress approval bit and members-only duress alert (v6): coerced approvals silently send 0 while looking identical on chain.', 'Sessiz baskı onay biti ve yalnızca üyelere açık baskı uyarısı (v6): zorla alınan onaylar zincirde aynı görünürken sessizce 0 gönderir.', '静默胁迫批准位与仅限成员可见的胁迫警报（v6）：受胁迫批准在链上外观一致，但实际静默转出 0。')}</li>
                <li>• {t('Optional hidden voting weights and encrypted quorum (v6), plus recipient-only private proof of funding without revealing vault balance.', 'İsteğe bağlı gizli oy ağırlıkları ve şifreli yeter sayı (v6) ile kasa bakiyesini açıklamadan yalnızca alıcıya özel fonlama kanıtı.', '可选隐藏投票权重与加密法定门槛（v6），以及在不泄露金库余额前提下的收款方专属资金证明。')}</li>
              </ul>
            </div>
            <div>
              <h3 className="font-bold">{t('What is public & honest limits', 'Herkese açık olanlar ve dürüst sınırlar', '公开信息与诚实局限')}</h3>
              <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-muted-foreground">
                <li>• {t('Recipients, member keys, timing, who signed, and who submitted an offer (not their ceiling).', 'Alıcılar, üye anahtarları, zamanlama, kimin imzaladığı ve kimin teklif verdiği (tavanı değil).', '收款地址、成员公钥、时间、签名者以及谁提交了还价（不含具体上限）。')}</li>
                <li>• {t('A second execute transaction with M+1 approvals implies attempt 1 was likely over the limit. Settled counter-offer payouts reveal the M-th ceiling to members and the recipient.', 'M+1 imzalı ikinci execute işlemi ilk denemenin limit üstü olduğunu ima eder. Sonuçlanan karşı teklif ödemesi M. tavanı üyelere ve alıcıya gösterir.', '带 M+1 签名的第二次 execute 交易会暗示首次尝试可能超限。结算后的还价金额会向成员和收款方展示第 M 高上限。')}</li>
                <li>• {t('Unaudited BSC testnet prototype; view keys are ECDSA addresses and decryption relies on Zama’s KMS.', 'Denetlenmemiş BSC testnet prototipi; görüntüleme anahtarları ECDSA adresidir ve şifre çözme Zama KMS’e bağlıdır.', '未经审计的 BSC 测试网原型；查看密钥为 ECDSA 地址，解密依赖 Zama KMS。')}</li>
              </ul>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
