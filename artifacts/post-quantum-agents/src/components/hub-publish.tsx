import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { Check, PenLine } from 'lucide-react';
import {
  getGetHubProjectQueryKey, getGetHubSessionQueryKey, getListHubProjectsQueryKey, useCreateHubUpload, usePublishHubRelease,
  type HubProject,
} from '@workspace/api-client-react';
import { fileHash, MAX_FILE_BYTES, signRelease, toBase64 } from '@workspace/hub-protocol';
import { Field } from '@/components/field';
import { Notice, UnlockForm } from '@/components/hub-wallet';
import { errorCode, nextPaint, useErrorText, useFormat, useHub } from '@/lib/hub';
import { useLang } from '@/lib/i18n';
import { cn } from '@/lib/utils';

const STAGES = ['hash', 'upload', 'sign', 'publish'] as const;
type Stage = (typeof STAGES)[number];

/** Reduces a file name to what the Hub accepts, keeping its extension. */
function safeName(name: string): string {
  const plain = name.replace(/ı/g, 'i').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^0-9A-Za-z ._()-]+/g, '-').trim();
  if (!/[0-9A-Za-z]/.test(plain)) return 'release.bin';
  if (plain.length <= 100) return plain;
  const extension = /\.[^.]{1,12}$/.exec(plain)?.[0] ?? '';
  return plain.slice(0, 100 - extension.length) + extension;
}

