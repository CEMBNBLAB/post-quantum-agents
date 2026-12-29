import { useState } from 'react';
import { Link } from 'wouter';
import { AlertTriangle, CheckCircle2, Eye, EyeOff, Lock, Scale, ShieldAlert, ShieldCheck, Sparkles, UserCheck } from 'lucide-react';
import { useLang, usePageMeta } from '@/lib/i18n';

type ViewMode = 'public' | 'member' | 'recipient';
type ScenarioId = 'duress' | 'weights' | 'funding' | 'limit' | 'offers';

interface TxRecord {
  id: number;
  scenario: ScenarioId;
  txHash: string;
  eventName: 'Paid' | 'OffersSettled' | 'FundingProved';
  to: string;
  signers: string;
  publicCiphertext: string;
  requestedUsd: number;
  actualMovedUsd: number;
  duressTriggered: boolean;
  needsMore: boolean;
  fundedResult: boolean | null;
  memberSummary: string;
  recipientSummary: string;
}

const FAKE_HASHES = [
  '0x8b4e91c2f7a03d65e19a4c8b2d70f3e19a8c5d4e2f1a6b7c8d9e0f1a2b3c4d5e',
  '0x3f7a2d1e9c8b4a65f0123456789abcdef0123456789abcdef0123456789ab012',
  '0x6c9d1e4f8a2b3c5d7e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c34',
  '0x9e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e56',
  '0x1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a78',
];

const V6_TESTNET_VAULT = '0xE3a23153AA3BCFbc8b0f0cd887E5a9819A1fa00C';

