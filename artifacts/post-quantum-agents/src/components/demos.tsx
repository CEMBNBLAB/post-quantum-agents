// The woven-signature and quantum-attacker demos, shown under the agent lab.
import { useMemo, useState } from 'react';
import { Check, RotateCcw, Scissors, Shuffle, X } from 'lucide-react';
import { createAgent, parseAmount, randomAddress, signAction, verifyAction } from '@/lib/pqa/index';
import { Cloth } from '@/components/cloth';
import { useLang } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function makeSample() {
  const agent = createAgent({
    name: 'Courier', chain: 'bnb', limit: parseAmount('0.25', 'bnb'), allowedRecipient: randomAddress('bnb'),
  });
  return { agent, signed: signAction(agent, { recipient: agent.allowedRecipient, amount: parseAmount('0.12', 'bnb') }) };
}
type Sample = ReturnType<typeof makeSample>;

const short = (hex: string) => `${hex.slice(0, 10)}…${hex.slice(-6)}`;

function LiveSignature({ sample, onRenew }: { sample: Sample; onRenew: () => void }) {
  const { t, num } = useLang();
  const [broken, setBroken] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const { agent, signed } = sample;

  const valid = useMemo(() => {
    const signature = signed.signature.slice();
    if (broken !== null) signature[broken] = signature[broken]! ^ 1;
    // Judged at signing time, so only the pulled thread can change the result.
    return verifyAction(agent, { ...signed, signature }, signed.action.deadline - 300).checks[0]!.ok;
  }, [agent, signed, broken]);

  const readout = broken ?? hover;

  return (
    <figure className="mx-auto w-full max-w-[34rem] lg:max-w-[min(34rem,calc((100dvh-15rem)*0.8))]">
      <Cloth
        bytes={signed.signature}
        cols={51}
        broken={broken}
        onPick={(i) => setBroken(broken === null ? i : null)}
        onHover={setHover}
        animate
        label={t(
          'A real ML-DSA-65 signature drawn as a woven cloth, one cell for each of its 3,309 bytes',
          'Dokunmuş kumaş olarak çizilmiş gerçek bir ML-DSA-65 imzası; 3.309 baytın her biri bir ilmek',
          '以编织布料呈现的真实 ML-DSA-65 签名，每个单元对应其 3,309 个字节之一',
        )}
      />
      <figcaption className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p
            role="status"
            data-testid="status-hero-signature"
            className={cn('flex items-center gap-2 px-3 py-2 font-bold text-paper', valid ? 'bg-teal' : 'bg-madder')}
          >
            {valid ? <Check className="size-5" /> : <X className="size-5" />}
            {valid ? t('Signature valid', 'İmza geçerli', '签名有效') : t('Signature rejected', 'İmza reddedildi', '签名被拒绝')}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-line !min-h-11 !px-3 text-sm"
              onClick={() => setBroken(broken === null ? Math.floor(Math.random() * signed.signature.length) : null)}
              data-testid="button-pull-thread"
            >
              {broken === null ? <Scissors className="size-4" /> : <RotateCcw className="size-4" />}
              {broken === null ? t('Pull a thread', 'Bir ilmek çek', '抽出一根线') : t('Mend it', 'Onar', '修补')}
            </button>
            <button
              type="button"
              className="btn btn-line !min-h-11 !px-3"
              onClick={() => { setBroken(null); onRenew(); }}
              aria-label={t('Sign again with a new key', 'Yeni bir anahtarla yeniden imzala', '使用新密钥重新签名')}
              title={t('Sign again with a new key', 'Yeni bir anahtarla yeniden imzala', '使用新密钥重新签名')}
              data-testid="button-new-signature"
            >
              <Shuffle className="size-4" />
            </button>
          </div>
        </div>
        <p className="mt-3 min-h-12 text-[0.95rem] leading-6">
          {broken !== null
            ? t(
              `You flipped a single bit in byte ${num(broken + 1)}. The whole signature stopped working.`,
              `${num(broken + 1)}. baytta tek bir biti değiştirdin. İmzanın tamamı geçersiz oldu.`,
              `你更改了第 ${num(broken + 1)} 个字节中的一位。整个签名因此失效。`,
            )
            : readout !== null
              ? t(
                `Byte ${num(readout + 1)} of ${num(signed.signature.length)}, value 0x${signed.signature[readout]!.toString(16).padStart(2, '0')}. Click to pull it.`,
                `${num(signed.signature.length)} bayttan ${num(readout + 1)}. bayt, değeri 0x${signed.signature[readout]!.toString(16).padStart(2, '0')}. Çekmek için tıkla.`,
                `共 ${num(signed.signature.length)} 个字节中的第 ${num(readout + 1)} 个字节，值为 0x${signed.signature[readout]!.toString(16).padStart(2, '0')}。点击将其抽出。`,
              )
              : t(
                `A real signature, made in your browser just now. Each cell is one of its ${num(signed.signature.length)} bytes.`,
                `Az önce tarayıcında üretilen gerçek bir imza. Her hücre, ${num(signed.signature.length)} bayttan biri.`,
                `刚刚在你的浏览器中生成的真实签名。每个单元对应 ${num(signed.signature.length)} 个字节中的一个。`,
              )}
        </p>
      </figcaption>
    </figure>
  );
}

