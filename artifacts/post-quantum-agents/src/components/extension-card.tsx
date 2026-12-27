// Download of the browser extension, with its checksum and how to load it.
import { useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { useLang } from '@/lib/i18n';
import { EXTENSION } from '@/lib/extension-release';

export function ExtensionCard() {
  const { t, num } = useLang();
  const [copied, setCopied] = useState(false);
  const zip = `${import.meta.env.BASE_URL}downloads/pq-safe-extension.zip`;
  const steps = [
    t('Download the zip and unzip it.', 'Zip’i indir ve aç.'),
    t('Open chrome://extensions (brave://extensions, edge://extensions) and turn on Developer mode.', 'chrome://extensions (brave://extensions, edge://extensions) sayfasını açıp Geliştirici modunu etkinleştir.'),
    t('Click “Load unpacked” and choose the pq-safe-extension folder.', '“Paketlenmemiş öğe yükle”ye tıkla ve pq-safe-extension klasörünü seç.'),
  ];
  return (
    <section className="border-2 border-ink bg-card" data-testid="card-extension">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink bg-rose p-5">
        <h2 className="display text-2xl sm:text-3xl">{t('PQ Safe Wallet for your browser', 'Tarayıcın için PQ Safe Wallet')}</h2>
        <span className="mono border-2 border-ink px-2 py-1 text-sm font-bold">EN · TR · 中文</span>
      </div>
      <div className="grid gap-6 p-5 lg:grid-cols-2">
        <div>
          <p className="leading-relaxed">{t('A Manifest V3 extension for Chrome, Brave and Edge: ML-DSA-65 keys encrypted on your device, payment approvals, EIP-6963. BSC Testnet only, unaudited, not in the Chrome Web Store.', 'Chrome, Brave ve Edge için Manifest V3 eklentisi: cihazında şifreli ML-DSA-65 anahtarları, ödeme onayı, EIP-6963. Yalnızca BSC Testnet, denetlenmedi, Chrome Web Mağazası’nda değil.')}</p>
          <a className="btn btn-ink mt-4" href={zip} download data-testid="link-extension-download"><Download className="size-5" /> {t('Download Chrome / Brave Extension (.zip)', 'Chrome / Brave Eklentisini İndir (.zip)')}</a>
          <p className="mt-2 text-sm">v{EXTENSION.version} · {num(Math.round(EXTENSION.bytes / 1024))} KB</p>
          <p className="mt-3 text-sm font-bold">SHA-256</p>
          <p className="mono select-all break-all text-xs" data-testid="text-extension-sha">{EXTENSION.sha256}</p>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="link inline-flex min-h-11 items-center gap-1 text-sm" onClick={() => navigator.clipboard.writeText(EXTENSION.sha256).then(() => setCopied(true), () => {})}><Copy className="size-4" /> {copied ? t('Copied', 'Kopyalandı') : t('Copy', 'Kopyala')}</button>
            <a className="link inline-flex min-h-11 items-center text-sm" href={`${import.meta.env.BASE_URL}downloads/pq-safe-extension.sha256`} target="_blank" rel="noopener noreferrer">.sha256</a>
          </div>
          <p className="text-xs text-muted-foreground">{t('Compare: shasum -a 256 (macOS/Linux) or certutil -hashfile … SHA256 (Windows).', 'Karşılaştır: shasum -a 256 (macOS/Linux) ya da certutil -hashfile … SHA256 (Windows).')}</p>
        </div>
        <ol className="space-y-3">
          {steps.map((s, i) => (
            <li key={s} className="flex gap-3 border-b border-ink/40 pb-3"><span className="display text-2xl text-madder">{i + 1}</span><span className="leading-relaxed">{s}</span></li>
          ))}
        </ol>
      </div>
    </section>
  );
}
