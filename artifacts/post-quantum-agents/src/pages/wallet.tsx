// PQ Safe Wallet: check a classical wallet, then move into a post-quantum one on BSC Testnet.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatEther, getAddress, isAddress } from 'ethers';
import { toBase64 } from '@workspace/hub-protocol';
import { Block } from '@/components/mua-shared';
import { CreateSafe } from '@/components/safe/create';
import { RelayerBalance } from '@/components/relayer-balance';
import { ExtensionCard } from '@/components/extension-card';
import { QuickStart } from '@/components/quick-start';
import { Dashboard } from '@/components/safe/dashboard';
import { GuardianDesk } from '@/components/safe/guardian';
import { ShieldCheckCard } from '@/components/safe/shield-check';
import { ProtectionStatus } from '@/components/safe/status';
import { useLang, usePageMeta } from '@/lib/i18n';
import { KeysPanel, keystore, useKeys } from '@/lib/keys';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';
import { deploySafe, hashOfKey, parseSafe, readSafe, safeKeys, type SafeRecord } from '@/lib/onchain/safe';
import { testnetSigner } from '@/lib/onchain/signer';
import { code, useExplain } from '@/lib/safe-ui';

const reader = testnetProvider();

function load(): SafeRecord | null {
  try {
    const json = keystore.get('safe');
    return json ? parseSafe(json) : null;
  } catch {
    return null;
  }
}
const save = (record: SafeRecord | null) => keystore.set('safe', record ? JSON.stringify(record) : null);

