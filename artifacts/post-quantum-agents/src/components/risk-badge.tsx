// The score of a scan, what was found, and a card to download or share.
import { useMemo, useState } from 'react';
import { Link } from 'wouter';
import { Copy, Download, Share2, ShieldCheck } from 'lucide-react';
import { useLang } from '@/lib/i18n';
import { badgeSvg } from '@/lib/badge';
import type { Scan } from '@/lib/scanner';

const short = (hex: string) => (hex.length > 24 ? `${hex.slice(0, 10)}…${hex.slice(-8)}` : hex);

function download(url: string, name: string) {
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
}

export function RiskBadge({ scan }: { scan: Scan }) {
  const { t } = useLang();
  const [copied, setCopied] = useState(false);
  const { score, verified, multisig, report } = scan;
  const exposed = multisig?.owners.filter((o) => o.exposed).length ?? 0;

  const what = !verified ? null : verified.safeWallet ? t('Verified PQ Safe Wallet', 'Doğrulanmış PQ Safe Wallet')
    : verified.kind === 'account' ? t('Verified PQ agent account', 'Doğrulanmış PQ ajan hesabı')
      : t('Verified Mua Vault', 'Doğrulanmış Mua Kasası');
  const verdict = what
    ?? (multisig ? t(`Multisig: ${multisig.threshold} of ${multisig.owners.length} owners sign`, `Çoklu imza: ${multisig.owners.length} sahipten ${multisig.threshold} imza`)
      : report.outcome === 'exposed' ? t('Public key is exposed', 'Açık anahtar açığa çıkmış')
        : report.outcome === 'notSeen' ? t('No exposure seen yet', 'Henüz açığa çıkma görülmedi')
          : report.outcome === 'incomplete' ? t('Scan incomplete', 'Tarama tamamlanamadı')
            : t('Contract or program: no score', 'Sözleşme ya da program: puan yok'));
  const detail = verified ? t('BSC Testnet: spending needs ML-DSA-65 signatures', 'BSC Testnet: harcama ML-DSA-65 imzası ister')
    : multisig ? t(`${exposed} owner keys are already public`, `${exposed} sahibin anahtarı zaten açıkta`)
      : report.outcome === 'exposed' ? t('A classical ECDSA/EdDSA key, visible on chain', 'Zincirde görünen klasik ECDSA/EdDSA anahtarı')
        : report.outcome === 'notSeen' ? t('Still a classical key: it is revealed on first use', 'Yine klasik anahtar: ilk kullanımda açığa çıkar')
          : t('Its risk depends on who controls it', 'Riski kimin yönettiğine bağlı');
  const title = verified ? 'Quantum-Safe Badge' : t('BNB Quantum Risk Report', 'BNB Kuantum Risk Raporu');

  const svg = useMemo(() => badgeSvg({
    title, verdict, detail, score, address: short(scan.address),
    footer: t(`Scanned ${new Date().toISOString().slice(0, 10)}. A simple rule, not an audit. Testnet contracts are unaudited.`, `${new Date().toISOString().slice(0, 10)} tarihinde tarandı. Basit bir kural, denetim değil. Testnet sözleşmeleri denetlenmedi.`),
  }), [title, verdict, detail, score, scan.address, t]);
  const source = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

  const share = verified
    ? t(`This BNB Testnet contract spends only with post-quantum ML-DSA-65 signatures. Quantum-Safe Badge: ${score}/100. Check yours: pqagents.fun/check @qpagents`, `Bu BNB Testnet sözleşmesi yalnızca post-quantum ML-DSA-65 imzasıyla harcar. Quantum-Safe Badge: ${score}/100. Seninkini kontrol et: pqagents.fun/check @qpagents`)
    : t(`${score === null ? 'I scanned a BNB address' : `This BNB address scored ${score}/100`} on the Quantum Risk Scanner. Check yours: pqagents.fun/check @qpagents`, `${score === null ? 'Bir BNB adresini' : `Bu BNB adresi ${score}/100 puan aldı;`} Kuantum Risk Tarayıcısı ile ${score === null ? 'taradım' : 'tarandı'}. Seninkini kontrol et: pqagents.fun/check @qpagents`);

  const png = () => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1200;
      canvas.height = 630;
      canvas.getContext('2d')!.drawImage(image, 0, 0);
      download(canvas.toDataURL('image/png'), 'quantum-badge.png');
    };
    image.src = source;
  };

  return (
    <div className="mb-10 max-w-3xl space-y-4" data-testid="card-risk-badge">
      <img src={source} width={1200} height={630} className="h-auto w-full border-2 border-ink" alt={`${title}. ${score === null ? '' : `${score}/100. `}${verdict}. ${detail}`} data-testid="img-risk-badge" />
      <p className="sr-only" data-testid="text-risk-score">{score ?? '—'}</p>
      <div className="flex flex-wrap gap-3">
        <Link href="/wallet" className="btn btn-ink" data-testid="link-protect"><ShieldCheck className="size-5" />{t('Protect with PQ Safe Wallet →', 'PQ Safe Wallet ile koru →')}</Link>
        <button type="button" className="btn btn-line" onClick={png} data-testid="button-badge-png"><Download className="size-5" />PNG</button>
        <button type="button" className="btn btn-line" onClick={() => download(source, 'quantum-badge.svg')} data-testid="button-badge-svg"><Download className="size-5" />SVG</button>
        <button type="button" className="btn btn-line" onClick={() => navigator.clipboard.writeText(share).then(() => setCopied(true), () => {})} data-testid="button-badge-copy"><Copy className="size-5" />{copied ? t('Copied', 'Kopyalandı') : t('Copy X post', 'X paylaşım metnini kopyala')}</button>
        <a className="btn btn-line" href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(share)}`} target="_blank" rel="noopener noreferrer"><Share2 className="size-5" />{t('Post on X', 'X’te paylaş')}</a>
      </div>
      <p className="mono break-words bg-rose p-3 text-sm" data-testid="text-share">{share}</p>
      <p className="text-sm">{t('Score: 90 verified PQ account, 80 other published PQ contract, 60 classical key not yet public, 20 public. Matching code proves what runs there, not who owns it.', 'Puan: 90 doğrulanmış PQ hesap, 80 yayımlanmış diğer PQ sözleşme, 60 henüz görünmeyen klasik anahtar, 20 görünen. Kodun eşleşmesi orada neyin çalıştığını gösterir, sahibinin kim olduğunu değil.')}</p>
      {multisig && (
        <div className="border-2 border-ink p-4" data-testid="card-multisig">
          <p className="font-bold">{t(`Multisig owners (${multisig.network})`, `Çoklu imza sahipleri (${multisig.network})`)}</p>
          <ul className="mono mt-2 text-sm">
            {multisig.owners.map((o) => <li key={o.address} className="break-all">{o.address}: {o.exposed === null ? t('unknown', 'bilinmiyor') : o.exposed ? t('exposed', 'açıkta') : t('not seen', 'görülmedi')}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
