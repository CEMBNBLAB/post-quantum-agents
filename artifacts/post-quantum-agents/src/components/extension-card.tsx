// Download of the browser extension, with its checksum and how to load it.
import { useState } from 'react';
import { Copy, Download } from 'lucide-react';
import { Disclosure } from '@/components/disclosure';
import { useLang } from '@/lib/i18n';
import { EXTENSION } from '@/lib/extension-release';

export function ExtensionCard() {
  const { t, num } = useLang();
  const [copied, setCopied] = useState(false);
  const zip = `${import.meta.env.BASE_URL}downloads/pq-safe-extension.zip`;
  const steps = [
    t('Download the zip and unzip it.', 'Zip’i indir ve aç.', '下载 zip 文件并解压。'),
    t('Open chrome://extensions (brave://extensions, edge://extensions) and turn on Developer mode.', 'chrome://extensions (brave://extensions, edge://extensions) sayfasını açıp Geliştirici modunu etkinleştir.', '打开 chrome://extensions（brave://extensions、edge://extensions），然后开启开发者模式。'),
    t('Click “Load unpacked” and choose the pq-safe-extension folder.', '“Paketlenmemiş öğe yükle”ye tıkla ve pq-safe-extension klasörünü seç.', '点击“加载已解压的扩展程序”，然后选择 pq-safe-extension 文件夹。'),
  ];
  return (
    <section className="border-2 border-ink bg-card" data-testid="card-extension">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-ink bg-rose p-5">
        <h2 className="display text-2xl sm:text-3xl">{t('PQ Safe Wallet for your browser', 'Tarayıcın için PQ Safe Wallet', '适用于浏览器的 PQ Safe Wallet')}</h2>
        <span className="mono border-2 border-ink px-2 py-1 text-sm font-bold">EN · TR · 中文</span>
      </div>
      <div className="p-5">
        <p className="max-w-[60ch] leading-relaxed">{t('The same wallet as a browser extension for Chrome, Brave and Edge. Your keys stay encrypted on your device. BSC Testnet only, unaudited, not in the Chrome Web Store.', 'Aynı cüzdanın Chrome, Brave ve Edge eklentisi. Anahtarların cihazında şifreli kalır. Yalnızca BSC Testnet, denetlenmedi, Chrome Web Mağazası’nda değil.', '同款钱包也提供 Chrome、Brave 和 Edge 浏览器扩展。你的密钥会在设备上加密保存。仅限 BSC 测试网，未经审计，也未上架 Chrome 网上应用店。')}</p>
        <a className="btn btn-ink mt-4" href={zip} download data-testid="link-extension-download"><Download className="size-5" /> {t('Download Chrome / Brave Extension (.zip)', 'Chrome / Brave Eklentisini İndir (.zip)', '下载 Chrome / Brave 扩展（.zip）')}</a>
        <p className="mt-2 text-sm">v{EXTENSION.version} · {num(Math.round(EXTENSION.bytes / 1024))} KB</p>
        <Disclosure className="mt-4" testId="details-extension" title={t('Install by hand and check the file', 'Elle kur ve dosyayı doğrula', '手动安装并检查文件')}>
          <ol className="space-y-3">
            {steps.map((s, i) => (
              <li key={s} className="flex gap-3 border-b border-ink/40 pb-3"><span className="display text-2xl text-madder">{i + 1}</span><span className="leading-relaxed">{s}</span></li>
            ))}
          </ol>
          <div>
            <p className="text-sm font-bold">{t('SHA-256 checksum (a fingerprint of the file)', 'SHA-256 sağlama toplamı (dosyanın parmak izi)', 'SHA-256 校验和（文件指纹）')}</p>
            <p className="mono select-all break-all text-xs" data-testid="text-extension-sha">{EXTENSION.sha256}</p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" className="link inline-flex min-h-11 items-center gap-1 text-sm" onClick={() => navigator.clipboard.writeText(EXTENSION.sha256).then(() => setCopied(true), () => {})}><Copy className="size-4" /> {copied ? t('Copied', 'Kopyalandı', '已复制') : t('Copy', 'Kopyala', '复制')}</button>
              <a className="link inline-flex min-h-11 items-center text-sm" href={`${import.meta.env.BASE_URL}downloads/pq-safe-extension.sha256`} target="_blank" rel="noopener noreferrer">.sha256</a>
            </div>
            <p className="text-xs">{t('Compare: shasum -a 256 (macOS/Linux) or certutil -hashfile … SHA256 (Windows).', 'Karşılaştır: shasum -a 256 (macOS/Linux) ya da certutil -hashfile … SHA256 (Windows).', '对比：shasum -a 256（macOS/Linux）或 certutil -hashfile … SHA256（Windows）。')}</p>
          </div>
          <p className="text-xs">{t('Technical: Manifest V3, ML-DSA-65 keys, EIP-6963 (the standard that lets websites find browser wallets).', 'Teknik: Manifest V3, ML-DSA-65 anahtarları, EIP-6963 (sitelerin tarayıcı cüzdanlarını bulmasını sağlayan standart).', '技术信息：Manifest V3、ML-DSA-65 密钥、EIP-6963（让网站能够发现浏览器钱包的标准）。')}</p>
        </Disclosure>
      </div>
    </section>
  );
}
