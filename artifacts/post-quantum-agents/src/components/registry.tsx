// The BNB Post-Quantum Agent Registry. The server only lists what owners signed; this browser checks the
// signature itself and reads the contract's code and policy straight from BSC Testnet.
import { useEffect, useState } from 'react';
import { formatEther, keccak256 } from 'ethers';
import { Link } from 'wouter';
import { BadgeCheck, ShieldAlert } from 'lucide-react';
import { useListRegistry, type RegistryEntry } from '@workspace/api-client-react';
import { fromBase64 } from '@workspace/hub-protocol';
import { NO_AGENT, verifyRegistration } from '@workspace/hub-protocol/registry';
import { browserLocale, useLang } from '@/lib/i18n';
import { TESTNET, testnetProvider } from '@/lib/onchain/account';
import { identify } from '@/lib/onchain/published';
import { readSafe } from '@/lib/onchain/safe';
import { readSession, statusOf, type Session, type SessionStatus } from '@/lib/onchain/session';
import { code, short } from '@/lib/safe-ui';

const reader = testnetProvider();

interface Check {
  signed: boolean;
  contract: string | null;
  ownerCurrent: boolean;
  status: SessionStatus | 'unknown';
  perTx?: bigint;
  daily?: bigint;
  expiresAt?: number;
}

async function check(e: RegistryEntry): Promise<Check> {
  const publicKey = fromBase64(e.publicKey);
  const signed = verifyRegistration(publicKey, fromBase64(e.signature), { account: e.account, agentKeyHash: e.agentKeyHash, kind: e.kind, name: e.name, issuedAt: e.issuedAt });
  const found = await identify(await reader.getCode(e.account));
  if (found?.kind !== 'account') return { signed, contract: null, ownerCurrent: false, status: 'unknown' };
  const wallet = await readSafe(reader, e.account);
  const ownerCurrent = wallet.genuine && wallet.keyHash === keccak256(publicKey);
  if (e.agentKeyHash === NO_AGENT) {
    return wallet.genuine
      ? { signed, contract: found.name, ownerCurrent, status: 'active', perTx: wallet.limit, daily: wallet.periodLimit }
      : { signed, contract: found.name, ownerCurrent: false, status: 'unknown' };
  }
  if (found.version < 4) return { signed, contract: found.name, ownerCurrent, status: 'unknown' };
  const [session, block] = await Promise.all([readSession(reader, e.account, e.agentKeyHash), reader.getBlock('latest')]);
  const s: Session = session;
  return { signed, contract: found.name, ownerCurrent, status: statusOf(s, block!.timestamp), perTx: s.perTx, daily: s.daily, expiresAt: s.expiresAt };
}