export default function WalletPage() {
  const { t } = useLang();
  usePageMeta(
    t('BNB is Safe Now: Post-Quantum Safe Wallet for BNB Chain', 'BNB is Safe Now: BNB Chain için Post-Quantum Güvenli Cüzdan'),
    t('Check your wallet’s quantum exposure and create an ML-DSA-65 safe wallet on BSC Testnet. Unaudited, testnet only.', 'Cüzdanının kuantum riskini kontrol et ve BSC Testnet’te ML-DSA-65 güvenli cüzdan oluştur. Denetlenmedi, yalnızca testnet.'),
  );
  const { version, status, legacy, unlock } = useKeys();
  const explain = useExplain();
  const record = useMemo(load, [version]);
  const hidden = status === 'locked' || (status === 'none' && legacy);
  const [state, setState] = useState<Awaited<ReturnType<typeof readSafe>> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attach, setAttach] = useState('');
  // A recovered wallet the user has been shown but not yet confirmed.
  const [found, setFound] = useState<{ address: string; balance: bigint } | null>(null);
  const [sure, setSure] = useState(false);
  const walletSection = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => {
    if (!record?.address) return setState(null);
    try {
      setState(await readSafe(reader, record.address));
    } catch {
      // The next poll tries again; keep what is on screen.
    }
  }, [record?.address]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 10_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(false);
    }
  };

  const deploy = (draft: SafeRecord) => run(async () => {
    let next = draft;
    if (!next.deployTx) {
      next = { ...next, deployTx: await deploySafe(await testnetSigner(), next) };
      await save(next);
    }
    try {
      const deployed = await confirm(reader, next.deployTx!);
      if (deployed) await save({ ...next, address: getAddress(deployed) });
    } catch (e) {
      // A reverted deployment returns the funds; allow another try with the same keys.
      if ((await reader.getTransactionReceipt(next.deployTx!))?.status === 0) await save({ ...next, deployTx: undefined });
      throw e;
    }
  });

  const create = async (draft: SafeRecord | { recoverySeed: string }) => {
    if (load()) return; // unlocking revealed a wallet that already exists
    const next: SafeRecord = 'recoverySeed' in draft
      ? { v: 1, seed: draft.recoverySeed, limit: '0', periodLimit: '0', delay: 0, guardianKeyHash: '', funding: '0' }
      : draft;
    await save(next);
    if (!('recoverySeed' in draft)) await deploy(next);
  };

  const recovering = !!record && !record.address && record.funding === '0';

  // Anyone can deploy a wallet that names your new public key, so a matching key does not prove the
  // wallet is yours. It is saved only after the user has seen the address and balance and confirmed.
  const readRecovered = async (address: string) => {
    const wallet = await readSafe(reader, address);
    if (!wallet.genuine || wallet.keyHash !== hashOfKey(safeKeys(record!.seed).publicKey)) {
      setError(t('That wallet does not use your new key yet. Wait for the guardian’s request and the waiting period.', 'O cüzdan henüz yeni anahtarını kullanmıyor. Vasinin isteğini ve bekleme süresini bekle.'));
      return null;
    }
    return { address: getAddress(address), balance: wallet.balance };
  };

  const reviewWallet = () => run(async () => {
    setFound(null);
    setSure(false);
    if (!isAddress(attach.trim())) return setError(t('Enter the wallet contract address.', 'Cüzdan sözleşme adresini gir.'));
    setFound(await readRecovered(attach.trim()));
  });

  const attachWallet = () => run(async () => {
    if (!found || !sure) return;
    const current = await readRecovered(found.address);
    if (!current) return setFound(null);
    await save({ ...record!, address: current.address });
    setFound(null);
  });

  const completeRecovery = () => run(async () => {
    const { relaySimple } = await import('@/lib/onchain/safe');
    await confirm(reader, await relaySimple(await testnetSigner(), getAddress(attach.trim()), 'executeRotate'));
  });

  const forget = () => {
    if (!window.confirm(t('Remove this wallet from this browser? Without the backup file its funds cannot be moved.', 'Bu cüzdan bu tarayıcıdan silinsin mi? Yedek dosyası olmadan içindeki para taşınamaz.'))) return;
    void save(null);
    setState(null);
  };

  const toWallet = async () => {
    walletSection.current?.scrollIntoView({ behavior: 'smooth' });
    if (hidden) await unlock();
  };

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap grid gap-8 py-10 lg:grid-cols-[1fr_1.1fr] lg:items-center lg:py-14">
          <div>
            <h1 className="display text-5xl sm:text-7xl" data-testid="text-safe-title">BNB is Safe Now</h1>
            <p className="mt-4 text-xl font-bold">{t('Post-Quantum Safe Wallet for BNB Chain', 'BNB Chain için Post-Quantum Güvenli Cüzdan')}</p>
            <p className="mt-3 max-w-[48ch] leading-relaxed">{t('A wallet that spends only with a post-quantum signature, with limits and recovery built in. It runs on BSC Testnet today.', 'Yalnızca post-quantum imzayla harcayan, limitleri ve kurtarması içinde bir cüzdan. Bugün BSC Testnet’te çalışıyor.')}</p>
          </div>
          <ProtectionStatus />
        </div>
      </div>

      <QuickStart />
      <div className="wrap max-w-[60rem] py-6">
        <RelayerBalance className="mb-4" />
        <Block title={t('1 · Quantum Shield Check', '1 · Kuantum Kalkanı Kontrolü')}>
          <ShieldCheckCard onMigrate={() => void toWallet()} hasWallet={!!record?.address} />
        </Block>

        <div ref={walletSection} className="scroll-mt-24">
          <Block title={t('2 · Your PQ Safe Wallet', '2 · PQ Safe Wallet’ın')}>
            <KeysPanel className="mb-6" />
            {error && <p role="alert" className="mb-4 bg-madder p-4 font-semibold text-paper" data-testid="status-safe-error">{error}</p>}
            {busy && <p role="status" className="mb-4 bg-saffron p-4 font-semibold" data-testid="status-safe-busy">{t('Working. Confirm in your wallet if asked, then wait for the chain.', 'İşleniyor. İstenirse cüzdanında onayla, sonra zinciri bekle.')}</p>}
            {hidden ? <p>{t('Unlock your keys to see your wallet.', 'Cüzdanını görmek için anahtarlarının kilidini aç.')}</p>
              : !record ? <CreateSafe busy={busy} onCreate={create} />
                : recovering ? (
                  <div className="space-y-4" data-testid="card-recovery">
                    <p className="max-w-[60ch]">{t(`Your new key ${code(hashOfKey(safeKeys(record.seed).publicKey))} is ready. Back it up, send the public key to your guardian, then come back after the waiting period.`, `Yeni anahtarın ${code(hashOfKey(safeKeys(record.seed).publicKey))} hazır. Yedekle, açık anahtarı vasine gönder, bekleme süresinden sonra geri dön.`)}</p>
                    <button type="button" className="btn btn-line" onClick={() => void navigator.clipboard.writeText(toBase64(safeKeys(record.seed).publicKey))} data-testid="button-copy-new-key">{t('Copy my new public key', 'Yeni açık anahtarımı kopyala')}</button>
                    <label className="block font-bold">{t('Lost wallet’s address', 'Kurtarılacak cüzdanın adresi')}<input className="field mono mt-1 !text-sm" placeholder="0x…" value={attach} onChange={(e) => { setAttach(e.target.value); setFound(null); setSure(false); }} data-testid="input-attach" /></label>
                    <div className="flex flex-wrap gap-3">
                      <button type="button" className="btn btn-ink" disabled={busy} onClick={reviewWallet} data-testid="button-attach">{t('Check the recovered wallet', 'Kurtarılan cüzdanı kontrol et')}</button>
                      <button type="button" className="btn btn-line" disabled={busy || !isAddress(attach.trim())} onClick={completeRecovery} data-testid="button-complete-recovery">{t('Waiting period over: complete it', 'Süre doldu: tamamla')}</button>
                      <button type="button" className="link min-h-11" onClick={forget}>{t('Cancel recovery', 'Kurtarmadan vazgeç')}</button>
                    </div>
                    {found && (
                      <div className="space-y-3 border-2 border-ink bg-saffron p-4" data-testid="card-confirm-attach">
                        <p className="display text-xl">{t('Is this your original wallet?', 'Bu senin asıl cüzdanın mı?')}</p>
                        <dl className="space-y-2">
                          <div><dt className="font-bold">{t('Contract address', 'Sözleşme adresi')}</dt><dd className="mono break-all text-sm" data-testid="text-attach-address">{found.address}</dd></div>
                          <div><dt className="font-bold">{t('Balance on BSC Testnet', 'BSC Testnet bakiyesi')}</dt><dd className="mono" data-testid="text-attach-balance">{formatEther(found.balance)} tBNB</dd></div>
                        </dl>
                        <p className="font-semibold">{t('Warning: anyone can create a wallet that uses your public key. Compare every character of this address with your own record of your original PQ Safe Wallet. Never accept an address someone else sent you: money you put into their wallet may be lost.', 'Uyarı: açık anahtarını kullanan bir cüzdanı herkes oluşturabilir. Bu adresi, asıl PQ Safe Wallet adresine dair kendi kaydınla karakter karakter karşılaştır. Başkasının gönderdiği adresi asla kabul etme: onun cüzdanına koyduğun para kaybolabilir.')}</p>
                        <label className="flex min-h-11 items-start gap-2 font-bold"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="checkbox-confirm-attach" />{t('I checked: this is exactly my original wallet address.', 'Kontrol ettim: bu tam olarak benim asıl cüzdan adresim.')}</label>
                        <div className="flex flex-wrap gap-3">
                          <button type="button" className="btn btn-ink" disabled={busy || !sure} onClick={attachWallet} data-testid="button-confirm-attach">{t('Use this wallet', 'Bu cüzdanı kullan')}</button>
                          <button type="button" className="btn btn-line" onClick={() => setFound(null)} data-testid="button-cancel-attach">{t('Not mine', 'Benim değil')}</button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : !record.address ? (
                  <div>
                    <p>{t('Your keys are saved. The contract is not confirmed yet.', 'Anahtarların kayıtlı. Sözleşme henüz onaylanmadı.')}</p>
                    <button type="button" className="btn btn-ink mt-3" disabled={busy} onClick={() => deploy(record)} data-testid="button-safe-resume">{record.deployTx ? t('Check the deployment', 'Kurulumu kontrol et') : t('Deploy the contract', 'Sözleşmeyi kur')}</button>
                    <button type="button" className="link ml-4 min-h-11" onClick={forget}>{t('Start over', 'Baştan başla')}</button>
                  </div>
                ) : !state ? <p role="status">{t('Reading your wallet from BSC Testnet…', 'Cüzdan BSC Testnet’ten okunuyor…')}</p>
                  : !state.genuine ? <p role="alert" className="bg-madder p-4 font-semibold text-paper">{t('The contract at this address is not the published PQ Safe Wallet. Send nothing to it.', 'Bu adresteki sözleşme yayımlanan PQ Safe Wallet değil. Hiçbir şey gönderme.')}</p>
                    : <Dashboard key={record.address} record={record} state={state} busy={busy} run={run} refresh={refresh} onForget={forget} />}
            {!hidden && !record?.address && <p className="mt-4 text-sm"><a className="link" href={TESTNET.faucet} target="_blank" rel="noopener noreferrer">{t('Get free test BNB', 'Ücretsiz test BNB’si al')}</a></p>}
          </Block>
        </div>

        <Block title={t('3 · Guardian and recovery', '3 · Vasi ve kurtarma')}>
          <GuardianDesk own={record?.address ? record : null} />
        </Block>
        <div className="mt-8"><ExtensionCard /></div>
      </div>
    </>
  );
}
