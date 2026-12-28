import { ExtensionCard } from '@/components/extension-card';
import { QuickStart } from '@/components/quick-start';
import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { ArrowRight, Check, RotateCcw, Scissors, Shuffle, X } from 'lucide-react';
import {
  CHAINS, createAgent, formatAmount, parseAmount, randomAddress, signAction, toHex, verifyAction,
} from '@/lib/pqa/index';
import { Cloth } from '@/components/cloth';
import { Mua } from '@/components/mua';
import { Selvedge } from '@/components/shell';
import { useLang, usePageMeta } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const INK = '#320c1c';
const ROSE = '#f4aebd';
const PAPER = '#faeff2';
const TEAL = '#0d6362';
const SAFFRON = '#f4ac2a';
const MADDER = '#cc3a19';

function makeSample() {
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
            {valid ? t('Signature valid', 'İmza geçerli') : t('Signature rejected', 'İmza reddedildi')}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              className="btn btn-line !min-h-11 !px-3 text-sm"
              onClick={() => setBroken(broken === null ? Math.floor(Math.random() * signed.signature.length) : null)}
              data-testid="button-pull-thread"
            >
              {broken === null ? <Scissors className="size-4" /> : <RotateCcw className="size-4" />}
              {broken === null ? t('Pull a thread', 'Bir ilmek çek') : t('Mend it', 'Onar')}
            </button>
            <button
              type="button"
              className="btn btn-line !min-h-11 !px-3"
              onClick={() => { setBroken(null); onRenew(); }}
              aria-label={t('Sign again with a new key', 'Yeni bir anahtarla yeniden imzala')}
              title={t('Sign again with a new key', 'Yeni bir anahtarla yeniden imzala')}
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
            )
            : readout !== null
              ? t(
                `Byte ${num(readout + 1)} of ${num(signed.signature.length)}, value 0x${signed.signature[readout]!.toString(16).padStart(2, '0')}. Click to pull it.`,
                `${num(signed.signature.length)} bayttan ${num(readout + 1)}. bayt, değeri 0x${signed.signature[readout]!.toString(16).padStart(2, '0')}. Çekmek için tıkla.`,
              )
              : t(
                `A real signature, made in your browser just now. Each cell is one of its ${num(signed.signature.length)} bytes.`,
                `Az önce tarayıcında üretilen gerçek bir imza. Her hücre, ${num(signed.signature.length)} bayttan biri.`,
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
      id: 'classic', name: 'ECDSA', use: t('What BNB Chain wallets use today', 'BNB Chain cüzdanlarının bugün kullandığı'),
      open: quantum,
    },
    {
      id: 'mldsa', name: 'ML-DSA', use: t('What the agents in this project use', 'Bu projedeki ajanların kullandığı'),
      open: false,
    },
  ];
  return (
    <div className="border-2 border-paper/70">
      <div role="group" aria-label={t('Attacker', 'Saldırgan')} className="grid grid-cols-2 border-b-2 border-paper/70">
        {[false, true].map((q) => (
          <button
            key={String(q)}
            type="button"
            aria-pressed={quantum === q}
            onClick={() => setQuantum(q)}
            data-testid={q ? 'button-attacker-quantum' : 'button-attacker-today'}
            className={cn('min-h-14 px-3 py-3 font-bold transition-colors sm:px-5', quantum === q ? 'bg-saffron text-ink' : 'hover:bg-paper/10')}
          >
            {q ? t('Large quantum computer', 'Büyük kuantum bilgisayar') : t("Today's computers", 'Bugünün bilgisayarları')}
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
            <span className="shrink-0">{t('Public key', 'Açık anahtar')}</span>
            <span className="relative h-3 flex-1 overflow-hidden" aria-hidden="true">
              <span className="absolute inset-x-0 top-1/2 border-t-2 border-dotted border-paper/40" />
              <span
                className={cn('absolute inset-0 origin-left transition-transform duration-700 ease-out', r.open ? 'bg-madder' : 'bg-teal')}
                style={{ transform: `scaleX(${r.open ? 1 : 0.16})` }}
              />
            </span>
            <span className="shrink-0">{t('Private key', 'Özel anahtar')}</span>
          </div>
          <p className="mt-4 leading-relaxed text-paper/85" aria-live="polite">
            {r.open
              ? t("Shor's algorithm finds the private key. The attacker can now sign as you.", 'Shor algoritması özel anahtarı bulur. Saldırgan artık senin adına imza atabilir.')
              : quantum
                ? t('No efficient attack is known, for quantum or ordinary computers.', 'Kuantum veya klasik bilgisayarlar için bilinen verimli bir saldırı yok.')
                : t('Working backwards is out of reach.', 'Geriye doğru hesaplamak pratikte mümkün değil.')}
          </p>
        </div>
      ))}
    </div>
  );
}

