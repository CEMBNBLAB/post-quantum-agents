// The keystore in React: one unlock dialog for the whole site, and a panel to back keys up.
import { createContext, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { Download, Lock, LockOpen, Upload } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useLang } from '@/lib/i18n';
import { downloadJson } from '@/lib/download';
import { createIdleLock } from '@/lib/idle-lock';
import { Keystore, MIN_PASSPHRASE, STORE_KEY } from '@/lib/keystore-core';

const memory = new Map<string, string>();
// Where storage is blocked, keys live for this visit only and creating them fails loudly on write.
const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return { get length() { return 0; }, key: () => null, getItem: (k: string) => memory.get(k) ?? null, setItem: () => { throw new Error('STORAGE_BLOCKED'); }, removeItem: () => {} };
  }
})();

export const keystore = new Keystore(storage);

export const exportBackup = () => downloadJson(keystore.export(), 'my-keys.pqa-wallet.json');

interface Keys {
  status: ReturnType<Keystore['status']>;
  version: number;
  legacy: boolean;
  /** Opens the dialog if needed. Resolves false if the visitor closes it. */
  unlock: () => Promise<boolean>;
  importBackup: (file: File) => void;
}

const KeysContext = createContext<Keys | null>(null);
export const useKeys = () => useContext(KeysContext)!;

export function KeysProvider({ children }: { children: ReactNode }) {
  const { t } = useLang();
  const version = useSyncExternalStore(keystore.subscribe, () => keystore.version);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<string | null>(null);
  const [pass, setPass] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useRef<((ok: boolean) => void)[]>([]);
  const status = keystore.status();

  // Decrypted keys leave memory after 15 minutes without input.
  useEffect(() => {
    if (status !== 'unlocked') return;
    const idle = createIdleLock(() => keystore.lock());
    const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
    for (const name of events) window.addEventListener(name, idle.touch, { passive: true, capture: true });
    document.addEventListener('visibilitychange', idle.check);
    const timer = setInterval(idle.check, 15_000);
    return () => {
      for (const name of events) window.removeEventListener(name, idle.touch, { capture: true });
      document.removeEventListener('visibilitychange', idle.check);
      clearInterval(timer);
    };
  }, [status]);

  // Another tab changed the keystore under us: start again from the passphrase.
  useEffect(() => {
    const changed = (e: StorageEvent) => {
      if (e.key === STORE_KEY && (!e.newValue || !e.oldValue || JSON.parse(e.newValue).salt !== JSON.parse(e.oldValue).salt)) keystore.lock();
    };
    window.addEventListener('storage', changed);
    return () => window.removeEventListener('storage', changed);
  }, []);

  const close = (ok: boolean) => {
    setOpen(false);
    setPass('');
    setAgain('');
    setError(null);
    setFile(null);
    waiting.current.splice(0).forEach((resolve) => resolve(ok));
  };

  const unlock = useCallback(() => {
    if (keystore.status() === 'unlocked') return Promise.resolve(true);
    setOpen(true);
    return new Promise<boolean>((resolve) => waiting.current.push(resolve));
  }, []);

  const importBackup = useCallback((picked: File) => {
    void picked.text().then((text) => {
      setFile(text);
      setOpen(true);
    });
  }, []);

  const creating = !file && status === 'none';
  // A backup added to existing keys needs them unlocked first.
  const needsUnlockFirst = !!file && status === 'locked';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (creating && pass.length < MIN_PASSPHRASE) return setError(t(`Use at least ${MIN_PASSPHRASE} characters.`, `En az ${MIN_PASSPHRASE} karakter kullan.`, `至少使用 ${MIN_PASSPHRASE} 个字符。`));
    if (creating && pass !== again) return setError(t('The two passphrases differ.', 'İki parola farklı.', '两次输入的密码短语不一致。'));
    setBusy(true);
    try {
      if (needsUnlockFirst) {
        await keystore.unlock(pass);
        setPass('');
        return;
      }
      if (file) {
        const kept = await keystore.import(file, pass);
        if (kept.length && window.confirm(t(
          `${kept.length} key(s) in the backup differ from the ones here. Replace the ones in this browser with the backup’s? The current ones are lost unless you have their backup.`,
          `Yedekteki ${kept.length} anahtar buradakilerden farklı. Tarayıcıdakiler yedektekilerle değiştirilsin mi? Mevcut olanların yedeği yoksa kaybolur.`,
          `${kept.length} 个备份密钥与此处的密钥不同。要用备份替换此浏览器中的密钥吗？除非你有当前密钥的备份，否则它们将丢失。`,
        ))) await keystore.import(file, pass, true);
      } else if (creating) await keystore.create(pass);
      else await keystore.unlock(pass);
      close(true);
    } catch (err) {
      const message = (err as Error).message;
      setError(message === 'NOT_A_BACKUP' || err instanceof SyntaxError ? t('That file is not a .pqa-wallet.json backup.', 'Bu dosya bir .pqa-wallet.json yedeği değil.', '该文件不是 .pqa-wallet.json 备份文件。')
        : message === 'STORAGE_BLOCKED' ? t('This browser blocks storage, so keys cannot be saved.', 'Bu tarayıcı depolamayı engelliyor, anahtarlar kaydedilemiyor.', '此浏览器禁止存储，因此无法保存密钥。')
          : t('Wrong passphrase.', 'Parola yanlış.', '密码短语错误。'));
    } finally {
      setBusy(false);
    }
  };

  const title = needsUnlockFirst ? t('First unlock your current keys', 'Önce mevcut anahtarlarının kilidini aç', '请先解锁当前密钥')
    : file ? t('Open the backup file', 'Yedek dosyasını aç', '打开备份文件')
      : creating ? t('Protect your keys with a passphrase', 'Anahtarlarını parolayla koru', '使用密码短语保护密钥')
        : t('Unlock your keys', 'Anahtarlarının kilidini aç', '解锁密钥');

  return (
    <KeysContext.Provider value={{ status, version, legacy: keystore.hasLegacy(), unlock, importBackup }}>
      {children}
      <Dialog open={open} onOpenChange={(next) => { if (!next) close(false); }}>
        <DialogContent className="border-2 border-ink bg-paper text-ink">
          <DialogTitle className="display text-2xl">{title}</DialogTitle>
          <DialogDescription className="text-ink">
            {creating
              ? t('Your keys are encrypted in this browser with it. Nobody can reset it: if you forget it, the keys and what they control are lost.', 'Anahtarların bu tarayıcıda bununla şifrelenir. Kimse sıfırlayamaz: unutursan anahtarlar ve yönettikleri şeyler kaybolur.', '你的密钥会用它加密并存储在此浏览器中。任何人都无法重置它：如果你忘记了，密钥及其控制的资产都会丢失。')
              : file && !needsUnlockFirst
                ? t('Enter the passphrase the backup was made with.', 'Yedeğin oluşturulduğu parolayı gir.', '输入创建此备份时使用的密码短语。')
                : t('Enter your passphrase. Keys stay unlocked in this tab until you lock or close it.', 'Parolanı gir. Kilitleyene ya da sekmeyi kapatana kadar anahtarlar bu sekmede açık kalır.', '输入密码短语。除非你锁定密钥或关闭此标签页，否则密钥会在此标签页中保持解锁状态。')}
          </DialogDescription>
          <form onSubmit={submit} className="space-y-4">
            <label className="block font-bold">{t('Passphrase', 'Parola', '密码短语')}
              <input type="password" className="field mt-1" autoComplete={creating ? 'new-password' : 'current-password'} value={pass} onChange={(e) => setPass(e.target.value)} autoFocus data-testid="input-passphrase" />
            </label>
            {creating && (
              <label className="block font-bold">{t('Repeat it', 'Tekrar yaz', '再次输入')}
                <input type="password" className="field mt-1" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} data-testid="input-passphrase-again" />
              </label>
            )}
            {error && <p role="alert" className="bg-madder p-3 font-semibold text-paper">{error}</p>}
            <button type="submit" className="btn btn-ink" disabled={busy} data-testid="button-passphrase">
              {busy ? t('Working…', 'İşleniyor…', '处理中…') : creating ? t('Encrypt my keys', 'Anahtarlarımı şifrele', '加密我的密钥') : t('Unlock', 'Kilidi aç', '解锁')}
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </KeysContext.Provider>
  );
}

