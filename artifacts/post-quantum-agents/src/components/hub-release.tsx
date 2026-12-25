import { useMemo, useState } from 'react';
import { Check, Download, ShieldCheck, X } from 'lucide-react';
import type { HubProject, HubRelease } from '@workspace/api-client-react';
import { addressOf, fileHash, fromBase64, verifyRelease } from '@workspace/hub-protocol';
import { Cloth } from '@/components/cloth';
import { Notice } from '@/components/hub-wallet';
import { nextPaint, shortAddress, useFormat } from '@/lib/hub';
import { useLang } from '@/lib/i18n';
import { cn } from '@/lib/utils';

interface Result { file: boolean; key: boolean; signature: boolean }

function decode(text: string): Uint8Array {
  try {
    return fromBase64(text);
  } catch {
    return new Uint8Array();
  }
}

export function ReleaseRow({ release, project, ownerPublicKey }: { release: HubRelease; project: HubProject; ownerPublicKey: string }) {
  const { t } = useLang();
  const { date, size } = useFormat();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const [result, setResult] = useState<Result | null>(null);
  const signature = useMemo(() => decode(release.signature), [release.signature]);
  const url = `/api/hub/releases/${release.id}/download`;

  const verify = async () => {
    setState('busy');
    setResult(null);
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error('Download failed');
      const bytes = new Uint8Array(await response.arrayBuffer());
      await nextPaint();
      const sha256 = fileHash(bytes);
      const publicKey = decode(ownerPublicKey);
      setResult({
        file: sha256 === release.sha256 && bytes.length === release.size,
        key: addressOf(publicKey) === project.ownerAddress,
        signature: verifyRelease(publicKey, signature, {
          address: project.ownerAddress, slug: project.slug, version: release.version, fileName: release.fileName, size: bytes.length, sha256,
        }),
      });
      setState('idle');
    } catch {
      setState('failed');
    }
  };

  const passed = !!result && result.file && result.key && result.signature;
  const checks = result && [
    { id: 'file', ok: result.file, text: result.file ? t('The file matches its listed fingerprint and size.', 'Dosya, listelenen özeti ve boyutuyla eşleşiyor.') : t('The file differs from its listed fingerprint or size.', 'Dosya, listelenen özetinden veya boyutundan farklı.') },
    { id: 'key', ok: result.key, text: result.key ? t('The key belongs to the owner address.', 'Anahtar, sahibin adresine ait.') : t('The key does not belong to the owner address.', 'Anahtar, sahibin adresine ait değil.') },
    { id: 'signature', ok: result.signature, text: result.signature ? t('The signature covers this exact file, name and version.', 'İmza tam olarak bu dosyayı, adı ve sürümü kapsıyor.') : t('The signature does not fit this file, name and version.', 'İmza bu dosyaya, ada ve sürüme uymuyor.') },
  ];

  return (
    <li className="border-t-2 border-ink py-7" data-testid={`row-release-${release.id}`}>
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-[5.5rem_minmax(0,1fr)_auto]">
        <div className="hidden sm:block">
          <Cloth
            bytes={signature} cols={51} className={cn(result && !passed && 'grayscale')}
            label={t(`Signature of version ${release.version}, one cell per byte`, `${release.version} sürümünün imzası, bayt başına bir hücre`)}
          />
        </div>
        <div className="min-w-0">
          <h3 className="display break-words text-2xl">{release.version}</h3>
          <p className="mt-1 break-words font-semibold">{release.fileName}</p>
          <p className="text-sm text-muted-foreground">{size(release.size)}, {date(release.createdAt)}</p>
          <p className="mt-3 text-sm text-muted-foreground">SHA-256</p>
          <p className="mono break-all text-[0.78rem] leading-5" data-testid={`text-sha256-${release.id}`}>{release.sha256}</p>
        </div>
        <div className="flex gap-2 sm:flex-col">
          <button type="button" className="btn btn-ink flex-1 sm:flex-none" onClick={verify} disabled={state === 'busy'} data-testid={`button-verify-${release.id}`}>
            <ShieldCheck className="size-5" /> {state === 'busy' ? t('Checking…', 'Kontrol ediliyor…') : t('Verify', 'Doğrula')}
          </button>
          <a href={url} className="btn btn-line flex-1 sm:flex-none" data-testid={`link-download-${release.id}`}>
            <Download className="size-5" /> {t('Download', 'İndir')}
          </a>
        </div>
      </div>

      <div aria-live="polite">
        {state === 'failed' && (
          <div className="mt-5">
            <Notice testId={`error-verify-${release.id}`}>{t('The file could not be fetched, so nothing was checked. Try again.', 'Dosya alınamadı, bu yüzden hiçbir şey kontrol edilmedi. Yeniden dene.')}</Notice>
          </div>
        )}
        {checks && (
          <div className="mt-5 border-2 border-ink bg-card">
            <p className={cn('display flex items-center gap-3 px-4 py-3 text-xl text-paper', passed ? 'bg-teal' : 'bg-madder')} data-testid={`status-verify-${release.id}`}>
              {passed ? <Check className="size-6 shrink-0" /> : <X className="size-6 shrink-0" />}
              {passed
                ? t(`Signed by @${project.ownerUsername}`, `@${project.ownerUsername} tarafından imzalanmış`)
                : t('Failed. Do not use this file.', 'Başarısız. Bu dosyayı kullanma.')}
            </p>
            <ul className="space-y-2 px-4 py-4">
              {checks.map((c) => (
                <li key={c.id} className="flex gap-3" data-testid={`check-release-${c.id}`}>
                  {c.ok
                    ? <Check className="mt-0.5 size-5 shrink-0 text-teal" aria-label={t('Passed', 'Geçti')} />
                    : <X className="mt-0.5 size-5 shrink-0 text-madder" aria-label={t('Failed', 'Başarısız')} />}
                  {c.text}
                </li>
              ))}
            </ul>
            {passed && (
              <p className="border-t border-ink/30 px-4 py-3 text-sm leading-relaxed">
                {t(
                  `This proves wallet ${shortAddress(project.ownerAddress)} approved the file. It does not mean the code is safe.`,
                  `Bu, dosyayı ${shortAddress(project.ownerAddress)} cüzdanının onayladığını kanıtlar. Kodun güvenli olduğu anlamına gelmez.`,
                )}
              </p>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