export function PublishRelease({ project }: { project: HubProject }) {
  const { t } = useLang();
  const { wallet, stored } = useHub();
  const { size } = useFormat();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const createUpload = useCreateHubUpload();
  const publish = usePublishHubRelease();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState('');
  const [stage, setStage] = useState<Stage | null>(null);
  const [errors, setErrors] = useState<{ file?: string; version?: string; form?: string }>({});
  const [published, setPublished] = useState('');

  const stageLabel: Record<Stage, string> = {
    hash: t('Fingerprint the file', 'Dosyanın özetini çıkar', '生成文件指纹'),
    upload: t('Upload it', 'Dosyayı yükle', '上传文件'),
    sign: t('Sign with your wallet', 'Cüzdanınla imzala', '使用你的钱包签名'),
    publish: t('Publish', 'Yayımla', '发布'),
  };
  const maxSize = size(MAX_FILE_BYTES);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!wallet || stage) return;
    const v = version.trim();
    const found: typeof errors = {};
    if (!file) found.file = t('Choose a file.', 'Bir dosya seç.', '请选择文件。');
    else if (file.size === 0) found.file = t('This file is empty.', 'Bu dosya boş.', '此文件为空。');
    else if (file.size > MAX_FILE_BYTES) found.file = t(`This file is ${size(file.size)}. The limit is ${maxSize}.`, `Bu dosya ${size(file.size)}. Sınır ${maxSize}.`, `此文件大小为 ${size(file.size)}。上限为 ${maxSize}。`);
    if (!/^[0-9A-Za-z._-]{1,24}$/.test(v)) found.version = t('Use up to 24 letters, digits, dots, hyphens or underscores.', 'En fazla 24 harf (a-z), rakam, nokta, tire veya alt çizgi kullan.', '最多使用 24 个字母、数字、点号、连字符或下划线。');
    setErrors(found);
    setPublished('');
    if (!file || found.file || found.version) return;

    try {
      setStage('hash');
      const bytes = new Uint8Array(await file.arrayBuffer());
      await nextPaint();
      const sha256 = fileHash(bytes);
      const fileName = safeName(file.name);

      setStage('upload');
      const { uploadUrl, uploadPath } = await createUpload.mutateAsync({ data: { size: bytes.length } });
      const put = await fetch(uploadUrl, { method: 'PUT', body: bytes, headers: { 'Content-Type': 'application/octet-stream' } });
      if (!put.ok) throw new Error('Upload failed');

      setStage('sign');
      await nextPaint();
      const signature = toBase64(signRelease(wallet.secretKey, {
        address: wallet.address, slug: project.slug, version: v, fileName, size: bytes.length, sha256,
      }));

      setStage('publish');
      await publish.mutateAsync({ id: project.id, data: { version: v, fileName, uploadPath, sha256, size: bytes.length, signature } });
      setPublished(v);
      setFile(null);
      setVersion('');
      if (fileInput.current) fileInput.current.value = '';
      queryClient.invalidateQueries({ queryKey: getGetHubProjectQueryKey(project.id) });
      queryClient.invalidateQueries({ queryKey: getListHubProjectsQueryKey() });
    } catch (e) {
      if (errorCode(e) === 'version_exists') setErrors({ version: errorText(e) });
      else setErrors({ form: errorText(e) });
      if (errorCode(e) === 'not_signed_in') queryClient.invalidateQueries({ queryKey: getGetHubSessionQueryKey() });
    }
    setStage(null);
  };

  let body;
  if (!wallet && stored?.address === project.ownerAddress) {
    body = (
      <>
        <p className="mb-5 leading-relaxed">{t('Unlock your wallet to sign a new release.', 'Yeni bir sürüm imzalamak için cüzdanının kilidini aç.', '请解锁钱包以签署新版本。')}</p>
        <UnlockForm />
      </>
    );
  } else if (wallet?.address !== project.ownerAddress) {
    body = (
      <>
        <p className="leading-relaxed">
          {t('Releases must be signed by the wallet that owns this project, and it is not in this browser. Import its backup to continue.', 'Sürümler bu projenin sahibi olan cüzdanla imzalanmalı ve o cüzdan bu tarayıcıda yok. Devam etmek için yedeğini içe aktar.', '版本必须由此项目的所有者钱包签署，但该钱包不在此浏览器中。请导入其备份以继续。')}
        </p>
        <Link href="/hub" className="btn btn-ink mt-5 w-full" data-testid="link-publish-wallet">{t('Go to wallet', 'Cüzdana git', '前往钱包')}</Link>
      </>
    );
  } else {
    const current = stage ? STAGES.indexOf(stage) : -1;
    const renamed = file && safeName(file.name) !== file.name ? safeName(file.name) : null;
    body = (
      <form onSubmit={submit} noValidate className="space-y-5">
        <Field
          id="release-file" label={t('File', 'Dosya', '文件')} error={errors.file}
          hint={renamed
            ? t(`Will be published as ${renamed}`, `Şu adla yayımlanacak: ${renamed}`, `将以 ${renamed} 为文件名发布`)
            : t(`Any type, up to ${maxSize}. A zip works well for source code.`, `Her tür dosya, en fazla ${maxSize}. Kaynak kod için zip uygundur.`, `任何类型，最大 ${maxSize}。源代码建议使用 zip 文件。`)}
        >
          <input
            ref={fileInput} id="release-file" type="file" disabled={!!stage} className="field text-sm file:mr-3 file:border-0 file:bg-ink file:px-3 file:py-1.5 file:font-bold file:text-paper"
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setErrors({}); }} aria-invalid={!!errors.file} aria-describedby="release-file-note" data-testid="input-release-file"
          />
        </Field>
        <Field id="release-version" label={t('Version', 'Sürüm', '版本')} error={errors.version} hint={t('For example 1.0.0', 'Örneğin 1.0.0', '例如 1.0.0')}>
          <input
            id="release-version" className="field mono" maxLength={24} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={!!stage} value={version}
            onChange={(e) => setVersion(e.target.value)} aria-invalid={!!errors.version} aria-describedby="release-version-note" data-testid="input-release-version"
          />
        </Field>
        {errors.form && <Notice testId="error-publish">{errors.form}</Notice>}
        {stage && (
          <ol className="border-t border-ink/30" data-testid="status-publish-progress">
            {STAGES.map((s, i) => (
              <li key={s} aria-current={i === current ? 'step' : undefined} className={cn('flex items-center gap-3 border-b border-ink/30 py-2.5', i === current ? 'font-bold' : i > current && 'text-muted-foreground')}>
                <span className={cn('grid size-6 shrink-0 place-items-center text-sm', i < current ? 'bg-teal text-paper' : i === current ? 'animate-pulse bg-saffron' : 'border border-ink/40')}>
                  {i < current ? <Check className="size-4" aria-label={t('Done', 'Tamamlandı', '完成')} /> : i + 1}
                </span>
                {stageLabel[s]}
              </li>
            ))}
          </ol>
        )}
        <button type="submit" className="btn btn-ink w-full" disabled={!!stage} data-testid="button-publish-release">
          <PenLine className="size-5" /> {stage ? t('Publishing…', 'Yayımlanıyor…', '正在发布…') : t('Sign and publish', 'İmzala ve yayımla', '签名并发布')}
        </button>
        <p role="status" className={cn(published && 'bg-teal p-3 font-bold text-paper')} data-testid="status-published">
          {published && t(`Version ${published} is live.`, `${published} sürümü yayında.`, `${published} 版本已上线。`)}
        </p>
      </form>
    );
  }

  return (
    <section className="border-2 border-ink bg-card" aria-labelledby="publish-title">
      <h2 id="publish-title" className="display border-b-2 border-ink bg-rose px-5 py-4 text-2xl">{t('Publish a release', 'Sürüm yayımla', '发布版本')}</h2>
      <div className="p-5">{body}</div>
    </section>
  );
}
