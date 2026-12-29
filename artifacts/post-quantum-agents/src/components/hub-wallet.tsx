import { useMemo, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Download, KeyRound, Lock, LogOut } from 'lucide-react';
import {
  getGetHubSessionQueryKey, useCreateHubChallenge, useGetHubSession, useHubLogin, useHubLogout,
} from '@workspace/api-client-react';
import { signLogin, toBase64 } from '@workspace/hub-protocol';
import { Cloth } from '@/components/cloth';
import { Field } from '@/components/field';
import { errorCode, shortAddress, useErrorText, useHub } from '@/lib/hub';
import { useLang } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { createWallet, importWallet, MIN_PASSPHRASE, unlockWallet } from '@/lib/wallet';

/** The 32 bytes of a wallet address as a small cloth, so two addresses are easy to tell apart. */
export function Fingerprint({ address, className }: { address: string; className?: string }) {
  const { t } = useLang();
  const bytes = useMemo(() => Uint8Array.from(address.match(/../g) ?? [], (pair) => parseInt(pair, 16)), [address]);
  return (
    <div className={cn('w-20 shrink-0', className)}>
      <Cloth bytes={bytes} cols={8} label={t(`Pattern for wallet ${shortAddress(address)}`, `${shortAddress(address)} cüzdanının deseni`, `${shortAddress(address)} 钱包图案`)} />
    </div>
  );
}

export function Notice({ children, testId }: { children: string; testId: string }) {
  return <p role="alert" className="border-2 border-madder p-3 text-sm font-semibold text-madder" data-testid={testId}>{children}</p>;
}

const isWrongPassphrase = (error: unknown) => error instanceof DOMException && error.name === 'OperationError';

export function UnlockForm() {
  const { t } = useLang();
  const { stored, openWallet } = useHub();
  const [passphrase, setPassphrase] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      openWallet(await unlockWallet(passphrase));
    } catch (e) {
      setError(isWrongPassphrase(e)
        ? t('That passphrase does not open this wallet.', 'Bu parola bu cüzdanı açmıyor.', '该密码短语无法解锁此钱包。')
        : t('The wallet could not be opened in this browser.', 'Cüzdan bu tarayıcıda açılamadı.', '无法在此浏览器中打开钱包。'));
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {stored && <p className="mono text-sm" data-testid="text-stored-address">{shortAddress(stored.address)}</p>}
      <Field id="unlock-passphrase" label={t('Passphrase', 'Parola', '密码短语')} error={error}>
        <input
          id="unlock-passphrase" type="password" autoComplete="current-password" required className="field" value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)} aria-invalid={!!error} aria-describedby="unlock-passphrase-note" data-testid="input-unlock-passphrase"
        />
      </Field>
      <button type="submit" className="btn btn-ink w-full" disabled={busy} data-testid="button-unlock-wallet">
        <KeyRound className="size-5" /> {busy ? t('Unlocking…', 'Açılıyor…', '正在解锁…') : t('Unlock wallet', 'Cüzdanın kilidini aç', '解锁钱包')}
      </button>
    </form>
  );
}