/** Says whether keys are locked, and offers backup and restore. */
export function KeysPanel({ className = '' }: { className?: string }) {
  const { t } = useLang();
  const { status, legacy, unlock, importBackup } = useKeys();
  return (
    <div className={`border-2 border-ink p-4 ${className}`} data-testid="panel-keys">
      <p className="flex items-center gap-2 font-bold">
        {status === 'unlocked' ? <LockOpen className="size-5" aria-hidden="true" /> : <Lock className="size-5" aria-hidden="true" />}
        {status === 'unlocked' ? t('Keys unlocked in this tab', 'Anahtarlar bu sekmede açık', '密钥已在此标签页中解锁')
          : status === 'locked' ? t('Your keys are locked', 'Anahtarların kilitli', '密钥已锁定')
            : legacy ? t('Your keys are stored unencrypted. Protect them.', 'Anahtarların şifresiz duruyor. Koruma altına al.', '你的密钥未加密存储。请保护它们。')
              : t('No keys in this browser yet', 'Bu tarayıcıda henüz anahtar yok', '此浏览器中还没有密钥')}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {status !== 'unlocked' && (status === 'locked' || legacy) && (
          <button type="button" className="btn btn-ink" onClick={() => void unlock()} data-testid="button-unlock">{status === 'locked' ? t('Unlock', 'Kilidi aç', '解锁') : t('Set a passphrase', 'Parola belirle', '设置密码短语')}</button>
        )}
        {status !== 'none' && (
          <button type="button" className="btn btn-line" onClick={exportBackup} data-testid="button-export-keys"><Download className="size-5" />{t('Encrypted backup', 'Şifreli yedek', '加密备份')}</button>
        )}
        <label className="link inline-flex min-h-11 cursor-pointer items-center gap-2">
          <Upload className="size-4" aria-hidden="true" /> {t('Import .pqa-wallet.json', '.pqa-wallet.json içe aktar', '导入 .pqa-wallet.json')}
          <input type="file" accept="application/json,.json" className="sr-only" data-testid="input-import-keys"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) importBackup(f); e.target.value = ''; }} />
        </label>
        {status === 'unlocked' && <button type="button" className="link min-h-11" onClick={() => keystore.lock()} data-testid="button-lock">{t('Lock', 'Kilitle', '锁定')}</button>}
      </div>
    </div>
  );
}
