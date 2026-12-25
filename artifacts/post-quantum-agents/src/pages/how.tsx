import { useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import { ArrowRight, ArrowUpRight, Check, Minus, Plus } from 'lucide-react';
import { CHAINS } from '@/lib/pqa/index';
import { Cloth } from '@/components/cloth';
import { useLang, usePageMeta } from '@/lib/i18n';

/** Fixed pattern bytes for the size swatches; only the area carries meaning. */
function swatch(length: number, seed: number): Uint8Array {
  let state = seed;
  return Uint8Array.from({ length }, () => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 16) & 255;
  });
}

const CELL = 6;
const SIZES = [
  { id: 'ed25519', name: 'Ed25519', key: 32, sig: 64, cols: 8, bytes: swatch(64, 5) },
  { id: 'ecdsa', name: 'ECDSA', key: 33, sig: 65, cols: 8, bytes: swatch(65, 12) },
  { id: 'mldsa44', name: 'ML-DSA-44', key: 1312, sig: 2420, cols: 44, bytes: swatch(2420, 21) },
  { id: 'mldsa65', name: 'ML-DSA-65', key: 1952, sig: 3309, cols: 51, bytes: swatch(3309, 40) },
];

const LATTICE: { x: number; y: number }[] = [];
for (let i = -10; i <= 14; i++) {
  for (let j = -4; j <= 9; j++) {
    const x = 12 + i * 46 + j * 19;
    const y = 14 + i * 11 + j * 42;
    if (x > 4 && x < 476 && y > 4 && y < 296) LATTICE.push({ x, y });
  }
}

function Lattice() {
  const { t } = useLang();
  const [point, setPoint] = useState({ x: 268, y: 131 });
  const nearest = LATTICE.reduce((best, p) =>
    (Math.hypot(p.x - point.x, p.y - point.y) < Math.hypot(best.x - point.x, best.y - point.y) ? p : best));

  const place = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setPoint({ x: ((e.clientX - box.left) / box.width) * 480, y: ((e.clientY - box.top) / box.height) * 300 });
  };

  return (
    <figure className="my-10">
      <svg
        viewBox="0 0 480 300" className="w-full cursor-crosshair bg-teal" onClick={place} role="img"
        aria-label={t('A slanted grid of points with a stray point tied to its nearest neighbour', 'En yakın komşusuna bağlanmış başıboş bir nokta içeren eğik nokta ızgarası')}
      >
        {LATTICE.map((p) => <circle key={`${p.x},${p.y}`} cx={p.x} cy={p.y} r="3.5" fill="#f4aebd" />)}
        <line x1={point.x} y1={point.y} x2={nearest.x} y2={nearest.y} stroke="#f4ac2a" strokeWidth="3" />
        <circle cx={nearest.x} cy={nearest.y} r="9" fill="none" stroke="#f4ac2a" strokeWidth="3" />
        <rect x={point.x - 6} y={point.y - 6} width="12" height="12" fill="#faeff2" />
      </svg>
      <figcaption className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <span className="max-w-[48ch] text-[0.95rem] leading-relaxed">
          {t('Finding the nearest dot is easy in two dimensions. Click anywhere to move the square.', 'İki boyutta en yakın noktayı bulmak kolaydır. Kareyi taşımak için herhangi bir yere tıkla.')}
        </span>
        <button
          type="button" className="btn btn-line !min-h-11 text-sm" data-testid="button-move-point"
          onClick={() => setPoint({ x: 30 + Math.random() * 420, y: 30 + Math.random() * 240 })}
        >
          {t('Move it for me', 'Benim için taşı')}
        </button>
      </figcaption>
    </figure>
  );
}

