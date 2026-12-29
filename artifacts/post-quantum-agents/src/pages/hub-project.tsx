import { useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, Trash2 } from 'lucide-react';
import {
  getGetHubProjectQueryKey, getGetHubSessionQueryKey, getListHubProjectsQueryKey, useDeleteHubProject, useGetHubProject, useGetHubSession,
} from '@workspace/api-client-react';
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { PublishRelease } from '@/components/hub-publish';
import { ReleaseRow } from '@/components/hub-release';
import { Fingerprint, Notice } from '@/components/hub-wallet';
import { errorCode, useErrorText } from '@/lib/hub';
import { useLang, usePageMeta } from '@/lib/i18n';
import NotFound from '@/pages/not-found';

export default function HubProjectPage() {
  const params = useParams<{ id: string }>();
  const id = Number(params.id);
  return Number.isInteger(id) && id > 0 ? <ProjectView key={id} id={id} /> : <NotFound />;
}

function ProjectView({ id }: { id: number }) {
  const { t } = useLang();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const session = useGetHubSession();
  const detail = useGetHubProject(id, {
    query: { queryKey: getGetHubProjectQueryKey(id), retry: (count, error) => errorCode(error) !== 'not_found' && count < 1 },
  });
  const remove = useDeleteHubProject();
  const [confirming, setConfirming] = useState(false);
  const project = detail.data?.project;

  usePageMeta(
    `${project?.name ?? t('Project', 'Proje', '项目')} | ${t('Agent Directory', 'Ajan Dizini', '代理目录')}`,
    project?.description || t('A project with signed releases in the Agent Directory.', 'Ajan Dizini’nde imzalı sürümleri olan bir proje.', '一个在代理目录中发布了签名版本的项目。'),
  );

  const back = (
    <Link href="/hub" className="link inline-flex min-h-11 items-center gap-2" data-testid="link-back-hub">
      <ArrowLeft className="size-4" /> {t('All projects', 'Tüm projeler', '所有项目')}
    </Link>
  );

  if (detail.isLoading) {
    return (
      <div className="wrap animate-pulse py-12" aria-busy="true" aria-label={t('Loading project', 'Proje yükleniyor', '正在加载项目')}>
        <div className="h-14 w-2/3 bg-rose" />
        <div className="mt-6 h-5 w-1/2 bg-muted" />
        <div className="mt-16 h-40 bg-muted" />
      </div>
    );
  }
  if (!detail.data || !project) {
    const missing = errorCode(detail.error) === 'not_found';
    return (
      <section className="wrap py-16" role="alert" data-testid="error-project">
        {back}
        <h1 className="display mt-6 text-4xl sm:text-6xl">
          {missing ? t('There is no project here.', 'Burada bir proje yok.', '这里没有项目。') : t('The project did not load.', 'Proje yüklenemedi.', '项目加载失败。')}
        </h1>
        {missing
          ? <p className="mt-5 text-lg">{t('It may have been deleted by its owner.', 'Sahibi tarafından silinmiş olabilir.', '该项目可能已被所有者删除。')}</p>
          : <button type="button" className="btn btn-ink mt-7" onClick={() => detail.refetch()} data-testid="button-retry-project">{t('Try again', 'Yeniden dene', '重试')}</button>}
      </section>
    );
  }

  const isOwner = session.data?.account?.address === project.ownerAddress;
  const canDelete = isOwner || !!session.data?.isAdmin;

  const onDelete = () => remove.mutate({ id }, {
    onSuccess: () => {
      setLocation('/hub');
      queryClient.removeQueries({ queryKey: getGetHubProjectQueryKey(id) });
      queryClient.invalidateQueries({ queryKey: getListHubProjectsQueryKey() });
    },
    onError: (error) => {
      if (errorCode(error) === 'not_signed_in') queryClient.invalidateQueries({ queryKey: getGetHubSessionQueryKey() });
    },
  });

  return (
    <>
      <section className="border-b-2 border-ink bg-rose">
        <div className="wrap py-8 lg:py-12">
          {back}
          <h1 className="display mt-4 break-words text-5xl sm:text-7xl" data-testid="text-project-name">{project.name}</h1>
          <p className="mono mt-3 break-words text-sm">{project.slug}</p>
          {project.description && <p className="mt-6 max-w-[62ch] whitespace-pre-line break-words text-lg leading-relaxed">{project.description}</p>}
          {/^https:\/\//.test(project.repoUrl) && (
            <a href={project.repoUrl} target="_blank" rel="noopener noreferrer nofollow" className="link mt-4 inline-flex min-h-11 items-center gap-1.5 break-all" data-testid="link-repo">
              {project.repoUrl.replace(/^https:\/\//, '')} <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
            </a>
          )}
        </div>
      </section>

      <div className="wrap grid items-start gap-x-14 gap-y-12 py-10 lg:grid-cols-[minmax(0,1fr)_23rem] lg:py-14">
        <section className="min-w-0" aria-labelledby="releases-title">
          <h2 id="releases-title" className="display text-3xl">{t('Releases', 'Sürümler', '版本')}</h2>
          <p className="my-6 bg-saffron p-4 leading-relaxed" data-testid="text-safety-warning">
            <strong>{t('A valid signature does not make code safe.', 'Geçerli bir imza kodu güvenli yapmaz.', '签名有效，不代表代码安全。')}</strong>{' '}
            {t('It proves which wallet approved a file, and nothing more. Only run files from people you trust.', 'Yalnızca dosyayı hangi cüzdanın onayladığını kanıtlar. Sadece güvendiğin kişilerin dosyalarını çalıştır.', '它只能证明哪个钱包批准了某个文件，仅此而已。只运行你信任的人提供的文件。')}
          </p>
          {detail.data.releases.length ? (
            <ul className="border-b-2 border-ink">
              {detail.data.releases.map((r) => (
                <ReleaseRow key={r.id} release={r} project={project} ownerPublicKey={detail.data.ownerPublicKey} />
              ))}
            </ul>
          ) : (
            <div className="border-t-2 border-ink py-8" data-testid="status-releases-empty">
              <p className="display text-2xl">{t('Nothing published yet.', 'Henüz bir şey yayımlanmadı.', '尚未发布任何内容。')}</p>
              <p className="mt-2 leading-relaxed">
                {isOwner
                  ? t('Pick a file, sign it, and it will appear here.', 'Bir dosya seçip imzala, burada görünecek.', '选择一个文件并签名，它就会显示在这里。')
                  : t('The owner has not signed a release for this project.', 'Proje sahibi henüz bir sürüm imzalamadı.', '项目所有者尚未为此项目签署任何版本。')}
              </p>
            </div>
          )}
        </section>

        <aside className="space-y-8">
          {isOwner && <PublishRelease project={project} />}
          <section className="border-t-2 border-ink pt-5" aria-labelledby="owner-title">
            <h2 id="owner-title" className="font-bold">{t('Owner', 'Sahibi', '所有者')}</h2>
            <div className="mt-3 flex items-start gap-4">
              <Fingerprint address={project.ownerAddress} className="mt-1" />
              <div className="min-w-0">
                <p className="display break-words text-xl" data-testid="text-owner-username">@{project.ownerUsername}</p>
                <p className="mono mt-1 break-all text-[0.75rem] leading-5" data-testid="text-owner-address">{project.ownerAddress}</p>
              </div>
            </div>
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
              {t('Usernames are first come, first served. To be sure who this is, compare the address with one the author has shared somewhere else.', 'Kullanıcı adını ilk alan kullanır. Kim olduğundan emin olmak için adresi, sahibinin başka bir yerde paylaştığı adresle karşılaştır.', '用户名先到先得。要确认对方身份，请将此地址与作者在其他地方公开分享的地址进行比对。')}
            </p>
          </section>
          {canDelete && (
            <button
              type="button" className="inline-flex min-h-11 items-center gap-2 font-semibold text-madder underline decoration-2 underline-offset-4 hover:text-ink"
              onClick={() => { remove.reset(); setConfirming(true); }} data-testid="button-delete-project"
            >
              <Trash2 className="size-4" /> {t('Delete project', 'Projeyi sil', '删除项目')}
            </button>
          )}
        </aside>
      </div>

      <AlertDialog open={confirming} onOpenChange={(open) => { if (!remove.isPending) setConfirming(open); }}>
        <AlertDialogContent className="w-[calc(100%-2.5rem)] border-2 border-ink bg-paper p-6 sm:rounded-none sm:p-8">
          <AlertDialogTitle className="display break-words text-3xl">{t(`Delete ${project.name}?`, `${project.name} silinsin mi?`, `删除 ${project.name}？`)}</AlertDialogTitle>
          <AlertDialogDescription className="text-base leading-relaxed text-ink">
            {t('The project and every file released under it will be removed. This cannot be undone.', 'Proje ve altında yayımlanan bütün dosyalar silinecek. Bu işlem geri alınamaz.', '项目及其下发布的所有文件都将被移除。此操作无法撤销。')}
          </AlertDialogDescription>
          {remove.isError && <Notice testId="error-delete-project">{errorText(remove.error)}</Notice>}
          <div className="mt-2 flex flex-col gap-3 sm:flex-row">
            <button type="button" className="btn border-madder bg-madder text-paper hover:border-ink hover:bg-ink" onClick={onDelete} disabled={remove.isPending} data-testid="button-confirm-delete">
              {remove.isPending ? t('Deleting…', 'Siliniyor…', '正在删除…') : t('Delete project', 'Projeyi sil', '删除项目')}
            </button>
            <button type="button" className="btn btn-line" onClick={() => setConfirming(false)} disabled={remove.isPending} data-testid="button-cancel-delete">
              {t('Keep it', 'Vazgeç', '保留项目')}
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