function QuantumSwitch() {
  const { t } = useLang();
  const [quantum, setQuantum] = useState(false);
  const rows = [
    {
      id: 'classic', name: 'ECDSA', use: t('What BNB Chain wallets use today', 'BNB Chain cüzdanlarının bugün kullandığı', 'BNB Chain 钱包当前使用的方案'),
      open: quantum,
    },
    {
      id: 'mldsa', name: 'ML-DSA', use: t('What the agents in this project use', 'Bu projedeki ajanların kullandığı', '本项目中的代理所使用的方案'),
      open: false,
    },
  ];
  return (
    <div className="border-2 border-paper/70">
      <div role="group" aria-label={t('Attacker', 'Saldırgan', '攻击者')} className="grid grid-cols-2 border-b-2 border-paper/70">
        {[false, true].map((q) => (
          <button
            key={String(q)}
            type="button"
            aria-pressed={quantum === q}
            onClick={() => setQuantum(q)}
            data-testid={q ? 'button-attacker-quantum' : 'button-attacker-today'}
            className={cn('min-h-14 px-3 py-3 font-bold transition-colors sm:px-5', quantum === q ? 'bg-saffron text-ink' : 'hover:bg-paper/10')}
          >
            {q ? t('Large quantum computer', 'Büyük kuantum bilgisayar', '大型量子计算机') : t("Today's computers", 'Bugünün bilgisayarları', '当今的计算机')}
          </button>
        ))}
      </div>
      {rows.map((r, i) => (
        <div key={r.id} className={cn('p-5 sm:p-8', i > 0 && 'border-t-2 border-paper/30')}>
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h3 className="display text-2xl">{r.name}</h3>
            <p className="text-sm text-paper/75">{r.use}</p>
          </div>
          <div className="mt-6 flex items-center gap-3 text-sm font-semibold sm:text-base">
            <span className="shrink-0">{t('Public key', 'Açık anahtar', '公钥')}</span>
            <span className="relative h-3 flex-1 overflow-hidden" aria-hidden="true">
              <span className="absolute inset-x-0 top-1/2 border-t-2 border-dotted border-paper/40" />
              <span
                className={cn('absolute inset-0 origin-left transition-transform duration-700 ease-out', r.open ? 'bg-madder' : 'bg-teal')}
                style={{ transform: `scaleX(${r.open ? 1 : 0.16})` }}
              />
            </span>
            <span className="shrink-0">{t('Private key', 'Özel anahtar', '私钥')}</span>
          </div>
          <p className="mt-4 leading-relaxed text-paper/85" aria-live="polite">
            {r.open
              ? t("Shor's algorithm finds the private key. The attacker can now sign as you.", 'Shor algoritması özel anahtarı bulur. Saldırgan artık senin adına imza atabilir.', 'Shor 算法可以找到私钥。攻击者现在可以冒充你签名。')
              : quantum
                ? t('No efficient attack is known, for quantum or ordinary computers.', 'Kuantum veya klasik bilgisayarlar için bilinen verimli bir saldırı yok.', '目前尚无针对量子或普通计算机的高效攻击方法。')
                : t('Working backwards is out of reach.', 'Geriye doğru hesaplamak pratikte mümkün değil.', '逆向推算遥不可及。')}
          </p>
        </div>
      ))}
    </div>
  );
}

export function SignatureDemos() {
  const { t } = useLang();
  const [sample, setSample] = useState(makeSample);
  return (
    <>
      <section className="border-t-2 border-ink bg-rose" data-testid="section-demo-signature">
        <div className="wrap grid items-center gap-8 py-12 lg:grid-cols-2">
          <div>
            <h2 className="display text-3xl sm:text-5xl">{t('Pull a thread from a signature.', 'Bir imzadan bir ilmek çek.', '从签名中抽出一根线。')}</h2>
            <p className="mt-4 max-w-[48ch] text-lg leading-relaxed">{t('This cloth is a real ML-DSA-65 signature. Change one bit and it stops verifying.', 'Bu kumaş gerçek bir ML-DSA-65 imzasıdır. Tek bir biti değiştirirsen doğrulanmaz.', '这块布料呈现的是真实 ML-DSA-65 签名。更改一位，它就无法通过验证。')}</p>
          </div>
          <LiveSignature sample={sample} onRenew={() => setSample(makeSample())} />
        </div>
      </section>
      <section className="bg-ink text-paper" data-testid="section-demo-quantum">
        <div className="wrap grid items-center gap-8 py-12 lg:grid-cols-[1fr_1.1fr]">
          <div>
            <h2 className="display text-3xl sm:text-5xl">{t('Switch the attacker.', 'Saldırganı değiştir.', '切换攻击者。')}</h2>
            <p className="mt-4 max-w-[48ch] text-lg leading-relaxed text-paper/85">{t('A large enough quantum computer could break ECDSA with Shor’s algorithm. No machine that size exists yet.', 'Yeterince büyük bir kuantum bilgisayar, Shor algoritmasıyla ECDSA’yı kırabilir. O büyüklükte bir makine henüz yok.', '足够强大的量子计算机可以用 Shor 算法破解 ECDSA。目前还不存在这种规模的机器。')}</p>
          </div>
          <QuantumSwitch />
        </div>
      </section>
    </>
  );
}
