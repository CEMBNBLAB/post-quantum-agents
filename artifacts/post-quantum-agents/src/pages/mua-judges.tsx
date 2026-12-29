import { Link } from 'wouter';
import { Check, ExternalLink, Eye, EyeOff, Lock, Scale, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react';
import { useLang, usePageMeta } from '@/lib/i18n';

const V6_VAULT = '0xE3a23153AA3BCFbc8b0f0cd887E5a9819A1fa00C';
const BSCSCAN_ADDR = `https://testnet.bscscan.com/address/${V6_VAULT}`;
const BSCSCAN_TX = (hash: string) => `https://testnet.bscscan.com/tx/${hash}`;
const SOURCIFY_URL = `https://repo.sourcify.dev/97/${V6_VAULT}`;

const shortHash = (h: string) => `${h.slice(0, 10)}…${h.slice(-6)}`;

interface EvidenceRow {
  claim: [string, string, string];
  fn: string;
  txHash: string;
  outsiderSees: [string, string, string];
  memberSees: [string, string, string];
}

const EVIDENCE: EvidenceRow[] = [
  {
    claim: [
      'Silent Duress Approval (Anti-Coercion)',
      'Sessiz Baskı Onayı (Zorlamaya Karşı)',
      '静默胁迫批准（抗胁迫）',
    ],
    fn: 'execute(2, DuressApproval[])',
    txHash: '0x2ec9a6a8359a6c0a04a151061649a476fabb6c516cd27b9a0911c42a43117987',
    outsiderSees: [
      'Normal Paid tx (status 0x1, 43 logs, 11,780 B calldata, 1,654,840 gas). Indistinguishable from normal.',
      'Normal Paid işlemi (durum 0x1, 43 log, 11.780 B calldata, 1.654.840 gas). Normal ödemeden ayırt edilemez.',
      '普通 Paid 交易（状态 0x1，43 条日志，11,780 B calldata，1,654,840 gas），与正常付款无法区分。',
    ],
    memberSees: [
      'Moved 0.0 cUSDC, duressTriggered = true, needsMore = false. Team gets silent alert; funds untouched.',
      '0,0 cUSDC taşındı, duressTriggered = true, needsMore = false. Ekip sessiz uyarı alır; para yerinde kalır.',
      '实际转出 0.0 cUSDC，duressTriggered = true，needsMore = false。团队收到静默警报，资金未动。',
    ],
  },
  {
    claim: [
      'Normal Under-Limit Payment (30 <= 50 cUSDC)',
      'Normal Limit Altı Ödeme (30 <= 50 cUSDC)',
      '常规限额内付款（30 <= 50 cUSDC）',
    ],
    fn: 'execute(0, DuressApproval[])',
    txHash: '0x604f9192d4ea6f65af5b522557e02484102d164afb50325da51c819c724e51f0',
    outsiderSees: [
      'Same Paid tx shape (status 0x1, 43 logs, 11,780 B calldata, 1,656,852 gas). Encrypted handles only.',
      'Aynı Paid işlem yapısı (durum 0x1, 43 log, 11.780 B calldata, 1.656.852 gas). Yalnızca şifreli handle.',
      '相同 Paid 交易结构（状态 0x1，43 条日志，11,780 B calldata，1,656,852 gas），仅见密文句柄。',
    ],
    memberSees: [
      'Moved 30.0 cUSDC, duressTriggered = false, needsMore = false.',
      '30,0 cUSDC taşındı, duressTriggered = false, needsMore = false.',
      '实际转出 30.0 cUSDC，duressTriggered = false，needsMore = false。',
    ],
  },
  {
    claim: [
      'Private Proof of Funding — Covered (YES)',
      'Gizli Fonlama Kanıtı — Karşılar (EVET)',
      '私密资金证明——余额充足（是）',
    ],
    fn: 'proveFunding(0)',
    txHash: '0xa64b62592ad8d4f271067201529e94d8618b4d7ddcf2cbacfbc7a87fb31cfff8',
    outsiderSees: [
      'Opaque ebool handle on chain. Neither vault balance nor invoice amount is revealed.',
      'Zincirde opak ebool handle. Ne kasa bakiyesi ne de fatura tutarı açıklanır.',
      '链上仅见不透明 ebool 句柄，金库余额与发票金额均未暴露。',
    ],
    memberSees: [
      'Both vault member and recipient (p.to) decrypt true (30 <= 400 cUSDC). Vault balance stays hidden.',
      'Hem kasa üyesi hem alıcı (p.to) true çözer (30 <= 400 cUSDC). Kasa bakiyesi gizli kalır.',
      '金库成员与收款方（p.to）均解密为 true（30 <= 400 cUSDC），金库余额保密。',
    ],
  },
  {
    claim: [
      'Private Proof of Funding — Insufficient (NO)',
      'Gizli Fonlama Kanıtı — Yetersiz (HAYIR)',
      '私密资金证明——余额不足（否）',
    ],
    fn: 'proveFunding(1)',
    txHash: '0xbdebea00005bc6e7274f0d79b82a41d26d4ad47456d366a2714ddf9960b9d6a0',
    outsiderSees: [
      'Identical opaque ebool handle; outsiders cannot tell YES from NO.',
      'Aynı opak ebool handle; dışarıdakiler EVET ile HAYIR farkını göremez.',
      '相同的不透明 ebool 句柄，外部无法区分“是”或“否”。',
    ],
    memberSees: [
      'Recipient (p.to) decrypts false (900 > 400 cUSDC) without learning the exact balance.',
      'Alıcı (p.to) tam bakiyeyi öğrenmeden false çözer (900 > 400 cUSDC).',
      '收款方（p.to）解密为 false（900 > 400 cUSDC），仍不知确切余额。',
    ],
  },
  {
    claim: [
      'Hidden Voting Weights — Activate [3, 1, 1], Quorum 4',
      'Gizli Oy Ağırlıkları — [3, 1, 1], Yeter Sayı 4 Etkinleştirme',
      '隐藏投票权重——启用 [3, 1, 1]，门槛 4',
    ],
    fn: 'activateWeights(0, 3-of-3)',
    txHash: '0xe382db80ac8dd9c1010388f5ae94a9f3ade0751844c08606a11d30a6dbc865be',
    outsiderSees: [
      'WeightsActivated event with encrypted handles only; nobody knows who holds weight 3.',
      'Yalnızca şifreli handle içeren WeightsActivated olayı; kimin 3 ağırlığa sahip olduğu bilinmez.',
      '仅含密文句柄的 WeightsActivated 事件，无人知晓谁持有权重 3。',
    ],
    memberSees: [
      'Weighted mode active. Members privately decrypt weights [3, 1, 1] and hidden quorum 4.',
      'Ağırlıklı mod aktif. Üyeler [3, 1, 1] ağırlıklarını ve gizli 4 yeter sayısını çözer.',
      '权重模式已启用，成员可私密解密权重 [3, 1, 1] 与隐藏门槛 4。',
    ],
  },
  {
    claim: [
      'Hidden Weights Enforced — Low Weight (2 < 4) Moves 0',
      'Gizli Ağırlık Uygulaması — Düşük Ağırlık (2 < 4) 0 Gönderir',
      '隐藏权重执行——权重不足（2 < 4）静默转出 0',
    ],
    fn: 'execute(4, [m1, m2])',
    txHash: '0xe3ad856c5fbe9c7935070f485e0da9b06c978ce6108700fad04377bcd0f8d130',
    outsiderSees: [
      'Normal Paid tx; outsiders cannot tell why no funds left or which signers lacked quorum.',
      'Normal Paid işlemi; dışarıdakiler para çıkmadığını ya da kimin yetersiz kaldığını bilemez.',
      '普通 Paid 交易，外部无法得知资金未转出或哪些签名者权重不足。',
    ],
    memberSees: [
      'Moved 0.0 cUSDC, needsMore = true. Quorum retry (tx 0x0c56…c542) then moved 20.0 cUSDC.',
      '0,0 cUSDC taşındı, needsMore = true. Yeter sayı denemesi (tx 0x0c56…c542) 20,0 cUSDC gönderdi.',
      '转出 0.0 cUSDC，needsMore = true；达标重试（tx 0x0c56…c542）随后转出 20.0 cUSDC。',
    ],
  },
  {
    claim: [
      'Encrypted Spending Limit (50 cUSDC) — Over-Limit 0 + Retry 80',
      'Şifreli Harcama Limiti (50 cUSDC) — Limit Üstü 0 + Yeniden Deneme 80',
      '加密支出限额（50 cUSDC）——超限转出 0 + 重试转出 80',
    ],
    fn: 'execute(3) -> retry(3)',
    txHash: '0x104ebdca570e2b2bf26fd1d13d88c87cf12413e1cbf9cbeb96a12be054c54628',
    outsiderSees: [
      'Attempt 1 (2 sigs) looks identical to a normal transfer (1,658,696 gas). Limit value stays hidden.',
      '1. deneme (2 imza) normal transferle aynı görünür (1.658.696 gas). Limit değeri gizlidir.',
      '第 1 次尝试（2 签名）与普通转账外观一致（1,658,696 gas），限额保密。',
    ],
    memberSees: [
      'Attempt 1 moved 0.0 cUSDC (needsMore = true); 3-of-3 retry (0xf2b7…7e4b) moved 80.0 cUSDC.',
      '1. deneme 0,0 cUSDC taşıdı (needsMore = true); 3/3 yeniden deneme (0xf2b7…7e4b) 80,0 cUSDC taşıdı.',
      '第 1 次转出 0.0 cUSDC（needsMore = true）；3/3 重试（0xf2b7…7e4b）转出 80.0 cUSDC。',
    ],
  },
  {
    claim: [
      'Sealed Counter-Offers (Ceilings [90, 40, 30] -> Pays 40)',
      'Kapalı Karşı Teklifler (Tavanlar [90, 40, 30] -> 40 Öder)',
      '密封还价（上限 [90, 40, 30] -> 支付 40）',
    ],
    fn: 'settleOffers(5, DuressApproval[])',
    txHash: '0x4e435881183f31c81a850e421b0cb4236cd2d5c300fa48a932d485ba60f75ddf',
    outsiderSees: [
      'OffersSettled event with offeredMask = 7 only. Individual ceilings and final payout stay encrypted.',
      'Yalnızca offeredMask = 7 içeren OffersSettled olayı. Bireysel tavanlar ve sonuç tutar şifrelidir.',
      '仅含 offeredMask = 7 的 OffersSettled 事件，个人上限与最终金额全程加密。',
    ],
    memberSees: [
      'Member 0 decrypted own ceiling (90), Member 1 was rejected by FHE ACL. Settled at 40.0 cUSDC.',
      '0. üye kendi tavanını (90) çözdü, 1. üye FHE ACL tarafından reddedildi. 40,0 cUSDC olarak sonuçlandı.',
      '成员 0 解密自身上限（90），成员 1 被 FHE ACL 拒绝；最终按 40.0 cUSDC 结算。',
    ],
  },
];

export default function MuaJudgesPage() {
  const { t, lang } = useLang();
  const pick = (v: [string, string, string]) => (lang === 'tr' ? v[1] : lang === 'zh' ? v[2] : v[0]);
  usePageMeta(
    t('Mua v6 for Judges | Post-Quantum Agents', 'Jüriler İçin Mua v6 | Post-Quantum Agents', 'Mua v6 评委验证页 | Post-Quantum Agents'),
    t('Verify every Mua v6 privacy and post-quantum claim on BSC Testnet in 2 minutes: Sourcify exact match, 28 live E2E transactions, and normal vs. duress on-chain measurements.', 'Her Mua v6 gizlilik ve post-quantum iddiasını BSC Testnet üzerinde 2 dakikada doğrulayın: Sourcify tam eşleşme, 28 canlı E2E işlemi ve normal/baskı zincir ölçümleri.', '2 分钟内验证 BSC 测试网上的每项 Mua v6 隐私与后量子声明：Sourcify 精确匹配、28 笔链上 E2E 交易与正常/胁迫链上实测对比。'),
  );

  return (
    <div className="bg-paper text-ink">
      <section className="border-b-2 border-ink bg-rose/30 py-10 lg:py-14">
        <div className="wrap">
          <p className="mono text-xs font-bold uppercase tracking-widest text-madder">
            {t('BNB Privacy Hackathon · Zama Confidential Track · Proof Page', 'BNB Gizlilik Hackathonu · Zama Gizli Finans · Kanıt Sayfası', 'BNB 隐私黑客松 · Zama 保密赛道 · 验证证明页')}
          </p>
          <h1 className="display mt-2 text-3xl sm:text-5xl">
            {t('Mua v6 for Judges', 'Jüriler İçin Mua v6', 'Mua v6 评委验证指南')}
          </h1>
          <p className="mt-3 max-w-[70ch] text-base leading-relaxed text-muted-foreground">
            {t(
              'Check every post-quantum (BEP-736 ML-DSA-65) and Zama FHE privacy claim in about 2 minutes. No wallet, no sign-up—every claim below links to its live BSC Testnet transaction.',
              'Her post-quantum (BEP-736 ML-DSA-65) ve Zama FHE gizlilik iddiasını yaklaşık 2 dakikada doğrulayın. Cüzdan veya kayıt gerekmez; aşağıdaki her iddia canlı BSC Testnet işlemine bağlanır.',
              '约 2 分钟即可验证全部后量子（BEP-736 ML-DSA-65）与 Zama FHE 隐私声明。无需钱包或注册，下方每项声明均链接至真实 BSC 测试网交易。',
            )}
          </p>

          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="border-2 border-ink bg-paper p-4">
              <p className="mono text-[11px] font-bold uppercase text-muted-foreground">{t('Verified v6 Vault (Chain 97)', 'Doğrulanmış v6 Kasası (Zincir 97)', '已验证 v6 金库（链 97）')}</p>
              <a href={BSCSCAN_ADDR} target="_blank" rel="noreferrer" className="mono mt-1 inline-flex items-center gap-1 text-xs font-bold underline">
                {shortHash(V6_VAULT)} <ExternalLink className="size-3" />
              </a>
              <p className="mt-1 text-xs text-teal font-bold">
                <a href={SOURCIFY_URL} target="_blank" rel="noreferrer" className="underline">
                  {t('Sourcify exact_match', 'Sourcify exact_match', 'Sourcify 精确匹配')}
                </a>
              </p>
            </div>
            <div className="border-2 border-ink bg-paper p-4">
              <p className="mono text-[11px] font-bold uppercase text-muted-foreground">{t('Live BSC Testnet E2E', 'Canlı BSC Testnet E2E', 'BSC 测试网链上 E2E')}</p>
              <p className="display mt-1 text-2xl">28 {t('txs', 'işlem', '笔交易')}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t('400 -> 230 cUSDC final balance', '400 -> 230 cUSDC son bakiye', '400 -> 230 cUSDC 最终余额')}</p>
            </div>
            <div className="border-2 border-ink bg-paper p-4">
              <p className="mono text-[11px] font-bold uppercase text-muted-foreground">{t('Duress Indistinguishability', 'Baskı Ayırt Edilemezliği', '胁迫不可区分性')}</p>
              <p className="display mt-1 text-2xl text-teal">0.12%</p>
              <p className="mt-1 text-xs text-muted-foreground">{t('Same selector, 11,780 B calldata, 43 logs', 'Aynı selector, 11.780 B calldata, 43 log', '相同选择器、11,780 B calldata、43 日志')}</p>
            </div>
            <div className="border-2 border-ink bg-paper p-4">
              <p className="mono text-[11px] font-bold uppercase text-muted-foreground">{t('Automated Test Suite', 'Otomatik Test Paketi', '自动化测试套件')}</p>
              <p className="display mt-1 text-2xl">403 / 403</p>
              <p className="mt-1 text-xs text-muted-foreground">{t('Contracts 252 · Web 58 · API 52 · SDK 31 · Ext 5 · Srv 5', 'Kontrat 252 · Web 58 · API 52 · SDK 31 · Ekl 5 · Srv 5', '合约 252 · Web 58 · API 52 · SDK 31 · 插件 5 · 服务 5')}</p>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/mua/sandbox" className="btn btn-ink !py-2 !text-sm">
              <Sparkles className="mr-1.5 inline size-4" aria-hidden="true" />
              {t('Open 30s Judge Sandbox', '30 sn Jüri Demo Ortamını Aç', '打开 30 秒评委沙盒')}
            </Link>
            <Link href="/mua" className="btn btn-line !py-2 !text-sm">
              {t('Create a Real v6 Vault', 'Gerçek v6 Kasası Oluştur', '创建真实 v6 金库')}
            </Link>
            <Link href="/verify" className="btn btn-line !py-2 !text-sm">
              {t('Verify Bytecode & ML-DSA-65', 'Bayt Kodu ve ML-DSA-65 Doğrula', '验证字节码与 ML-DSA-65')}
            </Link>
          </div>
        </div>
      </section>

      <section className="border-b-2 border-ink py-10">
        <div className="wrap">
          <h2 className="display text-2xl sm:text-3xl">{t('2-Minute Judging Quick Start', '2 Dakikalık Jüri Hızlı Başlangıç', '2 分钟评委快速验看')}</h2>
          <div className="mt-4 overflow-x-auto border-2 border-ink">
            <table className="w-full text-left text-sm">
              <thead className="border-b-2 border-ink bg-rose/40 mono text-xs uppercase">
                <tr>
                  <th className="p-3">{t('Time', 'Süre', '时间')}</th>
                  <th className="p-3">{t('Do', 'Adım', '操作')}</th>
                  <th className="p-3">{t('See', 'Sonuç', '效果')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/20">
                <tr>
                  <td className="mono p-3 font-bold">0:00</td>
                  <td className="p-3">{t('Open /mua/sandbox and sign the $8,000 payment with duress PIN 9911.', '/mua/sandbox açın ve 8.000 $ ödemeyi 9911 baskı parolasıyla imzalayın.', '打开 /mua/sandbox，用胁迫口令 9911 签署 8,000 美元付款。')}</td>
                  <td className="p-3">{t('Public / Attacker view shows a normal confirmed tx; Member view shows $0 moved + silent duress alert.', 'Herkese Açık / Saldırgan görünümü normal onaylı işlem gösterir; Üye görünümü 0 $ + sessiz baskı uyarısı gösterir.', '公开/攻击者视图显示正常已确认交易；成员视图显示转出 $0 及静默胁迫警报。')}</td>
                </tr>
                <tr>
                  <td className="mono p-3 font-bold">0:40</td>
                  <td className="p-3">{t('Test Hidden Voting Weights and Private Proof of Funding, then switch to Recipient View.', 'Gizli Oy Ağırlıkları ve Gizli Fonlama Kanıtını deneyin, ardından Alıcı Görünümüne geçin.', '测试隐藏投票权重与私密资金证明，然后切换至收款方视图。')}</td>
                  <td className="p-3">{t('Recipient sees only Covered = YES (never the vault balance); low-weight signers silently move $0.', 'Alıcı yalnızca Karşılar = EVET görür (bakiye gizli); düşük ağırlıklı imzacılar sessizce 0 $ gönderir.', '收款方仅见“余额充足 = 是”（余额保密）；权重不足的签名者静默转出 $0。')}</td>
                </tr>
                <tr>
                  <td className="mono p-3 font-bold">1:15</td>
                  <td className="p-3">{t('Click the Normal vs. Silent Duress BSC Testnet tx links in the table below.', 'Aşağıdaki tabloda Normal ve Sessiz Baskı BSC Testnet işlem linklerine tıklayın.', '点击下方表格中的“正常付款”与“静默胁迫” BSC 测试网交易链接。')}</td>
                  <td className="p-3">{t('Identical selector (0xf8a751a9), identical 11,780-byte calldata, identical 43 logs, 0.12% gas diff.', 'Aynı selector (0xf8a751a9), aynı 11.780 bayt calldata, aynı 43 log, %0,12 gas farkı.', '完全相同的选择器（0xf8a751a9）、11,780 字节 calldata、43 条日志，Gas 差仅 0.12%。')}</td>
                </tr>
                <tr>
                  <td className="mono p-3 font-bold">1:45</td>
                  <td className="p-3">{t('Open Sourcify or /verify for 0xE3a2…a00C.', '0xE3a2…a00C için Sourcify veya /verify açın.', '打开 Sourcify 或 /verify 检查 0xE3a2…a00C。')}</td>
                  <td className="p-3">{t('Exact creation + runtime bytecode match on BSC Testnet (chain 97) with native BEP-736 ML-DSA-65 precompile 0x71.', 'BSC Testnet (zincir 97) üzerinde yerel BEP-736 ML-DSA-65 ön derlemesi 0x71 ile tam bayt kodu eşleşmesi.', 'BSC 测试网（链 97）创建与运行时字节码精确匹配，原生调用 BEP-736 ML-DSA-65 预编译 0x71。')}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="border-b-2 border-ink bg-rose/20 py-10" data-testid="section-indistinguishability">
        <div className="wrap">
          <div className="flex items-center gap-2">
            <ShieldAlert className="size-6 text-madder" aria-hidden="true" />
            <h2 className="display text-2xl sm:text-3xl">{t('On-Chain Indistinguishability: Normal vs. Silent Duress', 'Zincir Üstü Ayırt Edilemezlik: Normal ve Sessiz Baskı', '链上不可区分性实测：正常付款 vs. 静默胁迫')}</h2>
          </div>
          <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-muted-foreground">
            {t(
              'Measured directly from BSC Testnet receipts of two 2-of-3 payments on the same v6 vault with identical contract state. An attacker watching BscScan cannot distinguish the coerced approval from a real transfer.',
              'Aynı v6 kasasında aynı kontrat durumunda iki adet 2/3 ödemenin gerçek BSC Testnet makbuzlarından ölçüldü. BscScan izleyen bir saldırgan baskı onayını gerçek transferden ayırt edemez.',
              '直接采集自同一 v6 金库、相同合约状态下两笔 2-of-3 付款的 BSC 测试网回执。监控 BscScan 的攻击者无法区分胁迫批准与正常转账。',
            )}
          </p>

          <div className="mt-5 overflow-x-auto border-2 border-ink bg-paper">
            <table className="w-full text-left text-sm">
              <thead className="border-b-2 border-ink bg-ink text-paper mono text-xs uppercase">
                <tr>
                  <th className="p-3">{t('On-Chain Metric', 'Zincir Üstü Ölçüm', '链上指标')}</th>
                  <th className="p-3">{t('Normal Payment (#0)', 'Normal Ödeme (#0)', '正常付款（#0）')}</th>
                  <th className="p-3">{t('Silent Duress (#2)', 'Sessiz Baskı (#2)', '静默胁迫（#2）')}</th>
                  <th className="p-3">{t('Difference', 'Fark', '差异')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/20 mono text-xs">
                <tr>
                  <td className="p-3 font-sans font-bold">{t('Transaction Hash', 'İşlem Özeti', '交易哈希')}</td>
                  <td className="p-3"><a href={BSCSCAN_TX('0x604f9192d4ea6f65af5b522557e02484102d164afb50325da51c819c724e51f0')} target="_blank" rel="noreferrer" className="underline">0x604f9192…4e51f0</a></td>
                  <td className="p-3"><a href={BSCSCAN_TX('0x2ec9a6a8359a6c0a04a151061649a476fabb6c516cd27b9a0911c42a43117987')} target="_blank" rel="noreferrer" className="underline">0x2ec9a6a8…117987</a></td>
                  <td className="p-3 font-sans">{t('Both confirmed (0x1)', 'İkisi de onaylı (0x1)', '均已确认（0x1）')}</td>
                </tr>
                <tr>
                  <td className="p-3 font-sans font-bold">{t('Function Selector', 'Fonksiyon Seçici', '函数选择器')}</td>
                  <td className="p-3">0xf8a751a9</td>
                  <td className="p-3">0xf8a751a9</td>
                  <td className="p-3 font-sans font-bold text-teal">{t('Identical', 'Birebir aynı', '完全相同')}</td>
                </tr>
                <tr>
                  <td className="p-3 font-sans font-bold">{t('Calldata Size', 'Calldata Boyutu', 'Calldata 大小')}</td>
                  <td className="p-3">11,780 B</td>
                  <td className="p-3">11,780 B</td>
                  <td className="p-3 font-sans font-bold text-teal">{t('Identical (0 B diff)', 'Birebir aynı (0 B fark)', '完全相同（0 字节差）')}</td>
                </tr>
                <tr>
                  <td className="p-3 font-sans font-bold">{t('Event Logs & Order', 'Olay Logları ve Sırası', '事件日志与顺序')}</td>
                  <td className="p-3">43 logs</td>
                  <td className="p-3">43 logs</td>
                  <td className="p-3 font-sans font-bold text-teal">{t('Identical emitters, topics & lengths', 'Aynı göndericiler, topic ve uzunluklar', '触发合约、Topic 与长度完全一致')}</td>
                </tr>
                <tr>
                  <td className="p-3 font-sans font-bold">{t('Gas Used', 'Harcanan Gas', 'Gas 消耗')}</td>
                  <td className="p-3">1,656,852</td>
                  <td className="p-3">1,654,840</td>
                  <td className="p-3 font-sans">{t('2,012 gas (0.12% EVM noise)', '2.012 gas (%0,12 EVM gürültüsü)', '2,012 gas（0.12% EVM 正常波动）')}</td>
                </tr>
                <tr className="bg-rose/30">
                  <td className="p-3 font-sans font-bold">{t('Actual cUSDC Moved (Members Only)', 'Gerçekte Taşınan cUSDC (Yalnızca Üyeler)', '实际转出 cUSDC（仅成员可见）')}</td>
                  <td className="p-3 font-bold text-teal">30.0 cUSDC</td>
                  <td className="p-3 font-bold text-madder">0.0 cUSDC (duress=true)</td>
                  <td className="p-3 font-sans font-bold">{t('Funds stayed safe in vault', 'Fonlar kasada güvende kaldı', '资金安全留在金库内')}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="py-10" data-testid="section-claim-evidence">
        <div className="wrap">
          <div className="flex items-center gap-2">
            <ShieldCheck className="size-6 text-teal" aria-hidden="true" />
            <h2 className="display text-2xl sm:text-3xl">{t('Claim-to-Transaction Evidence (Outsider vs. Member View)', 'İddia–İşlem Kanıt Tablosu (Dışarıdakiler vs. Üyeler)', '声明与链上交易证据表（外部视图 vs. 成员视图）')}</h2>
          </div>
          <div className="mt-5 space-y-4">
            {EVIDENCE.map((row) => (
              <article key={row.txHash} className="border-2 border-ink bg-paper p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="display text-xl">{pick(row.claim)}</h3>
                  <div className="flex flex-wrap items-center gap-3 mono text-xs">
                    <span className="border border-ink px-2 py-0.5">{row.fn}</span>
                    <a href={BSCSCAN_TX(row.txHash)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-madder underline">
                      {shortHash(row.txHash)} <ExternalLink className="size-3" />
                    </a>
                  </div>
                </div>
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <div className="border border-ink/40 bg-rose/20 p-3 text-xs leading-relaxed">
                    <p className="mb-1 flex items-center gap-1.5 font-bold uppercase tracking-wide text-muted-foreground">
                      <EyeOff className="size-3.5" aria-hidden="true" />
                      {t('What an outsider / attacker sees on BscScan', 'Dışarıdaki / saldırgan BscScan üzerinde ne görür', '外部人员 / 攻击者在 BscScan 上看到的内容')}
                    </p>
                    <p>{pick(row.outsiderSees)}</p>
                  </div>
                  <div className="border border-teal bg-teal/10 p-3 text-xs leading-relaxed">
                    <p className="mb-1 flex items-center gap-1.5 font-bold uppercase tracking-wide text-teal">
                      <Eye className="size-3.5" aria-hidden="true" />
                      {t('What vault members (or recipient) decrypt', 'Kasa üyeleri (veya alıcı) neyi çözer', '金库成员（或收款方）解密看到的内容')}
                    </p>
                    <p>{pick(row.memberSees)}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>

          <div className="mt-8 border-2 border-ink bg-rose/30 p-5 text-sm">
            <p className="flex items-center gap-2 font-bold">
              <Check className="size-4 text-teal" aria-hidden="true" />
              {t(
                'Final E2E Accounting Proof: 400 cUSDC deposited − 30 (normal) − 0 (silent duress) − 80 (over-limit retry) − 20 (weighted quorum retry) − 40 (sealed counter-offers) = 230.0 cUSDC decrypted final balance.',
                'Son E2E Muhasebe Kanıtı: 400 cUSDC yatırıldı − 30 (normal) − 0 (sessiz baskı) − 80 (limit üstü yeniden deneme) − 20 (ağırlıklı yeter sayı) − 40 (kapalı karşı teklifler) = 230,0 cUSDC çözülen son bakiye.',
                '最终 E2E 账目验证：存入 400 cUSDC − 30（正常）− 0（静默胁迫）− 80（超限重试）− 20（权重达标重试）− 40（密封还价）= 解密后最终余额 230.0 cUSDC。',
              )}
            </p>
            <p className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <Lock className="size-3.5 shrink-0" aria-hidden="true" />
              <Scale className="size-3.5 shrink-0" aria-hidden="true" />
              {t(
                'Unaudited prototype on BSC Testnet (chain 97) combining BEP-736 ML-DSA-65 post-quantum signatures with Zama FHE ERC-7984 confidential cUSDC.',
                'BEP-736 ML-DSA-65 post-quantum imzaları ile Zama FHE ERC-7984 gizli cUSDC tokenini birleştiren, BSC Testnet (zincir 97) üzerinde denetlenmemiş prototip.',
                'BSC 测试网（链 97）上结合 BEP-736 ML-DSA-65 后量子签名与 Zama FHE ERC-7984 保密 cUSDC 的未审计原型。',
              )}
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