function SetupWallet({ replacing, onDone }: { replacing: boolean; onDone: () => void }) {
  const { t } = useLang();
  const { openWallet, backup } = useHub();
  const [mode, setMode] = useState<'create' | 'import'>('create');
  const [passphrase, setPassphrase] = useState('');
  const [repeat, setRepeat] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field: 'passphrase' | 'repeat' | 'file'; text: string } | null>(null);

  const choose = (next: 'create' | 'import') => {
    setMode(next);
    setPassphrase('');
    setRepeat('');
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (mode === 'create') {
      if (passphrase.length < MIN_PASSPHRASE) {
        setError({ field: 'passphrase', text: t(`Use at least ${MIN_PASSPHRASE} characters.`, `En az ${MIN_PASSPHRASE} karakter kullan.`, `至少使用 ${MIN_PASSPHRASE} 个字符。`) });
        return;
      }
      if (passphrase !== repeat) {
        setError({ field: 'repeat', text: t('The two passphrases are different.', 'İki parola birbirinden farklı.', '两次输入的密码短语不一致。') });
        return;
      }
    } else if (!file) {
      setError({ field: 'file', text: t('Choose your backup file.', 'Yedek dosyanı seç.', '请选择备份文件。') });
      return;
    }
    setBusy(true);
    try {
      const wallet = mode === 'create' ? await createWallet(passphrase) : await importWallet(await file!.text(), passphrase);
      openWallet(wallet, mode === 'create');
      onDone();
    } catch (e) {
      setError(mode === 'create'
        ? { field: 'passphrase', text: t('This browser could not save a wallet. Private windows and blocked storage can cause this.', 'Bu tarayıcı cüzdanı kaydedemedi. Gizli pencere veya engellenmiş depolama buna yol açabilir.', '此浏览器无法保存钱包。隐私窗口或存储受限都可能导致此问题。') }
        : isWrongPassphrase(e)
          ? { field: 'passphrase', text: t('That passphrase does not open this backup.', 'Bu parola bu yedeği açmıyor.', '此密码短语无法打开此备份。') }
          : { field: 'file', text: t('This is not a QuantumHub backup file.', 'Bu bir QuantumHub yedek dosyası değil.', '这不是 QuantumHub 备份文件。') });
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-5">
      {replacing && (
        <div className="space-y-3 bg-saffron p-4">
          <p className="font-bold leading-snug">
            {t('This replaces the wallet saved in this browser. Without its backup you lose it, and its projects, for good.', 'Bu işlem, bu tarayıcıda kayıtlı cüzdanın yerine geçer. Yedeği yoksa cüzdanı ve projelerini kalıcı olarak kaybedersin.', '这会替换保存在此浏览器中的钱包。没有备份就会永久失去它及其项目。')}
          </p>
          <button type="button" className="link inline-flex min-h-11 items-center gap-2" onClick={backup} data-testid="button-backup-before-replace">
            <Download className="size-4" /> {t('Download its backup', 'Yedeğini indir', '下载它的备份')}
          </button>
          <label className="flex min-h-11 cursor-pointer items-center gap-3">
            <input type="checkbox" className="size-5 shrink-0 accent-ink" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} data-testid="checkbox-replace-wallet" />
            {t('I have the backup, or I do not need it', 'Yedeğim var ya da ihtiyacım yok', '我有备份，或不需要它')}
          </label>
        </div>
      )}
      <div role="group" aria-label={t('Wallet setup', 'Cüzdan kurulumu', '钱包设置')} className="grid grid-cols-2 border-2 border-ink">
        {(['create', 'import'] as const).map((m) => (
          <button
            key={m} type="button" aria-pressed={mode === m} onClick={() => choose(m)} data-testid={`button-wallet-${m}`}
            className={cn('min-h-12 px-2 py-2 font-bold transition-colors', mode === m ? 'bg-ink text-paper' : 'hover:bg-rose/60')}
          >
            {m === 'create' ? t('Create', 'Oluştur', '创建') : t('Import', 'İçe aktar', '导入')}
          </button>
        ))}
      </div>
      {mode === 'import' && (
        <Field id="wallet-file" label={t('Backup file', 'Yedek dosyası', '备份文件')} error={error?.field === 'file' ? error.text : undefined}>
          <input
            id="wallet-file" type="file" accept=".json,application/json" className="field text-sm file:mr-3 file:border-0 file:bg-ink file:px-3 file:py-1.5 file:font-bold file:text-paper"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)} aria-describedby="wallet-file-note" data-testid="input-wallet-file"
          />
        </Field>
      )}
      <Field
        id="wallet-passphrase" label={t('Passphrase', 'Parola', '密码短语')} error={error?.field === 'passphrase' ? error.text : undefined}
        hint={mode === 'create'
          ? t(`At least ${MIN_PASSPHRASE} characters. It never leaves this browser, and nobody can reset it.`, `En az ${MIN_PASSPHRASE} karakter. Bu tarayıcıdan çıkmaz ve kimse sıfırlayamaz.`, `至少 ${MIN_PASSPHRASE} 个字符。它不会离开此浏览器，也没有人能重置它。`)
          : t('The one you chose when you made this wallet.', 'Bu cüzdanı oluştururken seçtiğin parola.', '创建此钱包时选择的密码短语。')}
      >
        <input
          id="wallet-passphrase" type="password" className="field" autoComplete={mode === 'create' ? 'new-password' : 'current-password'} value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)} aria-invalid={error?.field === 'passphrase'} aria-describedby="wallet-passphrase-note" data-testid="input-wallet-passphrase"
        />
      </Field>
      {mode === 'create' && (
        <Field id="wallet-repeat" label={t('Passphrase again', 'Parola (tekrar)', '再次输入密码短语')} error={error?.field === 'repeat' ? error.text : undefined}>
          <input
            id="wallet-repeat" type="password" className="field" autoComplete="new-password" value={repeat}
            onChange={(e) => setRepeat(e.target.value)} aria-invalid={error?.field === 'repeat'} aria-describedby="wallet-repeat-note" data-testid="input-wallet-repeat"
          />
        </Field>
      )}
      <button type="submit" className="btn btn-ink w-full" disabled={busy || (replacing && !agreed)} data-testid="button-save-wallet">
        {mode === 'create'
          ? busy ? t('Creating…', 'Oluşturuluyor…', '正在创建…') : t('Create wallet', 'Cüzdan oluştur', '创建钱包')
          : busy ? t('Importing…', 'İçe aktarılıyor…', '正在导入…') : t('Import wallet', 'Cüzdanı içe aktar', '导入钱包')}
      </button>
      {replacing && (
        <button type="button" className="link min-h-11" onClick={onDone} data-testid="button-cancel-replace">
          {t('Keep the current wallet', 'Mevcut cüzdanı koru', '保留当前钱包')}
        </button>
      )}
    </form>
  );
}

