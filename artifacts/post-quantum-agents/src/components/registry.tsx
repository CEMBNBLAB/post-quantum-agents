// The BNB Post-Quantum Agent Registry. The server only lists what owners signed; this browser checks the
// signature itself and reads the contract's code and policy straight from BSC Testnet.
import { useEffect, useState } from 'react';
import { formatEther, keccak256 } from 'ethers';
import { Link } from 'wouter';
import { BadgeCheck, ShieldAlert } from 'lucide-react';
import { useListRegistry, type RegistryEntry } from '@workspace/api-client-react';
import { fromBase64 } from '@workspace/hub-protocol';
import { NO_AGENT, verifyRegistration } from '@workspace/hub-protocol/registry';
import { useLang } from '@/lib/i18n';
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
  const { t } = useLang();
  const [result, setResult] = useState<Check | 'failed' | null>(null);
  useEffect(() => {
    let current = true;
    check(entry).then((r) => current && setResult(r), () => current && setResult('failed'));
    return () => { current = false; };
  }, [entry]);

  const r = result && result !== 'failed' ? result : null;
  const wallet = entry.agentKeyHash === NO_AGENT;
  const verified = !!r?.signed && !!r.contract && r.ownerCurrent;
  const statuses = { active: t('Active', 'Etkin'), revoked: t('Revoked', 'İptal edildi'), expired: t('Expired', 'Süresi doldu'), none: t('Not found', 'Bulunamadı'), unknown: t('Unknown', 'Bilinmiyor') };
  const kinds = { wallet: t('Safe Wallet', 'Güvenli Cüzdan'), guard: t('Guard agent', 'Bekçi ajanı'), treasury: t('Treasury agent', 'Hazine ajanı') };
  const owner = keccak256(fromBase64(entry.publicKey));

  return (
    <li className="border-2 border-ink bg-card p-4" data-testid={`card-registry-${entry.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="display break-words text-2xl">{entry.name} <span className="text-base font-normal">· {kinds[entry.kind]}</span></h3>
        {r && <span className={`px-3 py-1 font-bold ${r.status === 'active' ? 'bg-teal text-paper' : 'bg-madder text-paper'}`} data-testid="status-registry">{statuses[r.status]}</span>}
      </div>
      <p className="mt-2 flex items-center gap-2 font-bold" data-testid="badge-registry">
        {!result ? t('Checking on chain…', 'Zincirde kontrol ediliyor…')
          : result === 'failed' ? t('Could not read the chain.', 'Zincir okunamadı.')
            : verified ? <><BadgeCheck className="size-5 text-teal" aria-hidden="true" />{t(`Verified on chain: ${r!.contract}`, `Zincirde doğrulandı: ${r!.contract}`)}</>
              : <><ShieldAlert className="size-5 text-madder" aria-hidden="true" />{!r!.signed ? t('Owner signature is invalid', 'Sahip imzası geçersiz') : !r!.contract ? t('Not a published contract', 'Yayımlanmış bir sözleşme değil') : t('The owner key has changed since listing', 'Kayıttan sonra sahip anahtarı değişmiş')}</>}
      </p>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div><dt className="text-muted-foreground">{wallet ? t('Owner key (ML-DSA-65)', 'Sahip anahtarı (ML-DSA-65)') : t('Agent key (ML-DSA-65)', 'Ajan anahtarı (ML-DSA-65)')}</dt><dd className="mono">{code(wallet ? owner : entry.agentKeyHash)}</dd></div>
        <div><dt className="text-muted-foreground">{t('Per payment', 'İşlem başı')}</dt><dd className="mono">{r?.perTx === undefined ? '…' : r.status === 'revoked' ? '—' : `${formatEther(r.perTx)} tBNB`}</dd></div>
        <div><dt className="text-muted-foreground">{t('Per 24 hours', '24 saatte')}</dt><dd className="mono">{r?.daily !== undefined ? (r.daily ? `${formatEther(r.daily)} tBNB` : t('no cap', 'tavan yok')) : '…'}</dd></div>
        <div><dt className="text-muted-foreground">{t('Expires', 'Bitiş')}</dt><dd>{wallet ? t('does not expire', 'süresiz') : r?.expiresAt ? new Date(r.expiresAt * 1000).toLocaleString() : '…'}</dd></div>
      </dl>
      <p className="mt-3 flex flex-wrap items-center gap-4 text-sm">
        <a className="link mono inline-flex min-h-11 items-center" href={`${TESTNET.explorer}/address/${entry.account}`} target="_blank" rel="noopener noreferrer">{short(entry.account)}</a>
        <Link href={`/verify?address=${entry.account}`} className="link inline-flex min-h-11 items-center font-bold" data-testid="link-registry-verify">{t('Verify on /verify', '/verify’da doğrula')}</Link>
      </p>
    </li>
  );
}

export function Registry() {
  const { t } = useLang();
  const list = useListRegistry();
  return (
    <div className="wrap py-10" data-testid="section-registry">
      <p className="max-w-[70ch]">{t('Wallets and agents their owners chose to list, each signed with ML-DSA-65. Your browser checks the signature, the contract code and the current policy on BSC Testnet. A listing is not an endorsement, the names are chosen by owners, and the contract is unaudited.', 'Sahiplerinin listelemeyi seçtiği, her biri ML-DSA-65 ile imzalanmış cüzdanlar ve ajanlar. İmzayı, sözleşme kodunu ve güncel kuralı tarayıcın BSC Testnet’ten kontrol eder. Listede olmak bir onay değildir, adları sahipleri seçer ve sözleşme denetlenmemiştir.')}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <Link href="/agent" className="btn btn-ink">{t('Deploy a PQ agent', 'PQ ajanı kur')}</Link>
        <button type="button" className="btn btn-line" onClick={() => void list.refetch()}>{t('Refresh', 'Yenile')}</button>
      </div>
      {list.isLoading ? <p role="status" className="mt-6">{t('Loading the registry…', 'Kayıt defteri yükleniyor…')}</p>
        : list.isError ? <p role="alert" className="mt-6 bg-madder p-4 font-semibold text-paper">{t('The registry did not load.', 'Kayıt defteri yüklenemedi.')}</p>
          : !list.data?.length ? <p className="mt-6 border-2 border-ink p-6 font-semibold" data-testid="status-registry-empty">{t('Nothing listed yet. Deploy an agent in Agent Studio and add it here.', 'Henüz kayıt yok. Ajan Stüdyosu’nda bir ajan kurup buraya ekle.')}</p>
            : <ul className="mt-6 space-y-4">{list.data.map((e) => <Entry key={`${e.id}-${e.issuedAt}`} entry={e} />)}</ul>}
    </div>
  );
}
