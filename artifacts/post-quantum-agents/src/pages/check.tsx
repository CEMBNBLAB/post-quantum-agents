import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { ArrowRight, Search } from 'lucide-react';
import { RiskBadge } from '@/components/risk-badge';
import { detectAddress, type NetworkStatus, type Outcome } from '@/lib/pqa/index';
import { identify } from '@/lib/onchain/published';
import { scanAddress, type Scan } from '@/lib/scanner';
import { useLang, usePageMeta } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export default function CheckPage() {
  const { t, num } = useLang();
  const [address, setAddress] = useState('');
  const [scan, setScan] = useState<Scan | null>(null);
  const report = scan?.report ?? null;
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  // Ignores the answer to a request the visitor has since replaced.
  const request = useRef(0);

  usePageMeta(
    t('Check a Wallet | Post-Quantum Agents', 'Cüzdan Kontrolü | Post-Quantum Agents', '检查钱包 | Post-Quantum Agents'),
    t(
      'Scan a BNB Chain wallet, multisig or treasury: is its public key exposed, and is it protected by a post-quantum contract?',
      'BNB Chain cüzdanını, çoklu imzayı ya da hazineyi tara: açık anahtarı görünüyor mu, post-quantum sözleşmeyle korunuyor mu?',
      '扫描 BNB Chain 钱包、多签钱包或金库：其公钥是否已暴露？是否受到后量子合约保护？',
    ),
  );

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setScan(null);
    const id = ++request.current;
    if (!detectAddress(address)) {
      setInvalid(true);
      setBusy(false);
      return;
    }
    setInvalid(false);
    setBusy(true);
    const result = await scanAddress(address, identify);
    if (id !== request.current) return;
    setScan(result);
    setBusy(false);
  }

  const outcomes: Record<Outcome, { title: string; body: string; tone: string }> = {
    exposed: {
      tone: 'bg-madder text-paper',
      title: t('Public key is visible', 'Açık anahtar görünür durumda', '公钥可见'),
      body: t(
        'A large enough quantum computer could, in theory, derive the private key from it. No such computer is publicly known today.',
        'Yeterince büyük bir kuantum bilgisayar teoride buradan özel anahtarı türetebilir. Bugün bilinen böyle bir bilgisayar yok.',
        '理论上，足够强大的量子计算机可以从中推导出私钥。目前尚无公开所知的此类计算机。',
      ),
    },
    notSeen: {
      tone: 'bg-teal text-paper',
      title: t('No exposure seen', 'Açığa çıkma görülmedi', '未发现暴露'),
      body: t(
        'This address has sent no transaction on the networks checked. This is not a guarantee: other chains and off-chain signatures (logins, token permits) can also reveal the key.',
        'Bu adres kontrol edilen ağlarda hiç işlem göndermemiş. Bu bir garanti değildir: başka zincirler ve zincir dışı imzalar (giriş imzaları, token izinleri) de anahtarı açığa çıkarabilir.',
        '此地址在所检查的网络上未发送过交易。这并非保证：其他链以及链下签名（登录、代币授权）也可能暴露密钥。',
      ),
    },
    contract: {
      tone: 'bg-saffron text-ink',
      title: t('This is a smart contract', 'Bu bir akıllı sözleşme', '这是一个智能合约'),
      body: t(
        'Its quantum risk depends on who is allowed to control it. Check the owner or signer wallets instead.',
        'Kuantum riski, onu kimin yönetebildiğine bağlı. Bunun yerine sahip veya imzacı cüzdanları kontrol et.',
        '其量子风险取决于谁有权控制它。请改为检查所有者或签名者的钱包。',
      ),
    },
    program: {
      tone: 'bg-saffron text-ink',
      title: t('Program address, not a wallet', 'Program adresi, cüzdan değil', '这是程序地址，不是钱包'),
      body: t(
        'This Solana address has no private key of its own. Its risk depends on the program that controls it and who can upgrade that program.',
        'Bu Solana adresinin kendine ait bir özel anahtarı yok. Riski, onu yöneten programa ve o programı kimin güncelleyebildiğine bağlı.',
        '此 Solana 地址本身没有私钥。其风险取决于控制它的程序，以及谁能升级该程序。',
      ),
    },
    programOwned: {
      tone: 'bg-saffron text-ink',
      title: t('Not a plain wallet', 'Sıradan bir cüzdan değil', '不是普通钱包'),
      body: t(
        'This account is owned by a program (for example a token account). Paste your main wallet address instead.',
        'Bu hesap bir programa ait (örneğin bir token hesabı). Bunun yerine ana cüzdan adresini yapıştır.',
        '此账户由程序控制（例如代币账户）。请改为粘贴你的主钱包地址。',
      ),
    },
    incomplete: {
      tone: 'bg-saffron text-ink',
      title: t('Could not finish the check', 'Kontrol tamamlanamadı', '无法完成检查'),
      body: t('At least one network did not answer, so we cannot say. Try again.', 'En az bir ağ yanıt vermedi, bu yüzden bir şey söyleyemiyoruz. Tekrar dene.', '至少一个网络未响应，因此无法给出判断。请重试。'),
    },
  };

  const statusText: Record<NetworkStatus, string> = {
    sent: t('Has sent transactions: key revealed', 'İşlem göndermiş: anahtar açığa çıkmış', '已发送交易：密钥已暴露'),
    delegated: t('Signed a delegation: key revealed', 'Yetki devri imzalamış: anahtar açığa çıkmış', '已签署授权：密钥已暴露'),
    contract: t('Contract code at this address', 'Bu adreste sözleşme kodu var', '此地址上有合约代码'),
    quiet: t('No transactions sent', 'Gönderilmiş işlem yok', '未发送交易'),
    unreachable: t('Network did not answer', 'Ağ yanıt vermedi', '网络未响应'),
  };

  const advice =
    report?.outcome === 'exposed' && !scan?.verified
      ? [
          t('There is no need to panic or rush to move funds today.', 'Bugün panik yapmana veya parayı aceleyle taşımana gerek yok.', '今天无需恐慌，也不必急着转移资金。'),
          t('For long-term savings, you can use a new address that has never signed anything. Its key is revealed again the first time you send from it.', 'Uzun vadeli birikim için hiç imza atmamış yeni bir adres kullanabilirsin. O adresten ilk gönderimde anahtarı yine görünür olur.', '长期储蓄可以使用从未签署过任何内容的新地址。首次从该地址发送时，其密钥就会再次暴露。'),
          report.kind === 'solana'
            ? t('On Solana every wallet address is its public key, so a new address does not hide it. Follow the post-quantum proposals.', 'Solana’da her cüzdan adresi açık anahtarın kendisidir; yeni adres bunu gizlemez. Post-quantum önerilerini takip et.', 'Solana 上的每个钱包地址本身就是其公钥，因此新地址也无法将其隐藏。请关注后量子提案。')
            : t('Follow your chain’s post-quantum upgrades and move when a supported, audited wallet exists.', 'Zincirinin post-quantum güncellemelerini takip et; desteklenen ve denetlenmiş bir cüzdan çıkınca geç.', '关注你所用链的后量子升级，等有受支持且经过审计的钱包后再迁移。'),
          t('Never give anyone your seed phrase. Anyone asking for it to "make you quantum-safe" is a scammer.', 'Kurtarma kelimelerini kimseyle paylaşma. "Seni kuantuma karşı koruyacağız" deyip isteyen herkes dolandırıcıdır.', '切勿向任何人透露助记词。任何人若以“让你免受量子威胁”为由索要助记词，都是骗子。'),
        ]
      : [];

  return (
    <>
      <section className="bg-rose">
        <div className="wrap py-14 lg:py-20">
          <h1 className="display max-w-[20ch] text-4xl sm:text-6xl">{t('BNB Quantum Risk Scanner', 'BNB Kuantum Risk Tarayıcısı', 'BNB 量子风险扫描器')}</h1>
          <p className="mt-5 max-w-[60ch] text-lg leading-relaxed">
            {t('Scan any BNB Chain address, mainnet or testnet: a wallet, a DAO multisig or a protocol treasury. Ethereum, Robinhood Chain and Solana addresses work too. No wallet connection, no signature.', 'BNB Chain’de herhangi bir adresi tara (ana ağ veya testnet): cüzdan, DAO çoklu imzası ya da protokol hazinesi. Ethereum, Robinhood Chain ve Solana adresleri de çalışır. Cüzdan bağlamak ve imza atmak yok.', '扫描 BNB Chain 上的任意地址，主网或测试网均可：包括钱包、DAO 多签钱包或协议金库。Ethereum、Robinhood Chain 和 Solana 地址也可使用。无需连接钱包，也无需签名。')}
          </p>
          <form onSubmit={onSubmit} noValidate className="mt-8 flex max-w-3xl flex-col gap-2 sm:flex-row">
            <label htmlFor="check-address" className="sr-only">{t('Wallet address', 'Cüzdan adresi', '钱包地址')}</label>
            <input
              id="check-address" className="field mono min-w-0 flex-1 !text-sm" value={address} spellCheck={false} autoComplete="off"
              placeholder={t('0x… or Solana address', '0x… veya Solana adresi', '0x… 或 Solana 地址')} aria-invalid={invalid} data-testid="input-check-address"
              onChange={(e) => {
                request.current++;
                setAddress(e.target.value);
                setScan(null);
                setInvalid(false);
                setBusy(false);
              }}
            />
            <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-check">
              <Search className="size-5" /> {busy ? t('Checking…', 'Kontrol ediliyor…', '正在检查…') : t('Scan', 'Tara', '扫描')}
            </button>
          </form>
          {invalid && (
            <p role="alert" className="mt-3 font-semibold" data-testid="error-check-address">
              {t('That is not a valid Solana or 0x address. Never paste a private key or seed phrase here.', 'Bu geçerli bir Solana veya 0x adresi değil. Buraya asla özel anahtar veya kurtarma kelimeleri yapıştırma.', '这不是有效的 Solana 或 0x 地址。切勿在此粘贴私钥或助记词。')}
            </p>
          )}
          <p className="mt-3 max-w-[70ch] text-sm">
            {t('The address is sent from your browser to public RPC servers to read its history. Never paste a private key or seed phrase.', 'Adres, geçmişini okumak için tarayıcından herkese açık RPC sunucularına gönderilir. Asla özel anahtar veya kurtarma kelimeleri yapıştırma.', '浏览器会将该地址发送到公开 RPC 服务器，以读取其历史记录。切勿粘贴私钥或助记词。')}
          </p>
        </div>
      </section>

      <div className="wrap py-12" aria-live="polite">
        {scan && <RiskBadge scan={scan} />}
        {report && !scan?.verified && (
          <div className="max-w-3xl border-2 border-ink bg-card" data-testid="card-check-result">
            <div className={cn('p-6 sm:p-8', outcomes[report.outcome].tone)}>
              <h2 className="display text-3xl sm:text-4xl" data-testid="status-check-outcome">{outcomes[report.outcome].title}</h2>
              <p className="mt-3 leading-relaxed">{outcomes[report.outcome].body}</p>
              {report.kind === 'solana' && report.outcome === 'exposed' && (
                <p className="mt-3 font-semibold">{t('A Solana wallet address is the public key itself.', 'Solana cüzdan adresi, açık anahtarın ta kendisidir.', 'Solana 钱包地址本身就是公钥。')}</p>
              )}
            </div>
            {report.networks.length > 0 && (
              <dl className="px-6 sm:px-8">
                {report.networks.map((n) => (
                  <div key={n.name} className="flex flex-wrap justify-between gap-2 border-b border-ink/25 py-4 last:border-0">
                    <dt className="font-bold">{n.name}</dt>
                    <dd>
                      {statusText[n.status]}
                      {n.status === 'sent' && ` (${num(n.transactions ?? 0)})`}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {advice.length > 0 && (
              <div className="border-t-2 border-ink p-6 sm:p-8">
                <h3 className="font-bold">{t('What you can do', 'Ne yapabilirsin', '你可以采取的措施')}</h3>
                <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed">
                  {advice.map((a) => <li key={a}>{a}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
        <Link href="/lab" className="btn btn-line mt-10" data-testid="link-check-lab">
          {t('See how post-quantum signing works', 'Post-quantum imzayı dene', '了解后量子签名的工作原理')} <ArrowRight className="size-5" />
        </Link>
      </div>
    </>
  );
}