function Deeper({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  return (
    <details className="group my-8 border-2 border-ink bg-card">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-3 font-bold hover:bg-rose/50 [&::-webkit-details-marker]:hidden" data-testid={`button-deeper-${id}`}>
        {title}
        <Plus className="size-5 shrink-0 group-open:hidden" aria-hidden="true" />
        <Minus className="hidden size-5 shrink-0 group-open:block" aria-hidden="true" />
      </summary>
      <div className="space-y-4 border-t-2 border-ink px-5 py-5 text-base leading-relaxed">{children}</div>
    </details>
  );
}

function Code({ children }: { children: string }) {
  return <pre className="mono overflow-x-auto bg-ink p-4 text-[0.78rem] leading-6 text-paper" tabIndex={0}>{children}</pre>;
}

export default function How() {
  const { t, num } = useLang();
  usePageMeta(
    t('How it works | Post-Quantum Agents', 'Nasıl çalışır | Post-Quantum Agents'),
    t(
      'ML-DSA explained without the jargon: how it differs from ECDSA and Ed25519, what it costs, what it protects and what it does not.',
      "Teknik terimlere boğulmadan ML-DSA: ECDSA ve Ed25519'dan farkı, maliyeti, neyi koruduğu ve neyi korumadığı.",
    ),
  );

  const toc = [
    ['problem', t('Why the old maths breaks', 'Eski matematik neden kırılır')],
    ['mldsa', t('What ML-DSA does instead', 'ML-DSA bunun yerine ne yapar')],
    ['size', t('What it costs', 'Bedeli ne')],
    ['signed', t('What the agent signs', 'Ajan neyi imzalar')],
    ['limits', t('What it does not protect', 'Neyi korumaz')],
    ['simd', t('Where SIMD-0772 fits', "SIMD-0772'nin yeri")],
  ] as const;

  const protects = [
    t('Forging an agent signature, including by a future quantum computer, as far as anyone knows today.', 'Bugünkü bilgilere göre, gelecekteki bir kuantum bilgisayarla bile ajan imzasının taklit edilmesi.'),
    t('Changing the amount, recipient, account or chain after signing.', 'İmzadan sonra tutarın, alıcının, hesabın veya zincirin değiştirilmesi.'),
    t('Reusing an accepted action, or using one after its deadline.', 'Kabul edilmiş bir işlemin yeniden, süresi dolmuş bir işlemin sonradan kullanılması.'),
    t('A single action that exceeds its limit or pays an address you did not allow, even if the agent signed it.', 'Ajan imzalamış olsa bile, limiti aşan veya izin vermediğin bir adrese ödeme yapan tek bir işlem.'),
  ];
  const notProtects = [
    t('The agent lab is a simulation. It sends no transactions to any chain.', 'Ajan laboratuvarı bir simülasyondur. Hiçbir zincire işlem göndermez.'),
    t('The PQAgentAccount contract has not been audited. Do not put real funds behind it.', 'PQAgentAccount sözleşmesi denetimden geçmedi. Ona gerçek para emanet etme.'),
    t('Ordinary wallets still use signatures that are not post-quantum. If one of them pays the network fee or controls the account, that part stays exposed.', 'Sıradan cüzdanlar hâlâ post-quantum olmayan imzalar kullanır. Ağ ücretini ödeyen veya hesabı yöneten cüzdan böyleyse o kısım açıkta kalır.'),
    t('A stolen agent key is still a stolen key. The rules limit each action, but they do not cap the total across many actions.', 'Çalınan bir ajan anahtarı yine çalınmış bir anahtardır. Kurallar her işlemi sınırlar ama birçok işlemin toplamına sınır koymaz.'),
    t('An agent can still make a poor decision inside its rules.', 'Bir ajan kuralların içinde kalarak da kötü bir karar verebilir.'),
  ];

  const prose = 'max-w-[64ch] space-y-5 text-lg leading-relaxed';
  const h2 = 'display mb-7 text-4xl sm:text-5xl';

  return (
    <>
      <section className="bg-rose">
        <div className="wrap py-14 lg:py-20">
          <h1 className="display max-w-[15ch] text-5xl sm:text-7xl lg:text-8xl">{t('The same promise, on harder maths.', 'Aynı söz, daha zor bir matematik.')}</h1>
          <p className="mt-7 max-w-[60ch] text-lg leading-relaxed sm:text-xl">
            {t(
              'A signature proves two things: who approved a message, and that nobody changed it since. ML-DSA keeps that promise and replaces the maths underneath. You can read this page without any cryptography, and open the boxes when you want more.',
              'Bir imza iki şeyi kanıtlar: mesajı kimin onayladığını ve o andan beri kimsenin değiştirmediğini. ML-DSA bu sözü korur, altındaki matematiği değiştirir. Bu sayfayı kriptografi bilmeden okuyabilir, daha fazlasını istediğinde kutuları açabilirsin.',
            )}
          </p>
        </div>
      </section>

      <div className="wrap grid gap-x-16 border-t-2 border-ink py-12 lg:grid-cols-[15rem_minmax(0,1fr)] lg:py-20">
        <nav className="mb-12 lg:mb-0" aria-label={t('On this page', 'Bu sayfada')}>
          <ul className="border-t-2 border-ink lg:sticky lg:top-28">
            {toc.map(([id, label]) => (
              <li key={id} className="border-b border-ink/30">
                <a href={`#${id}`} className="block py-3 font-semibold hover:text-madder" data-testid={`link-toc-${id}`}>{label}</a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-24">
          <section id="problem">
            <h2 className={h2}>{toc[0][1]}</h2>
            <div className={prose}>
              <p>
                {t(
                  'BNB Chain accounts sign with ECDSA. It hides the private key behind one puzzle: given the start and end of a long walk along a curve, how many steps were taken?',
                  "BNB Chain hesapları ECDSA ile imzalar. Özel anahtarı şu bulmacanın arkasına saklar: Bir eğri üzerindeki uzun yürüyüşün başı ve sonu belliyse, kaç adım atılmıştır?",
                )}
              </p>
              <p>
                {t(
                  "Ordinary computers have no practical way to count the steps. Shor's algorithm lets a large quantum computer do it efficiently, and longer keys do not help much.",
                  'Sıradan bilgisayarların adımları saymak için pratik bir yolu yoktur. Shor algoritması ise büyük bir kuantum bilgisayarın bunu verimli biçimde yapmasını sağlar. Anahtarı uzatmak da pek işe yaramaz.',
                )}
              </p>
            </div>
            <Deeper id="exposure" title={t('When is a public key actually visible?', 'Açık anahtar tam olarak ne zaman görünür?')}>
              <p>{t('On BNB Chain an address is a hash of the public key, and the key can be recovered from the first transaction the account signs.', 'BNB Chain’de adres, açık anahtarın özetidir; anahtar, hesabın imzaladığı ilk işlemden elde edilebilir.')}</p>
              <p>{t('The puzzle is the elliptic-curve discrete logarithm problem. Hash functions such as Keccak are affected far less by quantum computers.', "Bu bulmacanın adı eliptik eğri ayrık logaritma problemidir. Keccak gibi özet fonksiyonları kuantum bilgisayarlardan çok daha az etkilenir.")}</p>
            </Deeper>
          </section>

          <section id="mldsa">
            <h2 className={h2}>{toc[1][1]}</h2>
            <div className={prose}>
              <p>
                {t(
                  'ML-DSA hides the key in a different puzzle. Picture a slanted grid of dots and one stray point beside it. Which dot is closest?',
                  'ML-DSA anahtarı farklı bir bulmacaya saklar. Eğik bir nokta ızgarası ve yanında başıboş bir nokta düşün. Ona en yakın nokta hangisi?',
                )}
              </p>
            </div>
            <Lattice />
            <div className={prose}>
              <p>
                {t(
                  'ML-DSA works with grids of more than a thousand dimensions. There, no efficient method is known for ordinary or quantum computers. That is strong evidence, built on years of public study, but it is not a proof.',
                  "ML-DSA binden fazla boyutlu ızgaralarla çalışır. Orada ne sıradan ne de kuantum bilgisayarlar için bilinen verimli bir yöntem vardır. Yıllar süren açık incelemeler buna güçlü bir dayanak sağlar, ancak bu matematiksel bir kanıt değildir.",
                )}
              </p>
              <p>
                {t('The US standards institute NIST published ML-DSA in August 2024 as ', 'ABD standart kurumu NIST, ML-DSA standardını Ağustos 2024\'te yayımladı: ')}
                <a href="https://csrc.nist.gov/pubs/fips/204/final" target="_blank" rel="noopener noreferrer" className="link" data-testid="link-fips-204">
                  FIPS 204 <ArrowUpRight className="inline size-4" aria-hidden="true" />
                </a>
              </p>
            </div>
            <Deeper id="equations" title={t('The version with equations', 'Denklemli anlatım')}>
              <p>{t('The secret is a pair of vectors with small coefficients, s₁ and s₂. The public key holds a seed for a random matrix A and most of the bits of t:', 'Gizli anahtar, katsayıları küçük iki vektörden oluşur: s₁ ve s₂. Açık anahtar, rastgele A matrisinin tohumunu ve t değerinin bitlerinin çoğunu içerir:')}</p>
              <Code>{'t = A·s₁ + s₂   (mod q),   q = 8380417'}</Code>
              <p>{t('To sign, pick a random mask y, commit to the high bits of A·y, hash that with the message to get a challenge c, and answer with z = y + c·s₁. If z would leak anything about the secret, the signer throws it away and tries again. This is called Fiat-Shamir with aborts.', 'İmzalamak için rastgele bir y maskesi seçilir, A·y değerinin yüksek bitlerine bağlanılır, bunlar mesajla birlikte özetlenerek c sınaması elde edilir ve z = y + c·s₁ yanıtı verilir. z gizli anahtar hakkında bilgi sızdıracaksa imzacı onu atar ve yeniden dener. Bu yönteme iptalli Fiat-Shamir denir.')}</p>
              <p>{t('Its security rests on the Module-LWE and Module-SIS problems. ML-DSA-44 targets NIST security category 2, and ML-DSA-65 targets category 3.', 'Güvenliği Module-LWE ve Module-SIS problemlerine dayanır. ML-DSA-44, NIST güvenlik kategorisi 2\'yi; ML-DSA-65 ise kategori 3\'ü hedefler.')}</p>
            </Deeper>
          </section>

          <section id="size">
            <h2 className={h2}>{toc[2][1]}</h2>
            <div className={prose}>
              <p>{t('Space. A post-quantum signature is dozens of times larger, and every byte on a blockchain has to be sent, stored and paid for. These swatches are to scale, one cell per byte of signature.', 'Yer. Post-quantum bir imza onlarca kat daha büyüktür ve blokzincirdeki her bayt gönderilir, saklanır ve ücretlendirilir. Bu kumaş parçaları ölçeklidir: imzanın her baytı bir hücre.')}</p>
            </div>
            <div className="mt-10 flex flex-wrap items-end gap-x-10 gap-y-10">
              {SIZES.map((s) => (
                <figure key={s.id} className="max-w-full" data-testid={`card-size-${s.id}`}>
                  <div style={{ width: s.cols * CELL }} className="max-w-full">
                    <Cloth bytes={s.bytes} cols={s.cols} label={t(`${s.name}: ${num(s.sig)} byte signature, to scale`, `${s.name}: ${num(s.sig)} baytlık imza, ölçekli`)} />
                  </div>
                  <figcaption className="mt-3">
                    <strong className="block">{s.name}</strong>
                    <span className="text-sm">{t(`${num(s.sig)} bytes`, `${num(s.sig)} bayt`)}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
            <div className="mt-12 overflow-x-auto" tabIndex={0} role="region" aria-label={t('Size table', 'Boyut tablosu')}>
              <table className="w-full min-w-[34rem] border-t-2 border-ink text-left">
                <thead>
                  <tr className="border-b-2 border-ink">
                    {[t('Signature type', 'İmza türü'), t('Public key', 'Açık anahtar'), t('Signature', 'İmza'), t('Quantum resistant', 'Kuantuma dayanıklı')].map((h) => (
                      <th key={h} scope="col" className="py-3 pr-4 font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {SIZES.map((s) => (
                    <tr key={s.id} className="border-b border-ink/25">
                      <th scope="row" className="py-3 pr-4 font-semibold">{s.name}</th>
                      <td className="mono py-3 pr-4 text-sm">{t(`${num(s.key)} bytes`, `${num(s.key)} bayt`)}</td>
                      <td className="mono py-3 pr-4 text-sm">{t(`${num(s.sig)} bytes`, `${num(s.sig)} bayt`)}</td>
                      <td className="py-3 pr-4">{s.key > 1000 ? t('Designed to be', 'Bunun için tasarlandı') : t('No', 'Hayır')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 max-w-[64ch] text-sm leading-relaxed text-muted-foreground">
              {t('ECDSA figures are for secp256k1 with a compressed public key and a recovery byte.', 'ECDSA değerleri, sıkıştırılmış açık anahtar ve kurtarma baytı kullanan secp256k1 içindir.')}
            </p>
          </section>

          <section id="signed">
            <h2 className={h2}>{toc[3][1]}</h2>
            <div className={prose}>
              <p>{t('The agent signs one precise sentence: from this account, on this chain, send this amount to this address, as action number N, before this time. The verifier rebuilds that sentence from the action itself, so it never has to trust what the sender claims was signed.', 'Ajan tek ve kesin bir cümleyi imzalar: bu zincirdeki bu hesaptan, şu adrese, şu tutarı, N numaralı işlem olarak, şu saatten önce gönder. Doğrulayıcı bu cümleyi işlemin kendisinden yeniden kurar. Böylece gönderenin neyin imzalandığına dair iddiasına güvenmesi gerekmez.')}</p>
            </div>
            <Deeper id="encoding" title={t('The exact bytes', 'Baytı baytına içerik')}>
              <p>{t('The message is a 32-byte Keccak hash, matching actionDigest in the PQAgentAccount contract. It is signed with ML-DSA-65 and an empty context.', 'Mesaj 32 baytlık bir Keccak özetidir ve PQAgentAccount sözleşmesindeki actionDigest ile aynıdır. ML-DSA-65 ve boş bağlamla imzalanır.')}</p>
              <Code>{'keccak256(abi.encode(\n  DOMAIN, chainid, account, nonce,\n  target, value, keccak256(data), deadline\n))'}</Code>
            </Deeper>
          </section>

          <section id="limits">
            <h2 className={h2}>{t('What it protects, and what it does not', 'Neyi korur, neyi korumaz')}</h2>
            <div className="grid gap-0 border-2 border-ink xl:grid-cols-[1fr_1.25fr]">
              <div className="bg-teal p-6 text-paper sm:p-8">
                <h3 className="display text-2xl">{t('It guards against', 'Şunlara karşı korur')}</h3>
                <ul className="mt-6 space-y-5">
                  {protects.map((p) => <li key={p} className="flex gap-3 leading-relaxed"><Check className="mt-1 size-5 shrink-0" aria-hidden="true" />{p}</li>)}
                </ul>
              </div>
              <div className="border-t-2 border-ink bg-saffron p-6 sm:p-8 xl:border-l-2 xl:border-t-0">
                <h3 className="display text-2xl">{t('It does not change this', 'Şunları değiştirmez')}</h3>
                <ul className="mt-6 space-y-5">
                  {notProtects.map((p) => <li key={p} className="flex gap-3 leading-relaxed"><Minus className="mt-1 size-5 shrink-0" aria-hidden="true" />{p}</li>)}
                </ul>
              </div>
            </div>
          </section>

          <section id="simd">
            <h2 className={h2}>{toc[5][1]}</h2>
            <div className={prose}>
              <p>
                {t('This project was inspired by ', 'Bu projenin ilham kaynağı, ')}
                <a href={CHAINS.solana.sources[0]!.url} target="_blank" rel="noopener noreferrer" className="link" data-testid="link-simd-0772">SIMD-0772</a>
                {t(', a draft proposal for Solana. It works on a different layer.', ' adlı Solana taslak önerisidir. Ancak o öneri farklı bir katmanla ilgilidir.')}
              </p>
              <p>
                {t(
                  'SIMD-0772 is about consensus finality: how validators agree that a block is permanent. This project is about authorisation: whether one agent was allowed to take one action. Making either of them post-quantum does not make the other so.',
                  'SIMD-0772 mutabakat kesinliğiyle, yani doğrulayıcı düğümlerin bir bloğun kalıcı olduğunda nasıl anlaştığıyla ilgilidir. Bu proje ise yetkilendirmeyle ilgilidir: Bir ajanın belirli bir işlemi yapmaya izni var mıydı? Birinin post-quantum olması diğerini post-quantum yapmaz.',
                )}
              </p>
              <p>{t('The project is not affiliated with BNB Chain or Solana.', 'Projenin BNB Chain veya Solana ile bağlantısı yoktur.')}</p>
            </div>
            <Link href="/lab" className="btn btn-ink mt-10" data-testid="link-how-lab">
              {t('See it in the lab', 'Laboratuvarda gör')} <ArrowRight className="size-5" />
            </Link>
          </section>
        </div>
      </div>
    </>
  );
}
