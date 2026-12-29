import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import {
  getGetHubSessionQueryKey, getListHubProjectsQueryKey, useCreateHubProject, useGetHubSession, useListHubProjects,
  type HubProjectInput,
} from '@workspace/api-client-react';
import { Field } from '@/components/field';
import { Registry } from '@/components/registry';
import { Fingerprint, Notice, WalletPanel } from '@/components/hub-wallet';
import { errorCode, useErrorText, useFormat } from '@/lib/hub';
import { useLang, usePageMeta } from '@/lib/i18n';

const toSlug = (name: string) =>
  name.toLowerCase().replace(/ı/g, 'i').normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '');

function CreateProject({ onCancel }: { onCancel: () => void }) {
  const { t } = useLang();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const create = useCreateHubProject();
  const { register, handleSubmit, setValue, setError, formState: { errors, dirtyFields } } = useForm<HubProjectInput>({
    defaultValues: { name: '', slug: '', description: '', repoUrl: '' },
  });

  const messages: Record<string, string> = {
    name: t('Give the project a name.', 'Projeye bir ad ver.', '请为项目命名。'),
    slug: t('Use 3 to 40 characters: a-z, 0-9 and hyphens.', '3-40 karakter kullan: a-z, 0-9 ve tire.', '请使用 3 至 40 个字符：a-z、0-9 和连字符。'),
    url: t('Enter a full link that starts with https://', 'https:// ile başlayan tam bir bağlantı gir', '请输入以 https:// 开头的完整链接'),
    taken: t('That short name is taken. Choose another.', 'Bu kısa ad alınmış. Başka bir ad seç.', '该简称已被占用，请选择其他简称。'),
  };
  const text = (key?: string) => (key ? messages[key] : undefined);

  const submit = handleSubmit((values) => create.mutate(
    { data: { slug: values.slug.trim(), name: values.name.trim(), description: values.description.trim(), repoUrl: values.repoUrl.trim() } },
    {
      onSuccess: (project) => {
        queryClient.invalidateQueries({ queryKey: getListHubProjectsQueryKey() });
        setLocation(`/hub/${project.id}`);
      },
      onError: (error) => {
        if (errorCode(error) === 'slug_taken') setError('slug', { message: 'taken' });
        if (errorCode(error) === 'invalid_repo_url') setError('repoUrl', { message: 'url' });
        if (errorCode(error) === 'not_signed_in') queryClient.invalidateQueries({ queryKey: getGetHubSessionQueryKey() });
      },
    },
  ));
  const formError = create.isError && !['slug_taken', 'invalid_repo_url'].includes(errorCode(create.error) ?? '');

  return (
    <form onSubmit={submit} noValidate className="mb-12 border-2 border-ink bg-card" aria-labelledby="new-project-title">
      <div className="flex items-center justify-between border-b-2 border-ink bg-rose py-2 pl-5 pr-2">
        <h2 id="new-project-title" className="display text-2xl">{t('New project', 'Yeni proje', '新建项目')}</h2>
        <button type="button" className="grid size-11 place-items-center hover:bg-ink/10" onClick={onCancel} aria-label={t('Close', 'Kapat', '关闭')} data-testid="button-close-create">
          <X className="size-5" />
        </button>
      </div>
      <div className="space-y-5 p-5">
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="project-name" label={t('Name', 'Ad', '名称')} error={text(errors.name?.message)}>
            <input
              id="project-name" className="field" maxLength={60} autoComplete="off" autoFocus aria-invalid={!!errors.name} aria-describedby="project-name-note" data-testid="input-project-name"
              {...register('name', {
                validate: (v) => !!v.trim() || 'name',
                onChange: (e: { target: { value: string } }) => { if (!dirtyFields.slug) setValue('slug', toSlug(e.target.value)); },
              })}
            />
          </Field>
          <Field id="project-slug" label={t('Short name', 'Kısa ad', '短名称')} error={text(errors.slug?.message)} hint={t('Part of every signature. It cannot be changed later.', 'Her imzanın parçasıdır. Sonradan değiştirilemez.', '每个签名都会包含此名称，之后无法更改。')}>
            <input
              id="project-slug" className="field mono" maxLength={40} autoComplete="off" autoCapitalize="none" spellCheck={false} aria-invalid={!!errors.slug} aria-describedby="project-slug-note" data-testid="input-project-slug"
              {...register('slug', { validate: (v) => /^[a-z0-9-]{3,40}$/.test(v.trim()) || 'slug' })}
            />
          </Field>
        </div>
        <Field id="project-description" label={t('Description', 'Açıklama', '描述')} hint={t('What it does, in up to 500 characters.', 'Ne işe yaradığı, en fazla 500 karakter.', '用不超过 500 个字符描述其用途。')}>
          <textarea id="project-description" rows={3} className="field resize-y" maxLength={500} aria-describedby="project-description-note" data-testid="input-project-description" {...register('description')} />
        </Field>
        <Field id="project-repo" label={t('Repository link (optional)', 'Depo bağlantısı (isteğe bağlı)', '代码仓库链接（可选）')} error={text(errors.repoUrl?.message)}>
          <input
            id="project-repo" type="url" className="field" maxLength={200} autoComplete="off" placeholder="https://" aria-invalid={!!errors.repoUrl} aria-describedby="project-repo-note" data-testid="input-project-repo"
            {...register('repoUrl', { validate: (v) => !v.trim() || (/^https:\/\/\S+$/.test(v.trim()) && URL.canParse(v.trim())) || 'url' })}
          />
        </Field>
        {formError && <Notice testId="error-create-project">{errorText(create.error)}</Notice>}
        <button type="submit" className="btn btn-ink" disabled={create.isPending} data-testid="button-create-project">
          {create.isPending ? t('Creating…', 'Oluşturuluyor…', '正在创建…') : t('Create project', 'Projeyi oluştur', '创建项目')}
        </button>
      </div>
    </form>
  );
}

