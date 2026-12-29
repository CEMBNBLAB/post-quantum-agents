import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { localeFor, useLang } from '@/lib/i18n';
import { downloadBackup, storedWallet, type EncryptedWallet, type UnlockedWallet } from '@/lib/wallet';

interface HubValue {
  /** Unlocked keys. Held in memory only, so a reload locks the wallet. */
  wallet: UnlockedWallet | null;
  stored: EncryptedWallet | null;
  /** True after a wallet is created, until its backup has been downloaded. */
  backupDue: boolean;
  openWallet: (wallet: UnlockedWallet, isNew?: boolean) => void;
  lock: () => void;
  backup: () => void;
}

const HubContext = createContext<HubValue | null>(null);

export function HubProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<UnlockedWallet | null>(null);
  const [stored, setStored] = useState<EncryptedWallet | null>(storedWallet);
  const [backupDue, setBackupDue] = useState(false);

  const openWallet = useCallback((next: UnlockedWallet, isNew?: boolean) => {
    setWallet(next);
    setStored(storedWallet());
    // Unlocking the same wallet again leaves an outstanding backup reminder in place.
    if (isNew !== undefined) setBackupDue(isNew);
  }, []);
  const lock = useCallback(() => setWallet(null), []);
  const backup = useCallback(() => {
    downloadBackup();
    setBackupDue(false);
  }, []);

  const value = useMemo(
    () => ({ wallet, stored, backupDue, openWallet, lock, backup }),
    [wallet, stored, backupDue, openWallet, lock, backup],
  );
  return <HubContext.Provider value={value}>{children}</HubContext.Provider>;
}

export function useHub(): HubValue {
  const value = useContext(HubContext);
  if (!value) throw new Error('useHub must be used inside HubProvider');
  return value;
}

/** The short code the API sends with an error, if there is one. */
export function errorCode(error: unknown): string | null {
  const data = (error as { data?: { error?: unknown } | null } | null)?.data;
  return typeof data?.error === 'string' ? data.error : null;
}

export function useErrorText(): (error: unknown) => string {
  const { t } = useLang();
  return (error) => {
    switch (errorCode(error)) {
      case 'not_signed_in': return t('Your session has ended. Sign in again.', 'Oturumun sona erdi. Yeniden giriş yap.', '会话已结束，请重新登录。');
      case 'username_taken': return t('That username is taken. Choose another.', 'Bu kullanıcı adı alınmış. Başka bir ad seç.', '该用户名已被占用，请选择其他用户名。');
      case 'slug_taken': return t('That short name is taken. Choose another.', 'Bu kısa ad alınmış. Başka bir ad seç.', '该简称已被占用，请选择其他简称。');
      case 'version_exists': return t('This project already has that version. Use a new version number.', 'Bu projede o sürüm zaten var. Yeni bir sürüm numarası kullan.', '此项目已存在该版本，请使用新的版本号。');
      case 'quota_exceeded': return t('You have reached a Hub limit for projects, uploads or storage. Try again later, or delete a project you no longer need.', "Hub'ın proje, yükleme veya depolama sınırına ulaştın. Daha sonra dene ya da ihtiyacın olmayan bir projeyi sil.", '你已达到 Hub 的项目、上传或存储限额。请稍后重试，或删除不再需要的项目。');
      case 'bad_signature': return t('The Hub could not confirm the signature. Try again.', 'Hub imzayı doğrulayamadı. Yeniden dene.', 'Hub 无法确认签名，请重试。');
      case 'hash_mismatch': return t('The uploaded file did not match the one you signed, so it was discarded. Try again.', 'Yüklenen dosya imzaladığın dosyayla eşleşmedi ve silindi. Yeniden dene.', '上传的文件与您签名的文件不匹配，已丢弃。请重试。');
      case 'challenge_expired': return t('The sign-in request expired. Try again.', 'Giriş isteğinin süresi doldu. Yeniden dene.', '登录请求已过期。请重试。');
      case 'invalid_repo_url': return t('The repository link must start with https://', 'Depo bağlantısı https:// ile başlamalı', '仓库链接必须以 https:// 开头');
      case 'forbidden': return t('This account is not allowed to do that.', 'Bu hesabın bunu yapma izni yok.', '此账户无权执行此操作。');
      case 'not_found': return t('This project no longer exists.', 'Bu proje artık yok.', '此项目已不存在。');
      default: return t('That did not work. Check your connection and try again.', 'İşlem tamamlanamadı. Bağlantını kontrol edip yeniden dene.', '操作未成功。请检查网络连接并重试。');
    }
  };
}

export const shortAddress = (address: string) => `${address.slice(0, 8)}…${address.slice(-8)}`;

/** Lets the browser paint before a long synchronous calculation. */
export const nextPaint = () => new Promise<void>((resolve) => { setTimeout(resolve, 40); });

export function useFormat() {
  const { lang } = useLang();
  const locale = localeFor(lang, 'en-GB');
  return {
    date: (iso: string) => new Date(iso).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' }),
    size: (bytes: number) => {
      if (bytes < 1024) return `${bytes} B`;
      const [value, unit] = bytes < 1024 * 1024 ? [bytes / 1024, 'KB'] : [bytes / (1024 * 1024), 'MB'];
      return `${value.toLocaleString(locale, { maximumFractionDigits: 1 })} ${unit}`;
    },
  };
}
