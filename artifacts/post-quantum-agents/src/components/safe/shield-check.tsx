// Quantum Shield Check: is this wallet's public key already public? Uses the same read-only check as /check.
import { useRef, useState, type FormEvent } from 'react';
import { Search, ShieldCheck, Wallet } from 'lucide-react';
import { checkExposure, detectAddress, type Report } from '@/lib/pqa/index';
import { useLang } from '@/lib/i18n';
import { testnetSigner } from '@/lib/onchain/signer';
import { useExplain } from '@/lib/safe-ui';
import { cn } from '@/lib/utils';

export function ShieldCheckCard({ onMigrate, hasWallet }: { onMigrate: () => void; hasWallet: boolean }) {
  const { t } = useLang();
  const explain = useExplain();
  const [address, setAddress] = useState('');
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);

  const check = async (value: string) => {
    const id = ++request.current;
    setReport(null);
    setError(null);
    if (detectAddress(value) !== 'evm') return setError(t('Enter a 0x BNB wallet address. Never paste a private key.', '0x ile başlayan bir BNB cüzdan adresi gir. Asla özel anahtar yapıştırma.'));
    setBusy(true);
    const result = await checkExposure(value);
    if (id !== request.current) return;
    setReport(result);
    setBusy(false);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void check(address);
  };

  const connect = async () => {
    try {
      const signer = await testnetSigner();
      const own = await signer.getAddress();
      setAddress(own);
      await check(own);
    } catch (e) {
      setError(explain(e));
    }
  };

  const bsc = report?.networks.find((n) => n.name === 'BNB Smart Chain');
  const score = report?.outcome === 'exposed' ? 20 : report?.outcome === 'notSeen' ? 60 : null;
  const verdict = !report ? null
    : report.outcome === 'exposed' ? t('Public key is visible. A large enough quantum computer could, in theory, derive the private key.', 'Açık anahtar görünür. Yeterince büyük bir kuantum bilgisayar teoride özel anahtarı türetebilir.')
      : report.outcome === 'notSeen' ? t('No exposure seen. The key becomes public the first time this wallet sends a transaction.', 'Açığa çıkma görülmedi. Bu cüzdan ilk işlemini gönderdiğinde anahtar herkese açık olur.')
        : report.outcome === 'contract' ? t('This is a smart contract: its risk depends on who controls it, so it gets no score.', 'Bu bir akıllı sözleşme: riski kimin yönettiğine bağlı, bu yüzden puan verilmez.')
          : t('A network did not answer, so there is no score. Try again.', 'Bir ağ yanıt vermedi, bu yüzden puan yok. Yeniden dene.');

  return (
    <div>
      <p className="max-w-[60ch]">{t('Connect a wallet or paste its address. The check only reads public history; nothing is signed.', 'Cüzdanını bağla ya da adresini yapıştır. Kontrol yalnızca herkese açık geçmişi okur; hiçbir şey imzalanmaz.')}</p>
      <form onSubmit={submit} noValidate className="mt-4 flex flex-col gap-2 sm:flex-row">
        <label htmlFor="shield-address" className="sr-only">{t('Wallet address', 'Cüzdan adresi')}</label>
        <input id="shield-address" className="field mono min-w-0 flex-1 !text-sm" placeholder="0x…" spellCheck={false} autoComplete="off" value={address}
          onChange={(e) => { request.current++; setAddress(e.target.value); setReport(null); setBusy(false); }} data-testid="input-shield-address" />
        <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-shield-check"><Search className="size-5" />{busy ? t('Checking…', 'Kontrol ediliyor…') : t('Check', 'Kontrol et')}</button>
        <button type="button" className="btn btn-line" onClick={connect} disabled={busy} data-testid="button-shield-connect"><Wallet className="size-5" />{t('Connect wallet', 'Cüzdan bağla')}</button>
      </form>
      {error && <p role="alert" className="mt-3 bg-madder p-3 font-semibold text-paper">{error}</p>}
      {report && (
        <div className="mt-5 border-2 border-ink bg-card" data-testid="card-shield-result">
          <div className={cn('flex flex-wrap items-center gap-5 p-5', score === 20 ? 'bg-madder text-paper' : score === 60 ? 'bg-saffron text-ink' : 'bg-rose')}>
            <p className="display text-5xl" data-testid="text-shield-score">{score === null ? '—' : score}<span className="text-xl">/100</span></p>
            <div className="min-w-0 flex-1">
              <p className="font-bold">{t('Quantum Safety Score', 'Kuantum Güvenlik Puanı')}</p>
              <p className="mt-1">{verdict}</p>
              {bsc?.status === 'sent' && <p className="mt-1 text-sm">{t(`${bsc.transactions} transactions sent on BNB Smart Chain.`, `BNB Smart Chain’de ${bsc.transactions} işlem gönderilmiş.`)}</p>}
            </div>
          </div>
          <p className="px-5 py-3 text-sm">{t('A simple rule, not a measurement: 20 if the key is already public, 60 if it is not yet. No ECDSA wallet scores higher.', 'Ölçüm değil, basit bir kural: anahtar açıksa 20, henüz değilse 60. Hiçbir ECDSA cüzdanı daha yüksek puan alamaz.')}</p>
          <div className="border-t-2 border-ink p-5">
            <button type="button" className="btn btn-ink" onClick={onMigrate} data-testid="button-migrate">
              <ShieldCheck className="size-5" />{hasWallet ? t('Open my PQ Safe Wallet', 'PQ Safe Wallet’ımı aç') : t('Create & Migrate to PQ Safe Wallet', 'PQ Safe Wallet Oluştur ve Taşın')}
            </button>
            <p className="mt-2 max-w-[60ch] text-sm">{t('Moves test BNB only, and only the amount you choose. Your mainnet funds stay where they are.', 'Yalnızca test BNB’si ve yalnızca senin seçtiğin tutar taşınır. Ana ağdaki paran yerinde kalır.')}</p>
          </div>
        </div>
      )}
    </div>
  );
}
