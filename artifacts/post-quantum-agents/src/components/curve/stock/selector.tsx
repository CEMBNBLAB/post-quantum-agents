// Choosing what a launch is quoted in, with the safety labels.
import { ShieldCheck } from 'lucide-react';
import { useLang } from '@/lib/i18n';
import { QUOTE_PAIRS, type QuoteSymbol } from '@/lib/onchain/quote-pairs';

export function QuoteSelector({ value, onChange, disabled }: { value: QuoteSymbol; onChange: (symbol: QuoteSymbol) => void; disabled?: boolean }) {
  const { t } = useLang();
  return (
    <div role="group" aria-label={t('Quote pair', 'İşlem paritesi')} className="flex flex-wrap gap-2" data-testid="selector-quote">
      {QUOTE_PAIRS.map((p) => (
        <button key={p.symbol} type="button" disabled={disabled} aria-pressed={value === p.symbol} onClick={() => onChange(p.symbol)} data-testid={`quote-${p.symbol}`}
          className={`mono min-h-11 border-2 border-ink px-3 text-sm font-bold disabled:opacity-60 ${value === p.symbol ? 'bg-ink text-paper' : 'bg-paper hover:bg-rose'}`}>{p.symbol}</button>
      ))}
    </div>
  );
}

export function QuoteBar({ value, onChange }: { value: QuoteSymbol; onChange: (symbol: QuoteSymbol) => void }) {
  const { t } = useLang();
  const pair = QUOTE_PAIRS.find((p) => p.symbol === value);
  return (
    <div className="wrap space-y-3 pt-8" data-testid="bar-quote">
      <p className="flex flex-wrap items-center gap-2">
        <span className="display bg-ink px-2 py-1 text-sm text-paper" data-testid="badge-first">{t('FIRST POST-QUANTUM STOCK-PAIR LAUNCHPAD', 'İLK POST-QUANTUM HİSSE PARİTELİ LAUNCHPAD')}</span>
        <span className="inline-flex items-center gap-1 border-2 border-teal px-2 py-1 text-xs font-bold text-teal" data-testid="badge-bluechip"><ShieldCheck className="size-4" aria-hidden="true" />{t('Blue-Chip Whitelisted · Non-Rebasing', 'Blue-Chip Beyaz Liste · Rebase Yok')}</span>
      </p>
      <QuoteSelector value={value} onChange={onChange} />
      {pair && !pair.native && <p className="mono inline-block border-2 border-ink bg-saffron px-2 py-1 text-xs font-bold" data-testid="text-mainnet-target">
        {t(`Testnet mock: ${pair.symbol} · Mainnet target: ${pair.mainnetSymbol} (${pair.underlying} — not live here yet)`, `Testnet test tokenı: ${pair.symbol} · Mainnet hedefi: ${pair.mainnetSymbol} (${pair.underlying} — burada henüz yayında değil)`)}
      </p>}
      {value !== 'BNB' && <p className="max-w-[80ch] text-sm">{t('bStocks here are test tokens made by this project. They are not shares, are not issued by or linked to any company or fund, and have no price feed or value.', 'Buradaki bStock’lar bu projenin yaptığı test tokenlarıdır. Hisse değildir; hiçbir şirket ya da fon tarafından çıkarılmamıştır ve onlarla bağlantılı değildir; fiyat verisi ve değeri yoktur.')}</p>}
    </div>
  );
}