function SignIn() {
  const { t } = useLang();
  const { wallet } = useHub();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const challenge = useCreateHubChallenge();
  const login = useHubLogin();
  const [username, setUsername] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!wallet) return;
    const name = username.trim();
    if (asking && !/^[a-z0-9-]{3,24}$/.test(name)) {
      setError(t('Use 3 to 24 characters: a-z, 0-9 and hyphens.', '3-24 karakter kullan: a-z, 0-9 ve tire.', '使用 3 到 24 个字符：a-z、0-9 和连字符。'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const { id, nonce } = await challenge.mutateAsync();
      const session = await login.mutateAsync({
        data: {
          challengeId: id,
          publicKey: toBase64(wallet.publicKey),
          signature: toBase64(signLogin(wallet.secretKey, window.location.host, nonce)),
          ...(asking ? { username: name } : {}),
        },
      });
      queryClient.setQueryData(getGetHubSessionQueryKey(), session);
    } catch (e) {
      if (errorCode(e) === 'username_required') setAsking(true);
      else setError(errorText(e));
    }
    setBusy(false);
  };

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      {asking ? (
        <Field
          id="hub-username" label={t('Choose a username', 'Bir kullanıcı adı seç', '选择用户名')} error={error}
          hint={t('This wallet is new here. The name is public and stays with it.', 'Bu cüzdan burada yeni. Ad herkese açıktır ve cüzdana bağlı kalır.', '此钱包首次在这里使用。名称是公开的，并会一直与它关联。')}
        >
          <input
            id="hub-username" className="field" autoFocus maxLength={24} autoCapitalize="none" autoComplete="username" spellCheck={false} value={username}
            onChange={(e) => setUsername(e.target.value.replace(/[A-Z]/g, (c) => c.toLowerCase()))} aria-invalid={!!error} aria-describedby="hub-username-note" data-testid="input-username"
          />
        </Field>
      ) : (
        <>
          <p className="leading-relaxed">
            {t('Signing in proves you hold this key. The key itself is not sent.', 'Giriş yapmak bu anahtarın sende olduğunu kanıtlar. Özel anahtar gönderilmez.', '登录即可证明你持有此密钥。密钥本身不会发送。')}
          </p>
          {error && <Notice testId="error-sign-in">{error}</Notice>}
        </>
      )}
      <button type="submit" className="btn btn-ink w-full" disabled={busy} data-testid="button-sign-in">
        {busy ? t('Signing in…', 'Giriş yapılıyor…', '正在登录…') : asking ? t('Create account', 'Hesap oluştur', '创建账户') : t('Sign in with this wallet', 'Bu cüzdanla giriş yap', '使用此钱包登录')}
      </button>
    </form>
  );
}