export default function MuaSandboxPage() {
  const { t } = useLang();
  usePageMeta(
    t('Mua v6 Judge Sandbox | Post-Quantum Agents', 'Mua v6 Jüri Test Ortamı | Post-Quantum Agents', 'Mua v6 评委沙盒 | Post-Quantum Agents'),
    t('Try Mua v6 private vault features in 30 seconds without a wallet: silent duress approval, hidden voting weights, private proof of funding, encrypted limits, and sealed counter-offers.', 'Cüzdan gerekmeden 30 saniyede Mua v6 gizli kasa özelliklerini deneyin: sessiz baskı onayı, gizli oy ağırlıkları, özel fonlama kanıtı, şifreli limit ve kapalı karşı teklifler.', '无需钱包，30 秒体验 Mua v6 私密金库功能：静默胁迫批准、隐藏投票权重、私密资金证明、加密限额与密封还价。'),
  );

  const [view, setView] = useState<ViewMode>('public');
  const [active, setActive] = useState<ScenarioId>('duress');
  const [balance, setBalance] = useState(10_000);
  const [log, setLog] = useState<TxRecord[]>([]);

  // Interactive controls per scenario
  const [pinInput, setPinInput] = useState('9911');
  const [weightPair, setWeightPair] = useState<'low' | 'high'>('low');
  const [fundingInvoice, setFundingInvoice] = useState(4_000);
  const [limitPayment, setLimitPayment] = useState(7_000);
  const [limitSigners, setLimitSigners] = useState<2 | 3>(2);
  const [ceilings, setCeilings] = useState<[number, number, number]>([9_000, 4_500, 3_000]);

  const pushTx = (rec: Omit<TxRecord, 'id' | 'txHash' | 'publicCiphertext'>) => {
    const id = log.length + 1;
    const txHash = FAKE_HASHES[(id - 1) % FAKE_HASHES.length]!;
    const publicCiphertext = `0x${(0x5a0000 + id * 1337).toString(16).padStart(16, '0')}…euint64`;
    setLog((prev) => [{ ...rec, id, txHash, publicCiphertext }, ...prev]);
  };

  const runDuress = () => {
    const isDuress = pinInput.trim() === '9911';
    const amount = 8_000;
    const moved = isDuress ? 0 : Math.min(amount, balance);
    if (moved > 0) setBalance((b) => b - moved);
    pushTx({
      scenario: 'duress',
      eventName: 'Paid',
      to: '0xAtta…c0er (Coercer)',
      signers: 'Member 1 + Member 2 (2-of-3 ML-DSA-65)',
      requestedUsd: amount,
      actualMovedUsd: moved,
      duressTriggered: isDuress,
      needsMore: false,
      fundedResult: null,
      memberSummary: t(isDuress
        ? 'SILENT DURESS TRIGGERED: Member 2 used their duress PIN. Vault sent $0 and kept the full balance safe.'
        : `Normal PIN used by both signers. Vault transferred $${moved.toLocaleString()} cUSDC.`, isDuress
        ? 'SESSİZ BASKI TETİKLENDİ: 2. üye baskı PIN’ini girdi. Kasa 0 $ gönderdi ve bakiyeyi korudu.'
        : `Her iki üye normal PIN kullandı. Kasa $${moved.toLocaleString()} cUSDC gönderdi.`, isDuress
        ? '静默胁迫已触发：成员 2 输入了胁迫 PIN。金库实际转账 $0，资金安全保留。'
        : `双方均使用常规 PIN。金库已转出 $${moved.toLocaleString()} cUSDC。`),
      recipientSummary: t(isDuress
        ? 'On-chain tx succeeded, but decrypting my own balance shows +$0 received.'
        : `Received +$${moved.toLocaleString()} cUSDC.`, isDuress
        ? 'Zincir işlemi onaylandı ancak kendi bakiyemi çözdüğümde +0 $ geldiğini görüyorum.'
        : `+$${moved.toLocaleString()} cUSDC alındı.`, isDuress
        ? '链上交易已成功，但解密自身余额后发现到账为 +$0。'
        : `已收到 +$${moved.toLocaleString()} cUSDC。`),
    });
  };

  const runWeights = () => {
    // Hidden weights: Member 1 = 3, Member 2 = 1, Member 3 = 1; Hidden quorum = 4
    const quorumMet = weightPair === 'high';
    const amount = 2_500;
    const moved = quorumMet ? Math.min(amount, balance) : 0;
    if (moved > 0) setBalance((b) => b - moved);
    pushTx({
      scenario: 'weights',
      eventName: 'Paid',
      to: '0xVend…7890 (Contractor)',
      signers: weightPair === 'high' ? 'Member 1 + Member 2 (2 sigs)' : 'Member 2 + Member 3 (2 sigs)',
      requestedUsd: amount,
      actualMovedUsd: moved,
      duressTriggered: false,
      needsMore: !quorumMet,
      fundedResult: null,
      memberSummary: t(quorumMet
        ? `Combined hidden weight 3 + 1 = 4 >= quorum 4. Moved $${moved.toLocaleString()} cUSDC.`
        : 'Combined hidden weight 1 + 1 = 2 < quorum 4. Silently moved $0 and flagged needsMore = true.', quorumMet
        ? `Toplam gizli ağırlık 3 + 1 = 4 >= yeter sayı 4. $${moved.toLocaleString()} cUSDC gönderildi.`
        : 'Toplam gizli ağırlık 1 + 1 = 2 < yeter sayı 4. Sessizce 0 $ gönderildi ve needsMore = true işaretlendi.', quorumMet
        ? `隐藏权重合计 3 + 1 = 4 >= 法定门槛 4。已转出 $${moved.toLocaleString()} cUSDC。`
        : '隐藏权重合计 1 + 1 = 2 < 法定门槛 4。静默转出 $0，并标记 needsMore = true。'),
      recipientSummary: t(quorumMet ? `Received +$${moved.toLocaleString()} cUSDC.` : 'Tx confirmed on chain; +$0 received.', quorumMet ? `+$${moved.toLocaleString()} cUSDC alındı.` : 'İşlem zincirde onaylandı; +0 $ geldi.', quorumMet ? `已收到 +$${moved.toLocaleString()} cUSDC。` : '链上交易已确认；到账 +$0。'),
    });
  };

  const runFundingProof = () => {
    const covered = balance >= fundingInvoice;
    pushTx({
      scenario: 'funding',
      eventName: 'FundingProved',
      to: '0xSupp…b0b1 (Supplier Bob)',
      signers: 'proveFunding(paymentId) — FHE.ge(balance, amount)',
      requestedUsd: fundingInvoice,
      actualMovedUsd: 0,
      duressTriggered: false,
      needsMore: false,
      fundedResult: covered,
      memberSummary: t(`Encrypted solvency check: balance ($${balance.toLocaleString()}) >= $${fundingInvoice.toLocaleString()} -> ${covered ? 'YES' : 'NO'}. Balance stays hidden from Bob.`, `Şifreli ödeme gücü kanıtı: bakiye ($${balance.toLocaleString()}) >= $${fundingInvoice.toLocaleString()} -> ${covered ? 'EVET' : 'HAYIR'}. Bakiye Bob’dan gizli kalır.`, `加密偿付能力证明：余额（$${balance.toLocaleString()}）>= $${fundingInvoice.toLocaleString()} -> ${covered ? '是' : '否'}。对 Bob 隐藏具体余额。`),
      recipientSummary: t(covered
        ? `Funded: YES — Vault can cover my $${fundingInvoice.toLocaleString()} invoice. (Vault balance remains hidden.)`
        : `Funded: NO — Vault does not currently cover $${fundingInvoice.toLocaleString()}. (Exact balance remains hidden.)`, covered
        ? `Fonlandı: EVET — Kasa $${fundingInvoice.toLocaleString()} faturamı karşılayabilir. (Kasa bakiyesi gizli kalır.)`
        : `Fonlandı: HAYIR — Kasa şu an $${fundingInvoice.toLocaleString()} tutarını karşılamıyor. (Tam bakiye gizli kalır.)`, covered
        ? `资金充足：是 — 金库可支付我的 $${fundingInvoice.toLocaleString()} 账单。（金库余额保持隐藏。）`
        : `资金充足：否 — 金库当前不足以支付 $${fundingInvoice.toLocaleString()}。（具体余额保持隐藏。）`),
    });
  };

  const runLimit = () => {
    const limit = 5_000;
    const within = limitPayment <= limit || limitSigners === 3;
    const moved = within ? Math.min(limitPayment, balance) : 0;
    if (moved > 0) setBalance((b) => b - moved);
    pushTx({
      scenario: 'limit',
      eventName: 'Paid',
      to: '0xOps0…1234 (Cloud Ops)',
      signers: limitSigners === 3 ? 'All 3 members (3-of-3 highThreshold)' : 'Member 1 + Member 2 (2-of-3)',
      requestedUsd: limitPayment,
      actualMovedUsd: moved,
      duressTriggered: false,
      needsMore: !within,
      fundedResult: null,
      memberSummary: t(within
        ? `Approved against hidden $5,000 limit with ${limitSigners} signers. Moved $${moved.toLocaleString()} cUSDC.`
        : `Over hidden $5,000 limit with only 2 signers. Moved $0 and set needsMore = true (retry with 3 signers).`, within
        ? `Gizli 5.000 $ limite göre ${limitSigners} imzayla onaylandı. $${moved.toLocaleString()} cUSDC gönderildi.`
        : `Gizli 5.000 $ limitin üstünde (yalnızca 2 imza). 0 $ gönderildi ve needsMore = true işaretlendi (3 imzayla yeniden deneyin).`, within
        ? `通过隐藏 $5,000 限额检查（${limitSigners} 人签名）。已转出 ${moved.toLocaleString()} cUSDC。`
        : `超过隐藏 $5,000 限额且仅有 2 人签名。转出 $0 并标记 needsMore = true（需 3 人重签）。`),
      recipientSummary: t(within ? `Received +$${moved.toLocaleString()} cUSDC.` : 'Tx confirmed on chain; +$0 received.', within ? `+$${moved.toLocaleString()} cUSDC alındı.` : 'İşlem zincirde onaylandı; +0 $ geldi.', within ? `已收到 +$${moved.toLocaleString()} cUSDC。` : '链上交易已确认；到账 +$0。'),
    });
  };

  const runOffers = () => {
    const requested = 9_000;
    const sorted = [...ceilings].sort((a, b) => b - a);
    // 2-of-3 vault -> 2nd highest ceiling, capped at requested
    const settled = Math.min(sorted[1]!, requested, balance);
    if (settled > 0) setBalance((b) => b - settled);
    pushTx({
      scenario: 'offers',
      eventName: 'OffersSettled',
      to: '0xPart…9000 (Partner)',
      signers: '3 sealed ceilings settled in 1 round (2-of-3)',
      requestedUsd: requested,
      actualMovedUsd: settled,
      duressTriggered: false,
      needsMore: false,
      fundedResult: null,
      memberSummary: t(`Settled in 1 round at 2nd-highest sealed ceiling ($${settled.toLocaleString()} cUSDC). Individual ceilings stay private to each submitter.`, `Tek turda 2. en yüksek kapalı tavanda uzlaşıldı ($${settled.toLocaleString()} cUSDC). Bireysel tavanlar yalnızca teklifi verene açık kalır.`, `一轮结算，按第 2 高密封上限成交（$${settled.toLocaleString()} cUSDC）。各成员上限仅本人可见。`),
      recipientSummary: t(`Received settled payout +$${settled.toLocaleString()} cUSDC.`, `Uzlaşılan ödeme +$${settled.toLocaleString()} cUSDC alındı.`, `已收到结算付款 +$${settled.toLocaleString()} cUSDC。`),
    });
  };

  const resetSandbox = () => {
    setBalance(10_000);
    setLog([]);
  };

  const tabs: { id: ScenarioId; badge: string; label: string }[] = [
    { id: 'duress', badge: 'v6', label: t('Silent Duress', 'Sessiz Baskı', '静默胁迫') },
    { id: 'weights', badge: 'v6', label: t('Hidden Weights', 'Gizli Ağırlıklar', '隐藏权重') },
    { id: 'funding', badge: 'v6', label: t('Proof of Funding', 'Fonlama Kanıtı', '资金证明') },
    { id: 'limit', badge: 'v5', label: t('Encrypted Limit', 'Şifreli Limit', '加密限额') },
    { id: 'offers', badge: 'v5', label: t('Sealed Offers', 'Kapalı Teklif', '密封还价') },
  ];

  return (
    <>
      <section className="hero-wash border-b-2 border-ink">
        <div className="wrap py-12 md:py-16">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 border-2 border-ink bg-gold px-2.5 py-0.5 text-xs font-extrabold uppercase tracking-wider text-ink">
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              {t('30-Second Judge Sandbox · No Wallet Needed', '30 Saniyelik Jüri Test Ortamı · Cüzdan Gerekmez', '30 秒评委沙盒 · 无需钱包')}
            </span>
            <span className="inline-flex items-center gap-1.5 border-2 border-ink bg-white px-2.5 py-0.5 text-xs font-bold text-ink">
              {t('Interactive Simulation', 'Etkileşimli Simülasyon', '交互式模拟')}
            </span>
          </div>
          <h1 className="t-h1 mt-4 max-w-4xl">
            {t('Try Mua v6 privacy right in your browser.', 'Mua v6 gizliliğini tarayıcınızda deneyin.', '直接在浏览器中体验 Mua v6 隐私金库。')}
          </h1>
          <p className="mt-4 max-w-3xl text-lg leading-relaxed text-muted-foreground">
            {t(
              'Switch between what an attacker or block explorer sees versus what vault members and recipients can decrypt. Every rule here mirrors PQAgentPrivateCircle.sol v6 (Zama FHE + BEP-736 ML-DSA-65 post-quantum signatures).',
              'Saldırganın veya blok gezgininin gördüğü ekran ile kasa üyelerinin ve alıcıların çözebildiği veriler arasında geçiş yapın. Buradaki her kural PQAgentPrivateCircle.sol v6 (Zama FHE + BEP-736 ML-DSA-65) mantığını birebir yansıtır.',
              '在攻击者/区块浏览器视角与金库成员、收款方解密视角之间自由切换。此处每条规则均与 PQAgentPrivateCircle.sol v6（Zama FHE + BEP-736 ML-DSA-65 后量子签名）完全一致。',
            )}
          </p>

          <div className="mt-5 flex flex-wrap items-center gap-3 text-xs">
            <span className="border-2 border-ink bg-white px-3 py-1.5 font-semibold">
              {t('Simulation notice: runs locally in-browser with zero gas.', 'Simülasyon notu: gas gerekmeden tarayıcıda yerel çalışır.', '模拟说明：在浏览器本地零 Gas 运行。')}
            </span>
            <a
              href={`https://testnet.bscscan.com/address/${V6_TESTNET_VAULT}`}
              target="_blank"
              rel="noreferrer"
              className="btn btn-line !py-1.5 !text-xs"
            >
              {t('Live BSC Testnet v6 Vault (BscScan)', 'Canlı BSC Testnet v6 Kasası (BscScan)', '真实 BSC 测试网 v6 金库（BscScan）')}
            </a>
            <a
              href={`https://repo.sourcify.dev/97/${V6_TESTNET_VAULT}`}
              target="_blank"
              rel="noreferrer"
              className="btn btn-line !py-1.5 !text-xs"
            >
              {t('Sourcify (exact_match)', 'Sourcify (exact_match)', 'Sourcify 精确匹配 (exact_match)')}
            </a>
            <Link href="/mua/judges" className="btn btn-line !py-1.5 !text-xs">
              {t('Judges Proof Page (28 Live Txs)', 'Jüri Kanıt Sayfası (28 Canlı İşlem)', '评委验证页（28 笔真实交易）')}
            </Link>
            <Link href="/mua" className="btn btn-line !py-1.5 !text-xs">
              {t('Back to Mua Shared Wallets', 'Mua Ortak Cüzdanlara Dön', '返回 Mua 共享钱包')}
            </Link>
          </div>
        </div>
      </section>

      <section className="wrap py-10">
        {/* Perspective Switcher */}
        <div className="card-flat mb-8 flex flex-wrap items-center justify-between gap-4 bg-white p-4">
          <div>
            <p className="text-xs font-extrabold uppercase tracking-wider text-muted-foreground">
              {t('Current Perspective', 'Aktif Görünüm', '当前视角')}
            </p>
            <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Perspective switcher">
              <button
                type="button"
                onClick={() => setView('public')}
                data-testid="view-public"
                className={`btn !py-1.5 !text-xs ${view === 'public' ? 'btn-ink' : 'btn-line'}`}
              >
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                {t('Public / Attacker View', 'Herkese Açık / Saldırgan Görünümü', '公开 / 攻击者视角')}
              </button>
              <button
                type="button"
                onClick={() => setView('member')}
                data-testid="view-member"
                className={`btn !py-1.5 !text-xs ${view === 'member' ? 'btn-ink' : 'btn-line'}`}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                {t('Vault Member View', 'Kasa Üyesi Görünümü', '金库成员视角')}
              </button>
              <button
                type="button"
                onClick={() => setView('recipient')}
                data-testid="view-recipient"
                className={`btn !py-1.5 !text-xs ${view === 'recipient' ? 'btn-ink' : 'btn-line'}`}
              >
                <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                {t('Recipient View', 'Alıcı Görünümü', '收款方视角')}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <div className="border-2 border-ink bg-paper px-4 py-2 text-right">
              <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                {t('Vault Balance (2-of-3 cUSDC)', 'Kasa Bakiyesi (2/3 cUSDC)', '金库余额（2/3 cUSDC）')}
              </p>
              <p className="mono mt-0.5 text-lg font-extrabold" data-testid="sandbox-balance">
                {view === 'member'
                  ? `$${balance.toLocaleString()} cUSDC`
                  : t('Encrypted (euint64)', 'Şifreli (euint64)', '已加密（euint64）')}
              </p>
            </div>
            <button type="button" onClick={resetSandbox} className="btn btn-line !py-2 !text-xs">
              {t('Reset ($10,000)', 'Sıfırla (10.000 $)', '重置（$10,000）')}
            </button>
          </div>
        </div>

        {/* Scenario Tabs */}
        <div className="mb-6 flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActive(tab.id)}
              data-testid={`tab-${tab.id}`}
              className={`btn !py-2 !text-xs ${active === tab.id ? 'btn-ink' : 'btn-line'}`}
            >
              <span className="border border-current px-1 text-[10px] font-extrabold uppercase">{tab.badge}</span>
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid gap-8 lg:grid-cols-[1.15fr_1fr]">
          {/* Active Scenario Panel */}
          <div className="card-flat bg-white p-6">
            {active === 'duress' && (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-5 w-5" aria-hidden="true" />
                  <h2 className="t-h3">{t('1. Silent Duress Approval (v6)', '1. Sessiz Baskı Onayı (v6)', '1. 静默胁迫批准（v6）')}</h2>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t(
                    'An attacker forces Member 2 to approve an $8,000 transfer. Every approval carries an encrypted duress bit bound to the member’s ML-DSA-65 signature (so a relayer cannot swap it). There is no visible duress toggle—just one ordinary PIN box.',
                    'Bir saldırgan 2. üyeyi 8.000 $’lık transferi onaylamaya zorluyor. Her onay, üyenin ML-DSA-65 imzasına bağlı şifreli bir baskı biti taşır (röle değiştiremez). Ekranda görünür bir baskı anahtarı yoktur; yalnızca sıradan bir PIN kutusu bulunur.',
                    '攻击者胁迫成员 2 批准一笔 $8,000 转账。每次批准都附带一个与成员 ML-DSA-65 签名绑定的加密胁迫位（中继无法篡改）。界面没有显眼的胁迫开关，只有一个普通的 PIN 输入框。',
                  )}
                </p>
                <div className="border-2 border-ink bg-paper p-4">
                  <p className="text-xs font-bold">
                    {t('Demo PINs for Member 2:', '2. Üye için demo PIN’ler:', '成员 2 演示 PIN：')}{' '}
                    <span className="mono">1234</span> = {t('Normal approval', 'Normal onay', '正常批准')} ·{' '}
                    <span className="mono">9911</span> = {t('Silent duress (sends $0)', 'Sessiz baskı (0 $ gönderir)', '静默胁迫（转出 $0）')}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <label className="text-xs font-bold" htmlFor="sandbox-pin">
                      {t('Signing PIN', 'İmza PIN’i', '签名 PIN')}
                    </label>
                    <input
                      id="sandbox-pin"
                      type="password"
                      value={pinInput}
                      onChange={(e) => setPinInput(e.target.value)}
                      className="field mono !w-36 !py-1.5"
                      data-testid="input-sandbox-pin"
                    />
                    <button type="button" onClick={runDuress} className="btn btn-ink" data-testid="btn-run-duress">
                      {t('Approve & Send $8,000', 'Onayla ve 8.000 $ Gönder', '批准并发送 $8,000')}
                    </button>
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  {t(
                    'Honest limit: the recipient can see they received $0 once they decrypt their own balance. Silent duress buys critical time during physical coercion and privately alerts other vault members.',
                    'Dürüst sınır: alıcı kendi bakiyesini çözdüğünde 0 $ geldiğini görebilir. Sessiz baskı, fiziksel tehdit anında kritik zaman kazandırır ve diğer kasa üyelerini gizlice uyarır.',
                    '诚实局限：收款方解密自己余额后会发现到账为 $0。静默胁迫在面对人身胁迫时争取关键时间，并私下向其他成员发出警报。',
                  )}
                </p>
              </div>
            )}

            {active === 'weights' && (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <Scale className="h-5 w-5" aria-hidden="true" />
                  <h2 className="t-h3">{t('2. Hidden Voting Weights (v6)', '2. Gizli Oy Ağırlıkları (v6)', '2. 隐藏投票权重（v6）')}</h2>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t(
                    'Optional vault mode where each member’s voting weight and the required quorum are encrypted. In this vault, hidden weights are [3, 1, 1] and hidden quorum is 4. On chain, any 2-of-3 transaction looks identical.',
                    'Her üyenin oy ağırlığının ve gerekli yeter sayının şifrelendiği isteğe bağlı kasa modu. Bu kasada gizli ağırlıklar [3, 1, 1] ve gizli yeter sayı 4’tür. Zincirde herhangi bir 2/3 işlemi birebir aynı görünür.',
                    '可选金库模式，每位成员的投票权重和法定门槛均保持加密。在此金库中，隐藏权重为 [3, 1, 1]，隐藏门槛为 4。链上任意 2/3 签名交易外观完全一致。',
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setWeightPair('low')}
                    className={`btn !py-1.5 !text-xs ${weightPair === 'low' ? 'btn-ink' : 'btn-line'}`}
                  >
                    {t('Sign with Member 2 + Member 3 (weight 2 < 4)', '2. ve 3. Üye imzalasın (ağırlık 2 < 4)', '成员 2 + 成员 3 签名（权重 2 < 4）')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setWeightPair('high')}
                    className={`btn !py-1.5 !text-xs ${weightPair === 'high' ? 'btn-ink' : 'btn-line'}`}
                  >
                    {t('Sign with Member 1 + Member 2 (weight 4 >= 4)', '1. ve 2. Üye imzalasın (ağırlık 4 >= 4)', '成员 1 + 成员 2 签名（权重 4 >= 4）')}
                  </button>
                </div>
                <button type="button" onClick={runWeights} className="btn btn-ink" data-testid="btn-run-weights">
                  {t('Execute $2,500 Payment', '2.500 $ Ödemeyi Çalıştır', '执行 $2,500 付款')}
                </button>
              </div>
            )}

            {active === 'funding' && (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                  <h2 className="t-h3">{t('3. Private Proof of Funding (v6)', '3. Özel Fonlama Kanıtı (v6)', '3. 私密资金证明（v6）')}</h2>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t(
                    'Before Supplier Bob ships goods, prove on ciphertext that the vault balance covers his pending invoice. Only Bob and vault members can decrypt the YES/NO result; Bob never sees the vault balance.',
                    'Tedarikçi Bob ürünü göndermeden önce kasa bakiyesinin bekleyen faturasını karşıladığını şifreli olarak kanıtlayın. Yalnızca Bob ve kasa üyeleri EVET/HAYIR sonucunu çözebilir; Bob kasa bakiyesini asla görmez.',
                    '在供应商 Bob 发货前，在密文上证明金库余额足以支付其待付账单。仅 Bob 与金库成员可解密“是/否”结果，Bob 永远看不到金库具体余额。',
                  )}
                </p>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setFundingInvoice(4_000)}
                    className={`btn !py-1.5 !text-xs ${fundingInvoice === 4_000 ? 'btn-ink' : 'btn-line'}`}
                  >
                    {t('$4,000 Invoice (Covered)', '4.000 $ Fatura (Karşılar)', '$4,000 账单（充足）')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setFundingInvoice(15_000)}
                    className={`btn !py-1.5 !text-xs ${fundingInvoice === 15_000 ? 'btn-ink' : 'btn-line'}`}
                  >
                    {t('$15,000 Invoice (Not Covered)', '15.000 $ Fatura (Karşılamaz)', '$15,000 账单（不足）')}
                  </button>
                </div>
                <button type="button" onClick={runFundingProof} className="btn btn-ink" data-testid="btn-run-funding">
                  {t('Run proveFunding() for Bob', 'Bob için proveFunding() Çalıştır', '为 Bob 运行 proveFunding()')}
                </button>
              </div>
            )}

            {active === 'limit' && (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <Lock className="h-5 w-5" aria-hidden="true" />
                  <h2 className="t-h3">{t('4. Encrypted Spending Limit (v5)', '4. Şifreli Harcama Limiti (v5)', '4. 加密支出限额（v5）')}</h2>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t(
                    'Active hidden limit is $5,000. Payments under $5,000 pass with 2 approvals. Payments over $5,000 silently move $0 with 2 approvals and privately notify members that 3 approvals are required.',
                    'Aktif gizli limit 5.000 $’dır. 5.000 $ altındaki ödemeler 2 imzayla geçer. 5.000 $ üstündeki ödemeler 2 imzayla sessizce 0 $ gönderir ve üyelere 3 imza gerektiğini gizlice bildirir.',
                    '当前隐藏限额为 $5,000。低于 $5,000 的付款 2 人即可通过；超过 $5,000 时 2 人签名会静默转出 $0，并私下提示成员需要 3 人批准。',
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setLimitPayment(3_000)} className={`btn !py-1.5 !text-xs ${limitPayment === 3_000 ? 'btn-ink' : 'btn-line'}`}>$3,000</button>
                  <button type="button" onClick={() => setLimitPayment(7_000)} className={`btn !py-1.5 !text-xs ${limitPayment === 7_000 ? 'btn-ink' : 'btn-line'}`}>$7,000</button>
                  <button type="button" onClick={() => setLimitSigners(2)} className={`btn !py-1.5 !text-xs ${limitSigners === 2 ? 'btn-ink' : 'btn-line'}`}>{t('2 Signers', '2 İmza', '2 位签名者')}</button>
                  <button type="button" onClick={() => setLimitSigners(3)} className={`btn !py-1.5 !text-xs ${limitSigners === 3 ? 'btn-ink' : 'btn-line'}`}>{t('3 Signers (High Tier)', '3 İmza (Üst Kademe)', '3 位签名者（高级门槛）')}</button>
                </div>
                <button type="button" onClick={runLimit} className="btn btn-ink" data-testid="btn-run-limit">
                  {t(`Execute $${limitPayment.toLocaleString()} Payment`, `$${limitPayment.toLocaleString()} Ödemeyi Çalıştır`, `执行 $${limitPayment.toLocaleString()} 付款`)}
                </button>
              </div>
            )}

            {active === 'offers' && (
              <div className="space-y-4">
                <div className="flex items-center gap-2">
                  <Scale className="h-5 w-5" aria-hidden="true" />
                  <h2 className="t-h3">{t('5. Sealed Counter-Offers (v5)', '5. Kapalı Karşı Teklifler (v5)', '5. 密封还价（v5）')}</h2>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t(
                    'A partner requests $9,000. Each member submits a private encrypted maximum ceiling. On-chain FHE sorting settles in 1 round at the 2nd-highest ceiling (for 2-of-3) without exposing individual limits.',
                    'Bir iş ortağı 9.000 $ istiyor. Her üye gizli şifreli tavanını gönderiyor. Zincir üstü FHE sıralama ağı, bireysel tavanları açığa çıkarmadan tek turda 2. en yüksek tavanda uzlaşıyor.',
                    '合作方请求 $9,000。每位成员提交私密加密上限。链上 FHE 排序网络在一轮内按第 2 高上限（2/3 金库）自动结算，不暴露个人上限。',
                  )}
                </p>
                <div className="grid grid-cols-3 gap-3">
                  {ceilings.map((val, idx) => (
                    <label key={idx} className="text-xs font-bold">
                      {t(`Member ${idx + 1} Ceiling`, `${idx + 1}. Üye Tavanı`, `成员 ${idx + 1} 上限`)}
                      <input
                        type="number"
                        className="field mono mt-1 !py-1.5"
                        value={val}
                        onChange={(e) => {
                          const next = [...ceilings] as [number, number, number];
                          next[idx] = Math.max(0, Number(e.target.value) || 0);
                          setCeilings(next);
                        }}
                      />
                    </label>
                  ))}
                </div>
                <button type="button" onClick={runOffers} className="btn btn-ink" data-testid="btn-run-offers">
                  {t('Settle Sealed Offers in 1 Round', 'Kapalı Teklifleri Tek Turda Uzlaştır', '一轮结算密封还价')}
                </button>
              </div>
            )}
          </div>

          {/* Live Ledger / Perspective Output */}
          <div className="card-flat bg-paper p-6">
            <h2 className="t-h3">
              {view === 'public'
                ? t('What Public / Attacker Sees', 'Herkese Açık / Saldırganın Gördüğü', '公开 / 攻击者所见')
                : view === 'member'
                  ? t('What Vault Members Decrypt', 'Kasa Üyelerinin Çözdüğü', '金库成员解密所见')
                  : t('What Recipient Decrypts', 'Alıcının Çözdüğü', '收款方解密所见')}
            </h2>
            {log.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">
                {t(
                  'Click any action on the left to simulate a transaction, then switch perspectives above to compare what each party sees.',
                  'Bir işlemi simüle etmek için soldaki düğmeye tıklayın, ardından her tarafın ne gördüğünü karşılaştırmak için yukarıdan görünüm değiştirin.',
                  '点击左侧任意按钮模拟交易，然后在上方切换视角对比各方所见内容。',
                )}
              </p>
            ) : (
              <ul className="mt-4 space-y-3" data-testid="sandbox-log">
                {log.map((item) => (
                  <li key={item.id} className="border-2 border-ink bg-white p-3.5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="mono font-bold">#{item.id} · {item.eventName}</span>
                      <span className="mono text-muted-foreground">{item.txHash.slice(0, 14)}…</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">{item.to} · {item.signers}</p>

                    {view === 'public' && (
                      <div className="mt-2 border-t border-ink/20 pt-2 text-xs">
                        <p className="mono">{t('Ciphertext handle:', 'Şifreli tutamaç:', '密文句柄：')} {item.publicCiphertext}</p>
                        <p className="mt-1 font-semibold text-emerald-700">
                          <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
                          {t(
                            'Status: Success. Amount, duress bit, weights, limit, and solvency result are all encrypted.',
                            'Durum: Başarılı. Tutar, baskı biti, ağırlıklar, limit ve ödeme gücü sonucu tamamen şifreli.',
                            '状态：成功。金额、胁迫位、权重、限额与偿付证明结果均已加密。',
                          )}
                        </p>
                      </div>
                    )}

                    {view === 'member' && (
                      <div className="mt-2 border-t border-ink/20 pt-2 text-xs space-y-1">
                        {item.duressTriggered && (
                          <p className="inline-flex items-center gap-1 border border-red-700 bg-red-50 px-2 py-0.5 font-extrabold text-red-700" data-testid="duress-alert">
                            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                            {t('MEMBERS-ONLY ALERT: Silent duress triggered ($0 moved)', 'YALNIZCA ÜYELER: Sessiz baskı tetiklendi (0 $ gönderildi)', '仅限成员警报：已触发静默胁迫（转出 $0）')}
                          </p>
                        )}
                        <p className="font-semibold">{item.memberSummary}</p>
                      </div>
                    )}

                    {view === 'recipient' && (
                      <div className="mt-2 border-t border-ink/20 pt-2 text-xs">
                        <p className="font-semibold">{item.recipientSummary}</p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>
    </>
  );
}
