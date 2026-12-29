import { useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'wouter';
import { ArrowRight, ArrowUpRight, Check, Minus, Plus } from 'lucide-react';
import { CHAINS } from '@/lib/pqa/index';
import { Cloth } from '@/components/cloth';
import { AllDocs } from '@/components/all-docs';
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
        aria-label={t('A slanted grid of points with a stray point tied to its nearest neighbour', 'En yakın komşusuna bağlanmış başıboş bir nokta içeren eğik nokta ızgarası', '倾斜的点阵网格，其中一个离群点连接到最近的邻点')}
      >
        {LATTICE.map((p) => <circle key={`${p.x},${p.y}`} cx={p.x} cy={p.y} r="3.5" fill="#f4aebd" />)}
        <line x1={point.x} y1={point.y} x2={nearest.x} y2={nearest.y} stroke="#f4ac2a" strokeWidth="3" />
        <circle cx={nearest.x} cy={nearest.y} r="9" fill="none" stroke="#f4ac2a" strokeWidth="3" />
        <rect x={point.x - 6} y={point.y - 6} width="12" height="12" fill="#faeff2" />
      </svg>
      <figcaption className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <span className="max-w-[48ch] text-[0.95rem] leading-relaxed">
          {t('Finding the nearest dot is easy in two dimensions. Click anywhere to move the square.', 'İki boyutta en yakın noktayı bulmak kolaydır. Kareyi taşımak için herhangi bir yere tıkla.', '在二维空间中找到最近的点很容易。点击任意位置即可移动方块。')}
        </span>
        <button
          type="button" className="btn btn-line !min-h-11 text-sm" data-testid="button-move-point"
          onClick={() => setPoint({ x: 30 + Math.random() * 420, y: 30 + Math.random() * 240 })}
        >
          {t('Move it for me', 'Benim için taşı', '替我移动')}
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
    t('How it works | Post-Quantum Agents', 'Nasıl çalışır | Post-Quantum Agents', '工作原理 | Post-Quantum Agents'),
    t(
      'ML-DSA explained without the jargon: how it differs from ECDSA and Ed25519, what it costs, what it protects and what it does not.',
      "Teknik terimlere boğulmadan ML-DSA: ECDSA ve Ed25519'dan farkı, maliyeti, neyi koruduğu ve neyi korumadığı.",
      '不用术语解释 ML-DSA：它与 ECDSA 和 Ed25519 有何不同、成本如何、能保护什么以及不能保护什么。',
    ),
  );

  const toc = [
    ['problem', t('Why the old maths breaks', 'Eski matematik neden kırılır', '旧的数学为何会被破解')],
    ['mldsa', t('What ML-DSA does instead', 'ML-DSA bunun yerine ne yapar', 'ML-DSA 如何另辟蹊径')],
    ['size', t('What it costs', 'Bedeli ne', '成本如何')],
    ['signed', t('What the agent signs', 'Ajan neyi imzalar', '代理签署什么')],
    ['limits', t('What it does not protect', 'Neyi korumaz', '它无法保护什么')],
    ['simd', t('Where SIMD-0772 fits', "SIMD-0772'nin yeri", 'SIMD-0772 的定位')],
  ] as const;

  const protects = [
    t('Forging an agent signature, including by a future quantum computer, as far as anyone knows today.', 'Bugünkü bilgilere göre, gelecekteki bir kuantum bilgisayarla bile ajan imzasının taklit edilmesi.', '据目前所知，防止代理签名被伪造，包括被未来的量子计算机伪造。'),
    t('Changing the amount, recipient, account or chain after signing.', 'İmzadan sonra tutarın, alıcının, hesabın veya zincirin değiştirilmesi.', '防止签名后更改金额、收款地址、账户或链。'),
    t('Reusing an accepted action, or using one after its deadline.', 'Kabul edilmiş bir işlemin yeniden, süresi dolmuş bir işlemin sonradan kullanılması.', '防止重放已接受的操作，或在截止时间后使用操作。'),
    t('A single action that exceeds its limit or pays an address you did not allow, even if the agent signed it.', 'Ajan imzalamış olsa bile, limiti aşan veya izin vermediğin bir adrese ödeme yapan tek bir işlem.', '防止单次操作超出限额或向未列入白名单的地址付款，即使代理已为其签名也是如此。'),
  ];
  const notProtects = [
    t('The agent lab is a simulation. It sends no transactions to any chain.', 'Ajan laboratuvarı bir simülasyondur. Hiçbir zincire işlem göndermez.', '代理实验室是一个模拟环境，不会向任何链发送交易。'),
    t('The PQAgentAccount contract has not been audited. Do not put real funds behind it.', 'PQAgentAccount sözleşmesi denetimden geçmedi. Ona gerçek para emanet etme.', 'PQAgentAccount 合约尚未经过审计。请勿在其中存入真实资金。'),
    t('Ordinary wallets still use signatures that are not post-quantum. If one of them pays the network fee or controls the account, that part stays exposed.', 'Sıradan cüzdanlar hâlâ post-quantum olmayan imzalar kullanır. Ağ ücretini ödeyen veya hesabı yöneten cüzdan böyleyse o kısım açıkta kalır.', '普通钱包仍使用非后量子签名。如果网络手续费由这类钱包支付，或账户由其控制，那么相应部分仍会暴露在风险之中。'),
    t('A stolen agent key is still a stolen key. The rules limit each action, but they do not cap the total across many actions.', 'Çalınan bir ajan anahtarı yine çalınmış bir anahtardır. Kurallar her işlemi sınırlar ama birçok işlemin toplamına sınır koymaz.', '代理密钥被盗，依然意味着密钥被盗。规则会限制每次操作，但不会限制多次操作的总额。'),
    t('An agent can still make a poor decision inside its rules.', 'Bir ajan kuralların içinde kalarak da kötü bir karar verebilir.', '代理仍可能在规则范围内做出糟糕的决定。'),
  ];

  const prose = 'max-w-[64ch] space-y-5 text-lg leading-relaxed';
  const h2 = 'display mb-7 text-4xl sm:text-5xl';

  return (
    <>
      <section className="bg-rose">
        <div className="wrap py-14 lg:py-20">
          <AllDocs />
          <h1 className="display max-w-[15ch] text-5xl sm:text-7xl lg:text-8xl">{t('The same promise, on harder maths.', 'Aynı söz, daha zor bir matematik.', '同样的承诺，建立在更难的数学之上。')}</h1>
          <p className="mt-7 max-w-[60ch] text-lg leading-relaxed sm:text-xl">
            {t(
              'A signature proves two things: who approved a message, and that nobody changed it since. ML-DSA keeps that promise and replaces the maths underneath. You can read this page without any cryptography, and open the boxes when you want more.',
              'Bir imza iki şeyi kanıtlar: mesajı kimin onayladığını ve o andan beri kimsenin değiştirmediğini. ML-DSA bu sözü korur, altındaki matematiği değiştirir. Bu sayfayı kriptografi bilmeden okuyabilir, daha fazlasını istediğinde kutuları açabilirsin.',
              '签名能证明两件事：谁批准了这条消息，以及此后无人篡改它。ML-DSA 保留这一承诺，只替换底层数学原理。即使完全不懂密码学，也可以阅读本页；想了解更多时，再展开各个内容框。',
            )}
          </p>
        </div>
      </section>

      <div className="wrap grid gap-x-16 border-t-2 border-ink py-12 lg:grid-cols-[15rem_minmax(0,1fr)] lg:py-20">
        <nav className="mb-12 lg:mb-0" aria-label={t('On this page', 'Bu sayfada', '本页目录')}>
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
                  'BNB Chain 账户使用 ECDSA 签名。它通过一道谜题保护私钥：如果已知沿曲线走过一段长路的起点和终点，走了多少步？',
                )}
              </p>
              <p>
                {t(
                  "Ordinary computers have no practical way to count the steps. Shor's algorithm lets a large quantum computer do it efficiently, and longer keys do not help much.",
                  'Sıradan bilgisayarların adımları saymak için pratik bir yolu yoktur. Shor algoritması ise büyük bir kuantum bilgisayarın bunu verimli biçimde yapmasını sağlar. Anahtarı uzatmak da pek işe yaramaz.',
                  '普通计算机没有实用的方法数出这些步数。Shor 算法则能让大型量子计算机高效完成这项计算，延长密钥也没有太大帮助。',
                )}
              </p>
            </div>
            <Deeper id="exposure" title={t('When is a public key actually visible?', 'Açık anahtar tam olarak ne zaman görünür?', '公钥究竟何时可见？')}>
              <p>{t('On BNB Chain an address is a hash of the public key, and the key can be recovered from the first transaction the account signs.', 'BNB Chain’de adres, açık anahtarın özetidir; anahtar, hesabın imzaladığı ilk işlemden elde edilebilir.', '在 BNB Chain 上，地址是公钥的哈希值，而账户签署的第一笔交易可以推导出公钥。')}</p>
              <p>{t('The puzzle is the elliptic-curve discrete logarithm problem. Hash functions such as Keccak are affected far less by quantum computers.', "Bu bulmacanın adı eliptik eğri ayrık logaritma problemidir. Keccak gibi özet fonksiyonları kuantum bilgisayarlardan çok daha az etkilenir.", '这道谜题就是椭圆曲线离散对数问题。Keccak 等哈希函数受量子计算机的影响要小得多。')}</p>
            </Deeper>
          </section>

          <section id="mldsa">
            <h2 className={h2}>{toc[1][1]}</h2>
            <div className={prose}>
              <p>
                {t(
                  'ML-DSA hides the key in a different puzzle. Picture a slanted grid of dots and one stray point beside it. Which dot is closest?',
                  'ML-DSA anahtarı farklı bir bulmacaya saklar. Eğik bir nokta ızgarası ve yanında başıboş bir nokta düşün. Ona en yakın nokta hangisi?',
                  'ML-DSA 将密钥隐藏在另一道谜题中。想象一片倾斜的点阵，旁边有一个离群点。哪个点离它最近？',
                )}
              </p>
            </div>
            <Lattice />
            <div className={prose}>
              <p>
                {t(
                  'ML-DSA works with grids of more than a thousand dimensions. There, no efficient method is known for ordinary or quantum computers. That is strong evidence, built on years of public study, but it is not a proof.',
                  "ML-DSA binden fazla boyutlu ızgaralarla çalışır. Orada ne sıradan ne de kuantum bilgisayarlar için bilinen verimli bir yöntem vardır. Yıllar süren açık incelemeler buna güçlü bir dayanak sağlar, ancak bu matematiksel bir kanıt değildir.",
                  'ML-DSA 使用维度超过一千的网格。目前已知普通计算机和量子计算机都没有高效的解决方法。经过多年公开研究，这为其安全性提供了有力依据，但并非数学证明。',
                )}
              </p>
              <p>
                {t('The US standards institute NIST published ML-DSA in August 2024 as ', 'ABD standart kurumu NIST, ML-DSA standardını Ağustos 2024\'te yayımladı: ', '美国标准机构 NIST 于 2024 年 8 月发布了 ML-DSA 标准：')}
                <a href="https://csrc.nist.gov/pubs/fips/204/final" target="_blank" rel="noopener noreferrer" className="link" data-testid="link-fips-204">
                  FIPS 204 <ArrowUpRight className="inline size-4" aria-hidden="true" />
                </a>
              </p>
            </div>
            <Deeper id="equations" title={t('The version with equations', 'Denklemli anlatım', '含公式的版本')}>
              <p>{t('The secret is a pair of vectors with small coefficients, s₁ and s₂. The public key holds a seed for a random matrix A and most of the bits of t:', 'Gizli anahtar, katsayıları küçük iki vektörden oluşur: s₁ ve s₂. Açık anahtar, rastgele A matrisinin tohumunu ve t değerinin bitlerinin çoğunu içerir:', '秘密是两个系数较小的向量 s₁ 和 s₂。公钥包含随机矩阵 A 的种子，以及 t 中的大部分比特：')}</p>
              <Code>{'t = A·s₁ + s₂   (mod q),   q = 8380417'}</Code>
              <p>{t('To sign, pick a random mask y, commit to the high bits of A·y, hash that with the message to get a challenge c, and answer with z = y + c·s₁. If z would leak anything about the secret, the signer throws it away and tries again. This is called Fiat-Shamir with aborts.', 'İmzalamak için rastgele bir y maskesi seçilir, A·y değerinin yüksek bitlerine bağlanılır, bunlar mesajla birlikte özetlenerek c sınaması elde edilir ve z = y + c·s₁ yanıtı verilir. z gizli anahtar hakkında bilgi sızdıracaksa imzacı onu atar ve yeniden dener. Bu yönteme iptalli Fiat-Shamir denir.', '签名时，先选取一个随机掩码 y，再对 A·y 的高位作承诺；将其与消息一起哈希，得到挑战 c，然后给出 z = y + c·s₁ 作为响应。如果 z 可能泄露任何秘密信息，签名者就会丢弃它并重试。这称为带中止的 Fiat-Shamir。')}</p>
              <p>{t('Its security rests on the Module-LWE and Module-SIS problems. ML-DSA-44 targets NIST security category 2, and ML-DSA-65 targets category 3.', 'Güvenliği Module-LWE ve Module-SIS problemlerine dayanır. ML-DSA-44, NIST güvenlik kategorisi 2\'yi; ML-DSA-65 ise kategori 3\'ü hedefler.', '其安全性依赖 Module-LWE 和 Module-SIS 问题。ML-DSA-44 面向 NIST 安全类别 2，ML-DSA-65 则面向类别 3。')}</p>
            </Deeper>
          </section>

          <section id="size">
            <h2 className={h2}>{toc[2][1]}</h2>
            <div className={prose}>
              <p>{t('Space. A post-quantum signature is dozens of times larger, and every byte on a blockchain has to be sent, stored and paid for. These swatches are to scale, one cell per byte of signature.', 'Yer. Post-quantum bir imza onlarca kat daha büyüktür ve blokzincirdeki her bayt gönderilir, saklanır ve ücretlendirilir. Bu kumaş parçaları ölçeklidir: imzanın her baytı bir hücre.', '空间占用。后量子签名的体积会大出数十倍，而区块链上的每个字节都必须发送、存储并支付费用。这些色块按比例绘制，签名的每个字节对应一个格子。')}</p>
            </div>
            <div className="mt-10 flex flex-wrap items-end gap-x-10 gap-y-10">
              {SIZES.map((s) => (
                <figure key={s.id} className="max-w-full" data-testid={`card-size-${s.id}`}>
                  <div style={{ width: s.cols * CELL }} className="max-w-full">
                    <Cloth bytes={s.bytes} cols={s.cols} label={t(`${s.name}: ${num(s.sig)} byte signature, to scale`, `${s.name}: ${num(s.sig)} baytlık imza, ölçekli`, `${s.name}：${num(s.sig)} 字节签名，按比例绘制`)} />
                  </div>
                  <figcaption className="mt-3">
                    <strong className="block">{s.name}</strong>
                    <span className="text-sm">{t(`${num(s.sig)} bytes`, `${num(s.sig)} bayt`, `${num(s.sig)} 字节`)}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
            <div className="mt-12 overflow-x-auto" tabIndex={0} role="region" aria-label={t('Size table', 'Boyut tablosu', '大小对照表')}>
              <table className="w-full min-w-[34rem] border-t-2 border-ink text-left">
                <thead>
                  <tr className="border-b-2 border-ink">
                    {[t('Signature type', 'İmza türü', '签名类型'), t('Public key', 'Açık anahtar', '公钥'), t('Signature', 'İmza', '签名'), t('Quantum resistant', 'Kuantuma dayanıklı', '抗量子')].map((h) => (
                      <th key={h} scope="col" className="py-3 pr-4 font-bold">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {SIZES.map((s) => (
                    <tr key={s.id} className="border-b border-ink/25">
                      <th scope="row" className="py-3 pr-4 font-semibold">{s.name}</th>
                      <td className="mono py-3 pr-4 text-sm">{t(`${num(s.key)} bytes`, `${num(s.key)} bayt`, `${num(s.key)} 字节`)}</td>
                      <td className="mono py-3 pr-4 text-sm">{t(`${num(s.sig)} bytes`, `${num(s.sig)} bayt`, `${num(s.sig)} 字节`)}</td>
                      <td className="py-3 pr-4">{s.key > 1000 ? t('Designed to be', 'Bunun için tasarlandı', '设计目标') : t('No', 'Hayır', '否')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 max-w-[64ch] text-sm leading-relaxed text-muted-foreground">
              {t('ECDSA figures are for secp256k1 with a compressed public key and a recovery byte.', 'ECDSA değerleri, sıkıştırılmış açık anahtar ve kurtarma baytı kullanan secp256k1 içindir.', 'ECDSA 数据针对 secp256k1，使用压缩公钥和一个恢复字节。')}
            </p>
          </section>

          <section id="signed">
            <h2 className={h2}>{toc[3][1]}</h2>
            <div className={prose}>
              <p>{t('The agent signs one precise sentence: from this account, on this chain, send this amount to this address, as action number N, before this time. The verifier rebuilds that sentence from the action itself, so it never has to trust what the sender claims was signed.', 'Ajan tek ve kesin bir cümleyi imzalar: bu zincirdeki bu hesaptan, şu adrese, şu tutarı, N numaralı işlem olarak, şu saatten önce gönder. Doğrulayıcı bu cümleyi işlemin kendisinden yeniden kurar. Böylece gönderenin neyin imzalandığına dair iddiasına güvenmesi gerekmez.', '代理签署一句明确无误的话：在这条链上，从这个账户向这个地址发送这笔金额，作为第 N 号操作，并且必须在这个时间之前完成。验证器会根据操作本身重新构造这句话，因此无需相信发送方对签名内容的说法。')}</p>
            </div>
            <Deeper id="encoding" title={t('The exact bytes', 'Baytı baytına içerik', '精确字节内容')}>
              <p>{t('The message is a 32-byte Keccak hash, matching actionDigest in the PQAgentAccount contract. It is signed with ML-DSA-65 and an empty context.', 'Mesaj 32 baytlık bir Keccak özetidir ve PQAgentAccount sözleşmesindeki actionDigest ile aynıdır. ML-DSA-65 ve boş bağlamla imzalanır.', '消息是一个 32 字节的 Keccak 哈希，与 PQAgentAccount 合约中的 actionDigest 相符。它使用 ML-DSA-65 和空上下文进行签名。')}</p>
              <Code>{'keccak256(abi.encode(\n  DOMAIN, chainid, account, nonce,\n  target, value, keccak256(data), deadline\n))'}</Code>
            </Deeper>
          </section>

          <section id="limits">
            <h2 className={h2}>{t('What it protects, and what it does not', 'Neyi korur, neyi korumaz', '它能保护什么，不能保护什么')}</h2>
            <div className="grid gap-0 border-2 border-ink xl:grid-cols-[1fr_1.25fr]">
              <div className="bg-teal p-6 text-paper sm:p-8">
                <h3 className="display text-2xl">{t('It guards against', 'Şunlara karşı korur', '它可以防范')}</h3>
                <ul className="mt-6 space-y-5">
                  {protects.map((p) => <li key={p} className="flex gap-3 leading-relaxed"><Check className="mt-1 size-5 shrink-0" aria-hidden="true" />{p}</li>)}
                </ul>
              </div>
              <div className="border-t-2 border-ink bg-saffron p-6 sm:p-8 xl:border-l-2 xl:border-t-0">
                <h3 className="display text-2xl">{t('It does not change this', 'Şunları değiştirmez', '它不会改变这些方面')}</h3>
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
                {t('This project was inspired by ', 'Bu projenin ilham kaynağı, ', '本项目的灵感来自 ')}
                <a href={CHAINS.solana.sources[0]!.url} target="_blank" rel="noopener noreferrer" className="link" data-testid="link-simd-0772">SIMD-0772</a>
                {t(', a draft proposal for Solana. It works on a different layer.', ' adlı Solana taslak önerisidir. Ancak o öneri farklı bir katmanla ilgilidir.', '，这是 Solana 的一项提案草案，作用于不同的层面。')}
              </p>
              <p>
                {t(
                  'SIMD-0772 is about consensus finality: how validators agree that a block is permanent. This project is about authorisation: whether one agent was allowed to take one action. Making either of them post-quantum does not make the other so.',
                  'SIMD-0772 mutabakat kesinliğiyle, yani doğrulayıcı düğümlerin bir bloğun kalıcı olduğunda nasıl anlaştığıyla ilgilidir. Bu proje ise yetkilendirmeyle ilgilidir: Bir ajanın belirli bir işlemi yapmaya izni var mıydı? Birinin post-quantum olması diğerini post-quantum yapmaz.',
                  'SIMD-0772 关注的是共识最终性：验证者如何就区块已永久确定达成一致。本项目关注的是授权：某个代理是否获准执行某项操作。让其中一方具备后量子能力，并不会让另一方也具备后量子能力。',
                )}
              </p>
              <p>{t('The project is not affiliated with BNB Chain or Solana.', 'Projenin BNB Chain veya Solana ile bağlantısı yoktur.', '本项目与 BNB Chain 或 Solana 均无关联。')}</p>
            </div>
            <Link href="/lab" className="btn btn-ink mt-10" data-testid="link-how-lab">
              {t('See it in the lab', 'Laboratuvarda gör', '在实验室中体验')} <ArrowRight className="size-5" />
            </Link>
          </section>
        </div>
      </div>
    </>
  );
}