export function WalletPanel() {
  const { t } = useLang();
  const { wallet, stored, backupDue, lock, backup } = useHub();
  const errorText = useErrorText();
  const queryClient = useQueryClient();
  const session = useGetHubSession();
  const logout = useHubLogout();
  const [replacing, setReplacing] = useState(false);
  const account = session.data?.account ?? null;
  const matches = !!wallet && wallet.address === account?.address;

  const signOut = () => logout.mutate(undefined, {
    onSuccess: (next) => {
      lock();
      queryClient.setQueryData(getGetHubSessionQueryKey(), next);
    },
  });

  return (
    <section id="wallet" className="border-2 border-ink bg-card" aria-labelledby="wallet-title">
      <div className={cn('flex items-center justify-between gap-4 border-b-2 border-ink px-5 py-4', matches ? 'bg-teal text-paper' : 'bg-rose')}>
        <h2 id="wallet-title" className="display text-2xl">
          {account ? `@${account.username}` : t('Quantum wallet', 'Kuantum cüzdanı', '量子钱包')}
        </h2>
        {matches && <Check className="size-6 shrink-0" aria-label={t('Signed in and unlocked', 'Giriş yapıldı, kilit açık', '已登录并解锁')} />}
      </div>

      <div className="space-y-6 p-5">
        {wallet && !replacing && backupDue && (
          <div className="bg-saffron p-4" role="status" data-testid="status-backup-due">
            <p className="display text-xl">{t('Save your backup now.', 'Yedeğini şimdi kaydet.', '现在保存备份。')}</p>
            <p className="mt-2 leading-relaxed">
              {t('This wallet exists only in this browser. If you lose the backup file or the passphrase, no one can bring it back.', 'Bu cüzdan yalnızca bu tarayıcıda var. Yedek dosyasını veya parolayı kaybedersen kimse geri getiremez.', '此钱包只存在于此浏览器中。如果丢失备份文件或密码短语，没有人能找回它。')}
            </p>
            <button type="button" className="btn btn-ink mt-4 w-full" onClick={backup} data-testid="button-download-backup-now">
              <Download className="size-5" /> {t('Download backup', 'Yedeği indir', '下载备份')}
            </button>
          </div>
        )}

        {wallet && !replacing && (
          <div className="flex items-center gap-4">
            <Fingerprint address={wallet.address} />
            <div className="min-w-0">
              <p className="font-bold">{t('Unlocked', 'Kilidi açık', '已解锁')}</p>
              <p className="mono break-all text-sm" title={wallet.address} data-testid="text-wallet-address">{shortAddress(wallet.address)}</p>
            </div>
          </div>
        )}

        {(!stored && !wallet) || replacing ? (
          <>
            {!replacing && (
              <p className="leading-relaxed">
                {t('Your wallet is your account. It is an ML-DSA-65 key, encrypted with your passphrase and kept in this browser. It holds no coins.', 'Cüzdanın hesabındır. Parolanla şifrelenip bu tarayıcıda saklanan bir ML-DSA-65 anahtarıdır. İçinde para bulunmaz.', '你的钱包就是你的账户。它是一个 ML-DSA-65 密钥，使用密码短语加密并保存在此浏览器中。里面没有代币。')}
              </p>
            )}
            <SetupWallet replacing={replacing} onDone={() => setReplacing(false)} />
          </>
        ) : !wallet ? (
          <>
            {account && (
              <p className="leading-relaxed">
                {t('You are signed in. Unlock the wallet when you want to sign a release.', 'Giriş yaptın. Bir sürüm imzalamak istediğinde cüzdanın kilidini aç.', '你已登录。需要签署发布时再解锁钱包。')}
              </p>
            )}
            <UnlockForm />
          </>
        ) : session.isLoading ? (
          <div className="h-12 animate-pulse bg-muted" aria-hidden="true" />
        ) : session.isError ? (
          <div className="space-y-3">
            <Notice testId="error-session">{t('The Hub is not answering, so you cannot sign in yet.', 'Hub yanıt vermiyor, bu yüzden henüz giriş yapamazsın.', 'Hub 没有响应，因此你暂时无法登录。')}</Notice>
            <button type="button" className="btn btn-line w-full" onClick={() => session.refetch()} data-testid="button-retry-session">{t('Try again', 'Yeniden dene', '重试')}</button>
          </div>
        ) : !matches ? (
          <>
            {account && (
              <p className="leading-relaxed">
                {t(`You are signed in as @${account.username} with a different wallet. Sign in again to switch.`, `Farklı bir cüzdanla @${account.username} olarak giriş yaptın. Değiştirmek için yeniden giriş yap.`, `你已使用另一个钱包以 @${account.username} 的身份登录。重新登录即可切换。`)}
              </p>
            )}
            <SignIn key={wallet.address} />
          </>
        ) : null}

        {logout.isError && <Notice testId="error-sign-out">{errorText(logout.error)}</Notice>}

        {(stored || account) && !replacing && (
          <div className="flex flex-wrap gap-x-5 border-t border-ink/30 pt-3 text-sm">
            {account && (
              <button type="button" className="link inline-flex min-h-11 items-center gap-1.5" onClick={signOut} disabled={logout.isPending} data-testid="button-sign-out">
                <LogOut className="size-4" /> {t('Sign out', 'Çıkış yap', '退出登录')}
              </button>
            )}
            {wallet && (
              <button type="button" className="link inline-flex min-h-11 items-center gap-1.5" onClick={lock} data-testid="button-lock-wallet">
                <Lock className="size-4" /> {t('Lock', 'Kilitle', '锁定')}
              </button>
            )}
            {stored && (
              <>
                <button type="button" className="link inline-flex min-h-11 items-center gap-1.5" onClick={backup} data-testid="button-download-backup">
                  <Download className="size-4" /> {t('Download backup', 'Yedeği indir', '下载备份')}
                </button>
                <button type="button" className="link min-h-11" onClick={() => setReplacing(true)} data-testid="button-replace-wallet">
                  {t('Use another wallet', 'Başka cüzdan kullan', '使用其他钱包')}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