export default function Home() {
  const { t, pick, num } = useLang();
  const [sample, setSample] = useState(makeSample);
  const { agent, signed } = sample;

  usePageMeta(
    t('Post-Quantum Agents: quantum-resistant signatures for crypto agents', 'Post-Quantum Agents: kripto ajanları için kuantuma dayanıklı imzalar'),
    t(
      'An open-source project showing how autonomous crypto agents can authorise every action with quantum-resistant ML-DSA signatures. Try real signing in your browser.',
      'Otonom kripto ajanlarının her işlemi kuantuma dayanıklı ML-DSA imzalarıyla nasıl yetkilendirebileceğini gösteren açık kaynaklı proje. Gerçek imzalamayı tarayıcında dene.',
    ),
  );

  const steps = [
    {
      title: t('The agent holds a key', 'Ajanın bir anahtarı var'),
      body: t('You create an agent and set its rules: how much it may spend per action, and who it may pay. It gets its own post-quantum key.', 'Bir ajan oluşturur ve kurallarını belirlersin: işlem başına ne kadar harcayabilir, kime ödeme yapabilir. Ajan kendi post-quantum anahtarını alır.'),
      proof: [[t('Public key', 'Açık anahtar'), short(toHex(agent.publicKey))], [t('Limit', 'Limit'), `${formatAmount(agent.limit, 'bnb')} BNB`]],
    },
    {
      title: t('It signs what it wants to do', 'Yapmak istediğini imzalar'),
      body: t('The agent writes down one exact intent and signs it. The signature fits that intent and nothing else.', 'Ajan tek ve kesin bir niyet yazar ve imzalar. İmza yalnızca o niyete uyar, başka hiçbir şeye uymaz.'),
      proof: [[t('Intent', 'Niyet'), t(`Send ${formatAmount(signed.action.amount, 'bnb')} BNB`, `${formatAmount(signed.action.amount, 'bnb')} BNB gönder`)], [t('Signature', 'İmza'), short(toHex(signed.signature))]],
    },
    {
      title: t('A verifier checks it', 'Doğrulayıcı kontrol eder'),
      body: t('First the signature, then the rules. A stolen session or a confused model still has to pass both.', 'Önce imza, sonra kurallar. Ele geçirilmiş bir oturum da şaşırmış bir model de ikisinden birden geçmek zorundadır.'),
      proof: [[t('Checks', 'Kontroller'), t('signature, chain, replay, deadline, limit, recipient', 'imza, zincir, tekrar, süre, limit, alıcı')]],
    },
    {
      title: t('It executes, or it stops', 'Gerçekleşir ya da durur'),
      body: t('If every check passes, the action is accepted and its number is used up. If one fails, nothing moves.', 'Bütün kontroller geçerse işlem kabul edilir ve sıra numarası bir daha kullanılamaz. Biri bile başarısız olursa hiçbir şey hareket etmez.'),
      proof: [],
    },
  ];

  const attacks = [
    t('Change the amount', 'Tutarı değiştir'),
    t('Redirect the money', 'Parayı başkasına yönlendir'),
    t('Forge the key', 'Sahte anahtar kullan'),
    t('Send it twice', 'İki kez gönder'),
    t('Use an old signature', 'Eski imzayı kullan'),
    t('Overspend', 'Limiti aş'),
  ];

  return (
    <>
      <section className="bg-rose">
        <div className="wrap grid items-center gap-12 py-10 lg:min-h-[calc(100dvh-6rem)] lg:grid-cols-[1.15fr_1fr] lg:gap-16 lg:py-10">
          <div>
            <h1 className="display text-[clamp(2.9rem,7.2vw,6.75rem)]">
              {t('Signatures woven not to unravel.', 'Çözülmesin diye dokunmuş imzalar.')}
            </h1>
            <p className="mt-7 max-w-[52ch] text-lg leading-relaxed sm:text-xl">
              {t(
                'Crypto agents move money without asking you each time. This open-source project shows how they can sign every action with ML-DSA, a signature designed to withstand quantum computers, on BNB Chain.',
                'Kripto ajanları parayı her seferinde sana sormadan hareket ettirir. Bu açık kaynaklı proje, ajanların BNB Chain üzerindeki her işlemi, kuantum bilgisayarlara dayanacak şekilde tasarlanmış ML-DSA ile nasıl imzalayabileceğini gösterir.',
              )}
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Link href="/agent" className="btn btn-ink" data-testid="link-hero-agent">
                {t('Create your agent', 'Ajanını oluştur')} <ArrowRight className="size-5" />
              </Link>
              <Link href="/lab" className="btn btn-line" data-testid="link-hero-lab">
                {t('Open the agent lab', 'Ajan laboratuvarını aç')}
              </Link>
              <Link href="/how" className="btn btn-line" data-testid="link-hero-how">
                {t('Read how it works', 'Nasıl çalıştığını oku')}
              </Link>
            </div>
          </div>
          <LiveSignature sample={sample} onRenew={() => setSample(makeSample())} />
        </div>
      </section>
      <section className="border-y-2 border-ink bg-paper" data-testid="section-early-adopter">
        <div className="wrap flex flex-wrap items-center justify-between gap-4 py-6">
          <div className="max-w-[62ch]">
            <h2 className="display text-2xl sm:text-3xl">{t('PQ Safe Early Adopter list', 'PQ Safe Erken Kullanıcı listesi')}</h2>
            <p className="mt-2">{t('Create a PQ Safe wallet on BSC Testnet, sign with its ML-DSA key and get your number for a possible future reward. Nothing is promised.', 'BSC Testnet’te PQ Safe cüzdanı oluştur, ML-DSA anahtarınla imzala ve gelecekteki olası bir ödül için sıra numaranı al. Bir vaat değildir.')}</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link href="/wallet" className="btn btn-line">{t('1 · Create PQ Safe', '1 · PQ Safe oluştur')}</Link>
            <Link href="/profile" className="btn btn-ink" data-testid="link-join-rewards">{t('2 · Join the list', '2 · Listeye katıl')}<ArrowRight className="size-4" aria-hidden="true" /></Link>
          </div>
        </div>
      </section>
      <QuickStart />
      <div className="wrap py-10"><ExtensionCard /></div>
      <section className="border-t-2 border-ink bg-paper">
        <div className="wrap grid items-center gap-8 py-12 md:grid-cols-[auto_1fr] lg:gap-16 lg:py-16">
          <Mua className="w-40 justify-self-center lg:w-60" />
          <div>
            <h2 className="display text-4xl sm:text-5xl">{t('Meet Mua. Share a vault.', 'Mua ile tanış. Kasayı paylaş.')}</h2>
            <p className="mt-5 max-w-[52ch] text-lg leading-relaxed">
              {t(
                'Invite your friends or team. A payment leaves the vault only when enough of you sign it with post-quantum keys, and a private vault keeps the amount encrypted. Try it on BSC testnet.',
                'Arkadaşlarını ya da ekibini davet et. Ödeme kasadan ancak yeterince kişi post-quantum anahtarla imzalayınca çıkar; gizli kasada tutar şifreli kalır. BSC testnetinde dene.',
              )}
            </p>
            <Link href="/mua" className="btn btn-ink mt-7" data-testid="link-home-mua">{t('Start a shared vault', 'Ortak kasa aç')} <ArrowRight className="size-5" /></Link>
          </div>
        </div>
      </section>
      <Selvedge from={PAPER} to={INK} thread={MADDER} />

      <section className="bg-ink text-paper">
        <div className="wrap grid gap-12 py-20 lg:grid-cols-[1fr_1.1fr] lg:gap-20 lg:py-32">
          <div>
            <h2 className="display text-4xl sm:text-6xl">
              {t("Today's signatures have a known way in.", 'Bugünün imzalarına girmenin yolu biliniyor.')}
            </h2>
            <div className="mt-8 max-w-[56ch] space-y-5 text-lg leading-relaxed text-paper/85">
              <p>
                {t(
                  'A wallet shows the world a public key and hides a private one. The two are linked by maths, and the private key stays safe only because ordinary computers cannot work backwards.',
                  'Bir cüzdan açık anahtarını herkese gösterir, özel anahtarını saklar. İkisi matematikle birbirine bağlıdır. Özel anahtar yalnızca sıradan bilgisayarlar geriye doğru hesap yapamadığı için güvendedir.',
                )}
              </p>
              <p>
                {t(
                  'In 1994 Peter Shor showed that a large enough quantum computer could. No machine that size exists yet. Replacing the locks takes years, so the work starts before the machine does.',
                  "Peter Shor 1994'te, yeterince büyük bir kuantum bilgisayarın bunu yapabileceğini gösterdi. O büyüklükte bir makine henüz yok. Ama kilitleri değiştirmek yıllar sürer, bu yüzden işe makine gelmeden başlamak gerekir.",
                )}
              </p>
            </div>
          </div>
          <QuantumSwitch />
        </div>
      </section>
      <Selvedge from={INK} to={PAPER} thread={SAFFRON} />

      <section className="wrap py-20 lg:py-32">
        <h2 className="display max-w-[18ch] text-4xl sm:text-6xl">
          {t('Four steps between an idea and your money.', 'Bir fikirle paran arasında dört adım.')}
        </h2>
        <ol className="mt-14 lg:mt-20">
          {steps.map((s, i) => (
            <li key={s.title} className="relative grid gap-x-10 gap-y-4 border-t-2 border-ink py-8 pl-14 md:grid-cols-[1fr_1.2fr] md:pl-24 lg:grid-cols-[1fr_1.1fr_1fr] lg:py-10">
              <span className="display absolute left-0 top-8 text-4xl text-madder lg:top-10 lg:text-5xl" aria-hidden="true">{i + 1}</span>
              <h3 className="display text-2xl lg:text-3xl">{s.title}</h3>
              <p className="max-w-[48ch] text-lg leading-relaxed">{s.body}</p>
              {s.proof.length > 0 ? (
                <dl className="space-y-3 md:col-start-2 lg:col-start-auto">
                  {s.proof.map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-sm font-semibold text-muted-foreground">{k}</dt>
                      <dd className="mono mt-0.5 break-words text-[0.82rem] leading-relaxed">{v}</dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div className="flex flex-wrap items-start gap-2 font-bold text-paper md:col-start-2 lg:col-start-auto">
                  <span className="flex items-center gap-2 bg-teal px-3 py-2"><Check className="size-5" />{t('Accepted', 'Kabul edildi')}</span>
                  <span className="flex items-center gap-2 bg-madder px-3 py-2"><X className="size-5" />{t('Rejected', 'Reddedildi')}</span>
                </div>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section className="grid bg-teal text-paper lg:grid-cols-2">
        <img
          src={`${import.meta.env.BASE_URL}images/pulled-thread.jpg`}
          alt={t('A woven cloth with one saffron thread pulled loose', 'Safran rengi bir ipi çekilmiş dokuma kumaş')}
          loading="lazy"
          className="aspect-[4/3] w-full bg-madder object-cover lg:aspect-auto lg:h-full lg:min-h-[44rem]"
        />
        <div className="px-5 py-16 sm:px-10 lg:px-16 lg:py-24">
          <h2 className="display text-4xl sm:text-6xl">{t('Now try to rob it.', 'Şimdi onu soymayı dene.')}</h2>
          <p className="mt-6 max-w-[46ch] text-lg leading-relaxed text-paper/90">
            {t('The lab has six ways to cheat an agent. Run each one and see exactly which check stops it.', 'Laboratuvarda bir ajanı kandırmanın altı yolu var. Her birini çalıştır, hangi kontrolün durdurduğunu gör.')}
          </p>
          <ul className="mt-10 border-t-2 border-paper/40">
            {attacks.map((a) => (
              <li key={a} className="display border-b-2 border-paper/40 py-3 text-2xl sm:text-3xl">{a}</li>
            ))}
          </ul>
          <Link href="/lab" className="btn mt-10 !border-saffron bg-saffron text-ink hover:!border-paper hover:bg-paper" data-testid="link-attacks-lab">
            {t('Attack an agent', 'Bir ajana saldır')} <ArrowRight className="size-5" />
          </Link>
        </div>
      </section>

      <section className="bg-rose">
        <Selvedge from={TEAL} to={ROSE} thread={INK} />
        <div className="wrap py-20 lg:py-28">
          <h2 className="display max-w-[18ch] text-4xl sm:text-6xl">
            {t('Already running on BSC testnet.', 'BSC testnetinde şimdiden çalışıyor.')}
          </h2>
          <ul className="mt-12 grid gap-4 md:grid-cols-3">
            {[
              ['ML-DSA-65', t(`${num(CHAINS.bnb.signatureBytes)}-byte signatures, checked on-chain at 0x71`, `${num(CHAINS.bnb.signatureBytes)} baytlık imzalar, zincir üstünde 0x71’de kontrol edilir`)],
              [num(234610), t('gas used by our first signed transfer', 'ilk imzalı transferimizin harcadığı gas')],
              [t('Testnet', 'Testnet'), pick(CHAINS.bnb.readinessLabel) + t('. BSC mainnet has no verifier yet.', '. BSC mainnet’te henüz doğrulayıcı yok.')],
            ].map(([k, v]) => (
              <li key={v} className="border-2 border-ink bg-card p-6">
                <p className="display text-4xl">{k}</p>
                <p className="mt-3 leading-relaxed">{v}</p>
              </li>
            ))}
          </ul>
          <div className="mt-10 flex flex-wrap gap-3">
            <Link href="/agent" className="btn btn-ink" data-testid="link-home-agent">{t('Create your agent', 'Ajanını oluştur')} <ArrowRight className="size-5" /></Link>
            <Link href="/chains" className="btn btn-line" data-testid="link-home-chains">{t('BNB Chain details', 'BNB Chain ayrıntıları')}</Link>
          </div>
        </div>
        <Selvedge from={ROSE} to={INK} thread={SAFFRON} />
      </section>
    </>
  );
}
