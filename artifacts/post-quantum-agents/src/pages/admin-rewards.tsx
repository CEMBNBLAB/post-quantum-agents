// The rewards list. The server decides who is an admin; this page only shows what it returns.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { hexlify, toUtf8Bytes } from 'ethers';
import { storedSafe } from '@/components/profile/pq-safe';
import { browserLocale, useLang, usePageMeta } from '@/lib/i18n';
import { downloadBlob } from '@/lib/download';
import { useKeys } from '@/lib/keys';
import { useWalletConnect } from '@/lib/wallet-connect';
import { validAddress } from '@/lib/wallet-discovery';
import { RegistryError, adminExport, adminList, adminSession, getNonce, pqProof, type Proof } from '@/lib/wallet-registry';

export default function AdminRewardsPage() {
  const { t, lang } = useLang();
  const { unlock } = useKeys();
  const { address, walletKind, provider, openConnectModal } = useWalletConnect();
  const [session, setSession] = useState<{ token: string; address: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [type, setType] = useState('all');
  const [verified, setVerified] = useState('all');
  const [amount, setAmount] = useState('0.01');
  usePageMeta(t('Rewards List | Post-Quantum Agents', 'Ödül Listesi | Post-Quantum Agents', '奖励列表 | Post-Quantum Agents'), t('Admin only.', 'Yalnızca yönetici.', '仅限管理员。'));
  // The session belongs to the wallet that signed for it.
  const token = session && session.address === address ? session.token : null;
  const list = useQuery({ queryKey: ['admin-list', token], queryFn: () => adminList(token!), enabled: !!token, retry: false, gcTime: 0 });

  const fail = (e: unknown) => {
    const code = e instanceof RegistryError ? e.message : '';
    setError(code === 'not_admin' ? t('This wallet is not an admin.', 'Bu cüzdan yönetici değil.', '此钱包不是管理员钱包。') : code === 'rate_limited' ? t('Too many attempts. Wait a minute.', 'Çok fazla deneme. Bir dakika bekle.', '尝试次数过多。请等待一分钟。') : t('That did not work. Sign in again.', 'İşlem olmadı. Yeniden giriş yap.', '操作未成功。请重新登录。'));
  };
  const signIn = async () => {
    if (!address) return openConnectModal();
    setBusy(true);
    setError(null);
    try {
      const { nonce, message } = await getNonce(address, 'admin');
      let proof: Proof;
      if (walletKind === 'evm') proof = { signature: (await provider!.request({ method: 'personal_sign', params: [hexlify(toUtf8Bytes(message)), address] })) as string };
      else {
        if (!(await unlock())) return;
        const record = storedSafe();
        if (!record || validAddress(record.address) !== address) return setError(t('This connection cannot sign a message. Use the admin wallet in a standard wallet.', 'Bu bağlantı mesaj imzalayamıyor. Yönetici cüzdanını standart bir cüzdanda kullan.', '此连接无法签署消息。请在标准钱包中使用管理员钱包。'));
        proof = pqProof(record.seed, message);
      }
      setSession({ token: (await adminSession(address, nonce, proof)).token, address });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const save = async (query: string) => {
    try {
      const file = await adminExport(token!, query);
      downloadBlob(file.blob, file.name);
    } catch (e) {
      fail(e);
    }
  };

  const data = token ? list.data : undefined;
  const rows = data?.rows.filter((r) => r.address.includes(search.trim().toLowerCase()) && (type === 'all' || r.walletType === type) && (verified === 'all' || String(r.verified) === verified));

  return (
    <div className="wrap space-y-5 py-8">
      <h1 className="display text-3xl sm:text-5xl">{t('Rewards List', 'Ödül Listesi', '奖励列表')}</h1>
      {!data && (
        <div className="space-y-3 border-2 border-ink p-5">
          <p>{t('Admin only. Connect the admin wallet and sign a one-time message.', 'Yalnızca yönetici. Yönetici cüzdanını bağla ve tek seferlik mesajı imzala.', '仅限管理员。连接管理员钱包并签署一次性消息。')}</p>
          <button type="button" className="btn btn-ink" disabled={busy} onClick={signIn} data-testid="button-admin-sign">{address ? t('Sign as admin', 'Yönetici olarak imzala', '以管理员身份签名') : t('Connect Wallet', 'Cüzdan Bağla', '连接钱包')}</button>
        </div>
      )}
      {error && <p role="alert" className="bg-madder p-3 font-semibold text-paper" data-testid="status-admin-error">{error}</p>}
      {list.isError && token && <p role="alert" className="bg-madder p-3 font-semibold text-paper">{t('The list could not be read.', 'Liste okunamadı.', '无法读取列表。')}</p>}
      {data && (
        <>
          <dl className="grid gap-px border-2 border-ink bg-ink sm:grid-cols-4" data-testid="strip-admin">
            {([[t('Verified adopters', 'Doğrulanmış', '已验证的使用者'), data.stats.totalVerified], [t('Extension', 'Eklenti', '浏览器扩展'), data.stats.extension], [t('Web wallet', 'Web cüzdanı', '网页钱包'), data.stats.web], [t('Active in 7 days', 'Son 7 günde aktif', '过去 7 天内活跃'), data.stats.activeLast7Days]] as const).map(([k, v]) => <div key={k} className="bg-rose p-4"><dt className="text-sm font-bold">{k}</dt><dd className="mono text-2xl font-bold">{v}</dd></div>)}
          </dl>
          <p className="text-xs">{t('Extension or web is what the visitor’s browser reported.', 'Eklenti/web ayrımı ziyaretçinin tarayıcısının bildirdiğidir.', '浏览器扩展或网页端信息来自访客浏览器的报告。')}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-sm font-bold">{t('Search address', 'Adres ara', '搜索地址')}<input className="field mono mt-1" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
            <label className="text-sm font-bold">{t('Wallet type', 'Cüzdan türü', '钱包类型')}<select className="field mt-1" value={type} onChange={(e) => setType(e.target.value)}><option value="all">{t('All', 'Tümü', '全部')}</option><option value="pq-extension">pq-extension</option><option value="pq-web">pq-web</option></select></label>
            <label className="text-sm font-bold">{t('Verified', 'Doğrulanmış', '已验证')}<select className="field mt-1" value={verified} onChange={(e) => setVerified(e.target.value)}><option value="all">{t('All', 'Tümü', '全部')}</option><option value="true">{t('Yes', 'Evet', '是')}</option><option value="false">{t('No', 'Hayır', '否')}</option></select></label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <button type="button" className="btn btn-line" onClick={() => void save('format=csv')}>{t('Export CSV', 'Export CSV', '导出 CSV')}</button>
            <button type="button" className="btn btn-line" onClick={() => void save('format=json')}>{t('Export JSON', 'Export JSON', '导出 JSON')}</button>
            <label className="text-sm font-bold">{t('Amount per user', 'Kişi başı miktar', '每位用户的金额')}<input className="field mono mt-1 !w-32" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
            <button type="button" className="btn btn-ink" disabled={!/^\d{1,9}(\.\d{1,18})?$/.test(amount) || !/[1-9]/.test(amount)} onClick={() => void save(`format=disperse&amount=${amount}`)}>{t('Disperse CSV', 'Disperse CSV', '分发 CSV')}</button>
          </div>
          <p className="text-xs">{t('Every entry proved a PQ Safe Wallet account with its ML-DSA-65 key. The disperse file lists the verified ones.', 'Her kayıt bir PQ Safe Wallet hesabını ML-DSA-65 anahtarıyla kanıtlamıştır. Disperse dosyası doğrulananları içerir.', '每条记录都通过 ML-DSA-65 密钥证明了一个 PQ Safe Wallet 账户。分发文件列出了已验证的账户。')}</p>
          <div className="overflow-x-auto border-2 border-ink">
            <table className="w-full min-w-[46rem] text-left text-sm">
              <thead className="bg-rose"><tr>{['#', t('Address', 'Adres', '地址'), t('Type', 'Tür', '类型'), t('Proof', 'Kanıt', '证明'), t('Check-ins', 'Giriş', '签到次数'), t('Last seen', 'Son görülme', '最后出现时间')].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
              <tbody>
                {rows!.map((r) => <tr key={r.address} className="border-t border-ink/30"><td className="p-2 mono">{r.adopterNumber}</td><td className="p-2 mono">{r.address}</td><td className="p-2">{r.walletType}</td><td className="p-2">{r.verified ? 'ML-DSA-65' : t('unverified', 'doğrulanmadı', '未验证')}</td><td className="p-2 mono">{r.connectCount}</td><td className="p-2">{new Date(r.lastSeenAt).toLocaleString(browserLocale(lang))}</td></tr>)}
                {!rows!.length && <tr><td colSpan={6} className="p-4 text-center">{t('No entries.', 'Kayıt yok.', '没有记录。')}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