function Entry({ entry }: { entry: RegistryEntry }) {
  const { t, lang } = useLang();
  const [result, setResult] = useState<Check | 'failed' | null>(null);
  useEffect(() => {
    let current = true;
    check(entry).then((r) => current && setResult(r), () => current && setResult('failed'));
    return () => { current = false; };
  }, [entry]);

  const r = result && result !== 'failed' ? result : null;
  const wallet = entry.agentKeyHash === NO_AGENT;
  const verified = !!r?.signed && !!r.contract && r.ownerCurrent;
  const statuses = { active: t('Active', 'Etkin', '有效'), revoked: t('Revoked', 'İptal edildi', '已撤销'), expired: t('Expired', 'Süresi doldu', '已过期'), none: t('Not found', 'Bulunamadı', '未找到'), unknown: t('Unknown', 'Bilinmiyor', '未知') };
  const kinds = { wallet: t('PQ Safe Wallet', 'PQ Safe Wallet', 'PQ Safe Wallet'), guard: t('Guard agent', 'Bekçi ajanı', '守护代理'), treasury: t('Treasury agent', 'Hazine ajanı', '金库代理') };
  const owner = keccak256(fromBase64(entry.publicKey));

  return (
    <li className="border-2 border-ink bg-card p-4" data-testid={`card-registry-${entry.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="display break-words text-2xl">{entry.name} <span className="text-base font-normal">· {kinds[entry.kind]}</span></h3>
        {r && <span className={`px-3 py-1 font-bold ${r.status === 'active' ? 'bg-teal text-paper' : 'bg-madder text-paper'}`} data-testid="status-registry">{statuses[r.status]}</span>}
      </div>
      <p className="mt-2 flex items-center gap-2 font-bold" data-testid="badge-registry">
        {!result ? t('Checking on chain…', 'Zincirde kontrol ediliyor…', '正在链上检查…')
          : result === 'failed' ? t('Could not read the chain.', 'Zincir okunamadı.', '无法读取区块链。')
            : verified ? <><BadgeCheck className="size-5 text-teal" aria-hidden="true" />{t(`Verified on chain: ${r!.contract}`, `Zincirde doğrulandı: ${r!.contract}`, `已在链上验证：${r!.contract}`)}</>
              : <><ShieldAlert className="size-5 text-madder" aria-hidden="true" />{!r!.signed ? t('Owner signature is invalid', 'Sahip imzası geçersiz', '所有者签名无效') : !r!.contract ? t('Not a published contract', 'Yayımlanmış bir sözleşme değil', '不是已发布的合约') : t('The owner key has changed since listing', 'Kayıttan sonra sahip anahtarı değişmiş', '列出后所有者密钥已更改')}</>}
      </p>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div><dt className="text-muted-foreground">{wallet ? t('Owner key (ML-DSA-65)', 'Sahip anahtarı (ML-DSA-65)', '所有者密钥（ML-DSA-65）') : t('Agent key (ML-DSA-65)', 'Ajan anahtarı (ML-DSA-65)', '代理密钥（ML-DSA-65）')}</dt><dd className="mono">{code(wallet ? owner : entry.agentKeyHash)}</dd></div>
        <div><dt className="text-muted-foreground">{t('Per payment', 'İşlem başı', '单笔限额')}</dt><dd className="mono">{r?.perTx === undefined ? '…' : r.status === 'revoked' ? '—' : `${formatEther(r.perTx)} tBNB`}</dd></div>
        <div><dt className="text-muted-foreground">{t('Per 24 hours', '24 saatte', '每 24 小时')}</dt><dd className="mono">{r?.daily !== undefined ? (r.daily ? `${formatEther(r.daily)} tBNB` : t('no cap', 'tavan yok', '无上限')) : '…'}</dd></div>
        <div><dt className="text-muted-foreground">{t('Expires', 'Bitiş', '到期时间')}</dt><dd>{wallet ? t('does not expire', 'süresiz', '永不过期') : r?.expiresAt ? new Date(r.expiresAt * 1000).toLocaleString(browserLocale(lang)) : '…'}</dd></div>
      </dl>
      <p className="mt-3 flex flex-wrap items-center gap-4 text-sm">
        <a className="link mono inline-flex min-h-11 items-center" href={`${TESTNET.explorer}/address/${entry.account}`} target="_blank" rel="noopener noreferrer">{short(entry.account)}</a>
        <Link href={`/verify?address=${entry.account}`} className="link inline-flex min-h-11 items-center font-bold" data-testid="link-registry-verify">{t('Verify on /verify', '/verify’da doğrula', '在 /verify 验证')}</Link>
      </p>
    </li>
  );
}

export function Registry() {
  const { t } = useLang();
  const list = useListRegistry();
  return (
    <div className="wrap py-10" data-testid="section-registry">
      <p className="max-w-[70ch]">{t('Wallets and agents their owners chose to list, each signed with ML-DSA-65. Your browser checks the signature, the contract code and the current policy on BSC Testnet. A listing is not an endorsement, the names are chosen by owners, and the contract is unaudited.', 'Sahiplerinin listelemeyi seçtiği, her biri ML-DSA-65 ile imzalanmış cüzdanlar ve ajanlar. İmzayı, sözleşme kodunu ve güncel kuralı tarayıcın BSC Testnet’ten kontrol eder. Listede olmak bir onay değildir, adları sahipleri seçer ve sözleşme denetlenmemiştir.', '所有者选择列出的钱包和代理，均使用 ML-DSA-65 签名。你的浏览器会在 BSC 测试网上检查签名、合约代码和当前策略。列入名单不代表认可；名称由所有者选择，且合约未经审计。')}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link href="/agent" className="btn btn-ink">{t('Deploy a PQ agent', 'PQ ajanı kur', '部署 PQ 代理')}</Link>
        <button type="button" className="btn btn-line" onClick={() => void list.refetch()}>{t('Refresh', 'Yenile', '刷新')}</button>
      </div>
      {list.isLoading ? <p role="status" className="mt-6">{t('Loading the registry…', 'Kayıt defteri yükleniyor…', '正在加载注册表…')}</p>
        : list.isError ? <p role="alert" className="mt-6 bg-madder p-4 font-semibold text-paper">{t('The registry did not load.', 'Kayıt defteri yüklenemedi.', '注册表加载失败。')}</p>
          : !list.data?.length ? <p className="mt-6 border-2 border-ink p-6 font-semibold" data-testid="status-registry-empty">{t('Nothing listed yet. Deploy an agent in Agent Studio and add it here.', 'Henüz kayıt yok. Agent Studio’da bir ajan kurup buraya ekle.', '尚无列出内容。在 Agent Studio 中部署代理，然后将其添加到这里。')}{' '}<Link href="/agent" className="link" data-testid="link-registry-create">{t('Create your first agent', 'İlk ajanını oluştur', '创建你的第一个代理')}</Link></p>
            : <ul className="mt-6 space-y-4">{list.data.map((e) => <Entry key={`${e.id}-${e.issuedAt}`} entry={e} />)}</ul>}
    </div>
  );
}
