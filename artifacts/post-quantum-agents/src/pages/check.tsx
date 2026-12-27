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
    t('BNB Quantum Risk Scanner | Post-Quantum Agents', 'BNB Kuantum Risk Tarayıcısı | Post-Quantum Agents'),
    t(
      'Scan a BNB Chain wallet, multisig or treasury: is its public key exposed, and is it protected by a post-quantum contract?',
      'BNB Chain cüzdanını, çoklu imzayı ya da hazineyi tara: açık anahtarı görünüyor mu, post-quantum sözleşmeyle korunuyor mu?',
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
      title: t('Public key is visible', 'Açık anahtar görünür durumda'),
      body: t(
        'A large enough quantum computer could, in theory, derive the private key from it. No such computer is publicly known today.',
        'Yeterince büyük bir kuantum bilgisayar teoride buradan özel anahtarı türetebilir. Bugün bilinen böyle bir bilgisayar yok.',
      ),
    },
    notSeen: {
      tone: 'bg-teal text-paper',
      title: t('No exposure seen', 'Açığa çıkma görülmedi'),
      body: t(
        'This address has sent no transaction on the networks checked. This is not a guarantee: other chains and off-chain signatures (logins, token permits) can also reveal the key.',
        'Bu adres kontrol edilen ağlarda hiç işlem göndermemiş. Bu bir garanti değildir: başka zincirler ve zincir dışı imzalar (giriş imzaları, token izinleri) de anahtarı açığa çıkarabilir.',
      ),
    },
    contract: {
      tone: 'bg-saffron text-ink',
      title: t('This is a smart contract', 'Bu bir akıllı sözleşme'),
      body: t(
        'Its quantum risk depends on who is allowed to control it. Check the owner or signer wallets instead.',
        'Kuantum riski, onu kimin yönetebildiğine bağlı. Bunun yerine sahip veya imzacı cüzdanları kontrol et.',
      ),
    },
    program: {
      tone: 'bg-saffron text-ink',
      title: t('Program address, not a wallet', 'Program adresi, cüzdan değil'),
      body: t(
        'This Solana address has no private key of its own. Its risk depends on the program that controls it and who can upgrade that program.',
        'Bu Solana adresinin kendine ait bir özel anahtarı yok. Riski, onu yöneten programa ve o programı kimin güncelleyebildiğine bağlı.',
      ),
    },
    programOwned: {
      tone: 'bg-saffron text-ink',
      title: t('Not a plain wallet', 'Sıradan bir cüzdan değil'),
      body: t(
        'This account is owned by a program (for example a token account). Paste your main wallet address instead.',
        'Bu hesap bir programa ait (örneğin bir token hesabı). Bunun yerine ana cüzdan adresini yapıştır.',
      ),
    },
    incomplete: {
      tone: 'bg-saffron text-ink',
      title: t('Could not finish the check', 'Kontrol tamamlanamadı'),
      body: t('At least one network did not answer, so we cannot say. Try again.', 'En az bir ağ yanıt vermedi, bu yüzden bir şey söyleyemiyoruz. Tekrar dene.'),
    },
  };

  const statusText: Record<NetworkStatus, string> = {
    sent: t('Has sent transactions: key revealed', 'İşlem göndermiş: anahtar açığa çıkmış'),
    delegated: t('Signed a delegation: key revealed', 'Yetki devri imzalamış: anahtar açığa çıkmış'),
    contract: t('Contract code at this address', 'Bu adreste sözleşme kodu var'),
    quiet: t('No transactions sent', 'Gönderilmiş işlem yok'),
    unreachable: t('Network did not answer', 'Ağ yanıt vermedi'),
  };

  const advice =
    report?.outcome === 'exposed' && !scan?.verified
      ? [
          t('There is no need to panic or rush to move funds today.', 'Bugün panik yapmana veya parayı aceleyle taşımana gerek yok.'),
          t('For long-term savings, you can use a new address that has never signed anything. Its key is revealed again the first time you send from it.', 'Uzun vadeli birikim için hiç imza atmamış yeni bir adres kullanabilirsin. O adresten ilk gönderimde anahtarı yine görünür olur.'),
          report.kind === 'solana'
            ? t('On Solana every wallet address is its public key, so a new address does not hide it. Follow the post-quantum proposals.', 'Solana’da her cüzdan adresi açık anahtarın kendisidir; yeni adres bunu gizlemez. Post-quantum önerilerini takip et.')
            : t('Follow your chain’s post-quantum upgrades and move when a supported, audited wallet exists.', 'Zincirinin post-quantum güncellemelerini takip et; desteklenen ve denetlenmiş bir cüzdan çıkınca geç.'),
          t('Never give anyone your seed phrase. Anyone asking for it to "make you quantum-safe" is a scammer.', 'Kurtarma kelimelerini kimseyle paylaşma. "Seni kuantuma karşı koruyacağız" deyip isteyen herkes dolandırıcıdır.'),
        ]
      : [];

  return (
    <>
      <section className="bg-rose">
        <div className="wrap py-14 lg:py-20">
          <h1 className="display max-w-[20ch] text-4xl sm:text-6xl">{t('BNB Quantum Risk Scanner', 'BNB Kuantum Risk Tarayıcısı')}</h1>
          <p className="mt-5 max-w-[60ch] text-lg leading-relaxed">
            {t('Scan any BNB Chain address, mainnet or testnet: a wallet, a DAO multisig or a protocol treasury. Ethereum, Robinhood Chain and Solana addresses work too. No wallet connection, no signature.', 'BNB Chain’de herhangi bir adresi tara (ana ağ veya testnet): cüzdan, DAO çoklu imzası ya da protokol hazinesi. Ethereum, Robinhood Chain ve Solana adresleri de çalışır. Cüzdan bağlamak ve imza atmak yok.')}
          </p>
          <form onSubmit={onSubmit} noValidate className="mt-8 flex max-w-3xl flex-col gap-2 sm:flex-row">
            <label htmlFor="check-address" className="sr-only">{t('Wallet address', 'Cüzdan adresi')}</label>
            <input
              id="check-address" className="field mono min-w-0 flex-1 !text-sm" value={address} spellCheck={false} autoComplete="off"
              placeholder={t('0x… or Solana address', '0x… veya Solana adresi')} aria-invalid={invalid} data-testid="input-check-address"
              onChange={(e) => {
                request.current++;
                setAddress(e.target.value);
                setScan(null);
                setInvalid(false);
                setBusy(false);
              }}
            />
            <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-check">
              <Search className="size-5" /> {busy ? t('Checking…', 'Kontrol ediliyor…') : t('Scan', 'Tara')}
            </button>
          </form>
          {invalid && (
            <p role="alert" className="mt-3 font-semibold" data-testid="error-check-address">
              {t('That is not a valid Solana or 0x address. Never paste a private key or seed phrase here.', 'Bu geçerli bir Solana veya 0x adresi değil. Buraya asla özel anahtar veya kurtarma kelimeleri yapıştırma.')}
            </p>
          )}
          <p className="mt-3 max-w-[70ch] text-sm">
            {t('The address is sent from your browser to public RPC servers to read its history. Never paste a private key or seed phrase.', 'Adres, geçmişini okumak için tarayıcından herkese açık RPC sunucularına gönderilir. Asla özel anahtar veya kurtarma kelimeleri yapıştırma.')}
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
                <p className="mt-3 font-semibold">{t('A Solana wallet address is the public key itself.', 'Solana cüzdan adresi, açık anahtarın ta kendisidir.')}</p>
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
                <h3 className="font-bold">{t('What you can do', 'Ne yapabilirsin')}</h3>
                <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed">
                  {advice.map((a) => <li key={a}>{a}</li>)}
                </ul>
              </div>
            )}
          </div>
        )}
        <Link href="/lab" className="btn btn-line mt-10" data-testid="link-check-lab">
          {t('See how post-quantum signing works', 'Post-quantum imzayı dene')} <ArrowRight className="size-5" />
        </Link>
      </div>
    </>
  );
}