export default function Hub() {
  const { t } = useLang();
  const { date } = useFormat();
  const session = useGetHubSession();
  const projects = useListHubProjects();
  const [creating, setCreating] = useState(false);
  const signedIn = !!session.data?.account;
  const [tab, setTab] = useState<'registry' | 'files'>(() => (new URLSearchParams(window.location.search).get('tab') === 'files' ? 'files' : 'registry'));

  usePageMeta(
    t('Agent Directory | Post-Quantum Agents', 'Ajan Dizini | Post-Quantum Agents', '代理目录 | Post-Quantum Agents'),
    t('Registered AI agents, wallets and signed releases on BSC Testnet that you can check in your browser.', 'BSC Testnet’te kayıtlı AI ajanları, cüzdanlar ve imzalı sürümler; tarayıcında kontrol edebilirsin.', '在 BSC 测试网上注册的 AI 代理、钱包和签名版本，可在浏览器中自行验证。'),
  );

  return (
    <>
      <section className="border-b-2 border-ink bg-rose">
        <div className="wrap py-10 lg:py-14">
          <h1 className="display max-w-[24ch] text-4xl sm:text-6xl">{t('Agent Directory', 'Ajan Dizini', '代理目录')}</h1>
          <p className="mt-4 max-w-[60ch] text-lg leading-relaxed">{t('A public list of registered AI agents, wallets and signed releases (files their publisher has signed) that you can check for yourself.', 'Kayıtlı AI ajanlarının, cüzdanların ve imzalı sürümlerin (yayımcısının imzaladığı dosyalar) herkese açık, kendin kontrol edebileceğin listesi.', '一个公开目录，列出已注册的 AI 代理、钱包和签名版本（由发布者签名的文件），供你自行验证。')}</p>
          <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label={t('Directory sections', 'Dizin bölümleri', '目录栏目')}>
            {([['registry', t('Agent registry', 'Ajan kayıt defteri', '代理注册表')], ['files', t('Signed files', 'İmzalı dosyalar', '已签名文件')]] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={tab === value} onClick={() => setTab(value)} className={`min-h-11 border-2 border-ink px-4 font-bold ${tab === value ? 'bg-ink text-paper' : ''}`} data-testid={`button-hub-${value}`}>{label}</button>
            ))}
          </div>
          {tab === 'files' && !signedIn && (
            <a href="#wallet" className="link mt-3 inline-flex min-h-11 items-center lg:hidden" data-testid="link-to-wallet">{t('Set up a wallet or sign in', 'Cüzdan kur veya giriş yap', '设置钱包或登录')}</a>
          )}
        </div>
      </section>

      {tab === 'registry' ? <Registry /> : (
      <div className="wrap grid items-start gap-x-14 gap-y-14 py-10 lg:grid-cols-[minmax(0,1fr)_23rem] lg:py-14">
        <div className="min-w-0">
          {signedIn && creating && <CreateProject onCancel={() => setCreating(false)} />}
          <div className="mb-6 flex min-h-12 flex-wrap items-center justify-between gap-4">
            <h2 className="display text-3xl">{t('Projects', 'Projeler', '项目')}</h2>
            {signedIn && !creating && (
              <button type="button" className="btn btn-ink" onClick={() => setCreating(true)} data-testid="button-new-project">
                <Plus className="size-5" /> {t('New project', 'Yeni proje', '新建项目')}
              </button>
            )}
          </div>

          {projects.isLoading ? (
            <ul aria-busy="true" aria-label={t('Loading projects', 'Projeler yükleniyor', '正在加载项目')}>
              {[0, 1, 2].map((i) => (
                <li key={i} className="flex animate-pulse gap-6 border-t-2 border-ink/30 py-6">
                  <div className="h-10 w-20 bg-rose" />
                  <div className="flex-1 space-y-3"><div className="h-6 w-1/2 bg-muted" /><div className="h-4 w-4/5 bg-muted" /></div>
                </li>
              ))}
            </ul>
          ) : projects.isError ? (
            <div className="border-2 border-ink p-6 sm:p-8" role="alert" data-testid="error-projects">
              <p className="display text-2xl">{t('The projects did not load.', 'Projeler yüklenemedi.', '项目加载失败。')}</p>
              <button type="button" className="btn btn-ink mt-5" onClick={() => projects.refetch()} data-testid="button-retry-projects">{t('Try again', 'Yeniden dene', '重试')}</button>
            </div>
          ) : !projects.data?.length ? (
            <div
              className="border-2 border-ink p-6 sm:p-10" data-testid="status-projects-empty"
              style={{ backgroundImage: 'repeating-linear-gradient(90deg, hsl(346 76% 82%) 0 3px, transparent 3px 16px)' }}
            >
              <div className="max-w-md bg-ink p-6 text-paper">
                <p className="display text-2xl">{t('No projects yet.', 'Henüz proje yok.', '暂无项目。')}</p>
                <p className="mt-3 leading-relaxed text-paper/85">
                  {signedIn
                    ? t('Create the first one, then sign and publish a file.', 'İlkini oluştur, sonra bir dosyayı imzalayıp yayımla.', '创建第一个项目，然后签名并发布文件。')
                    : t('Sign in with a wallet to publish the first one.', 'İlkini yayımlamak için bir cüzdanla giriş yap.', '使用钱包登录以发布第一个项目。')}
                </p>
                {signedIn
                  ? <button type="button" className="btn btn-line mt-4 border-paper text-paper" onClick={() => setCreating(true)} data-testid="button-empty-create">{t('Create the first project', 'İlk projeyi oluştur', '创建第一个项目')}</button>
                  : <a href="#hub-signin" className="btn btn-line mt-4 border-paper text-paper" data-testid="link-empty-signin">{t('Set up a wallet or sign in', 'Cüzdan kur veya giriş yap', '设置钱包或登录')}</a>}
              </div>
            </div>
          ) : (
            <ul className="border-b-2 border-ink">
              {projects.data.map((p) => (
                <li key={p.id} className="border-t-2 border-ink">
                  <Link href={`/hub/${p.id}`} className="grid grid-cols-[3.5rem_minmax(0,1fr)] gap-x-4 gap-y-2 py-6 transition-colors hover:bg-rose/40 sm:grid-cols-[5rem_minmax(0,1fr)_9rem] sm:gap-x-6 sm:px-2" data-testid={`link-project-${p.id}`}>
                    <Fingerprint address={p.ownerAddress} className="mt-1 w-full" />
                    <div className="min-w-0">
                      <h3 className="display break-words text-2xl">{p.name}</h3>
                      <p className="mt-1 break-words text-sm text-muted-foreground">@{p.ownerUsername} / <span className="mono">{p.slug}</span></p>
                      {p.description && <p className="mt-3 line-clamp-2 break-words leading-relaxed">{p.description}</p>}
                    </div>
                    <p className="col-start-2 text-sm sm:col-start-auto sm:text-right">
                      {p.latestVersion
                        ? <strong className="mono block break-words">{p.latestVersion}</strong>
                        : <span className="block">{t('No release yet', 'Henüz sürüm yok', '暂无版本')}</span>}
                      <span className="text-muted-foreground">{t(`Created ${date(p.createdAt)}`, `Oluşturulma: ${date(p.createdAt)}`, `创建于 ${date(p.createdAt)}`)}</span>
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div id="hub-signin" className="scroll-mt-24 lg:sticky lg:top-24"><WalletPanel /></div>
      </div>
      )}
    </>
  );
}
