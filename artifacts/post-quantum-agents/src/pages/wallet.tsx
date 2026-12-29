// PQ Safe Wallet: check a classical wallet, then move into a post-quantum one on BSC Testnet.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatEther, getAddress, isAddress } from 'ethers';
import { toBase64 } from '@workspace/hub-protocol';
import { Link } from 'wouter';
import { ArrowRight } from 'lucide-react';
import { Disclosure } from '@/components/disclosure';
import { Block } from '@/components/mua-shared';
import { CreateSafe } from '@/components/safe/create';
import { RelayerBalance } from '@/components/relayer-balance';
import { ExtensionCard } from '@/components/extension-card';
import { QuickStart } from '@/components/quick-start';
import { Dashboard } from '@/components/safe/dashboard';
import { GuardianDesk } from '@/components/safe/guardian';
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
    t('PQ Safe Wallet on BNB Testnet | Post-Quantum Agents', 'BNB Testnet’te PQ Safe Wallet | Post-Quantum Agents', 'BNB 测试网上的 PQ Safe Wallet | Post-Quantum Agents'),
    t('Create a post-quantum wallet with spending limits and recovery on the BNB test network. Free test funds, unaudited.', 'BNB test ağında harcama limitli ve kurtarmalı bir post-quantum cüzdan oluştur. Ücretsiz test fonları, denetlenmedi.', '在 BNB 测试网上创建后量子钱包，内置支出限额和恢复功能。提供免费测试资产，未经审计。'),
  );
  const { version, status, legacy } = useKeys();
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
      setError(t('That wallet does not use your new key yet. Wait for the guardian’s request and the waiting period.', 'O cüzdan henüz yeni anahtarını kullanmıyor. Vasinin isteğini ve bekleme süresini bekle.', '该钱包尚未使用你的新密钥。请等待守护人的请求和等待期结束。'));
      return null;
    }
    return { address: getAddress(address), balance: wallet.balance };
  };

  const reviewWallet = () => run(async () => {
    setFound(null);
    setSure(false);
    if (!isAddress(attach.trim())) return setError(t('Enter the wallet contract address.', 'Cüzdan sözleşme adresini gir.', '请输入钱包合约地址。'));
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
    if (!window.confirm(t('Remove this wallet from this browser? Without the backup file its funds cannot be moved.', 'Bu cüzdan bu tarayıcıdan silinsin mi? Yedek dosyası olmadan içindeki para taşınamaz.', '要从此浏览器中移除此钱包吗？没有备份文件就无法转移其中的资产。'))) return;
    void save(null);
    setState(null);
  };

  return (
    <>
      <div className="border-b-2 border-ink bg-rose">
        <div className="wrap max-w-[60rem] py-8">
          <h1 className="display text-4xl sm:text-6xl" data-testid="text-safe-title">{t('Your Post-Quantum Wallet on BNB Testnet', 'BNB Testnet’te Post-Quantum Cüzdanın', '你在 BNB 测试网上的后量子钱包')}</h1>
          <p className="mt-3 max-w-[60ch] leading-relaxed">{t('A PQ Safe Wallet spends only with a post-quantum signature, with limits and recovery built in. It holds free test funds; your mainnet money is not protected by it.', 'PQ Safe Wallet yalnızca post-quantum imzayla harcar; limitleri ve kurtarması içindedir. İçinde ücretsiz test fonları durur; ana ağdaki paranı korumaz.', 'PQ Safe Wallet 只能通过后量子签名支出，且内置支出限额和恢复功能。钱包中有免费测试资产；它无法保护你在主网上的资产。')}</p>
          <Link href="/check" className="link mt-2 inline-flex min-h-11 items-center gap-1 font-bold" data-testid="link-wallet-check">
            {t('Scan an existing wallet for quantum risk', 'Mevcut bir cüzdanın kuantum riskini tara', '扫描现有钱包的量子风险')} <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
          <Disclosure className="mt-3" testId="details-protection" title={t('What is and isn’t protected', 'Ne korunuyor, ne korunmuyor', '哪些受到保护，哪些不受保护')} hint={t('Live on BSC Testnet, not on Mainnet yet', 'BSC Testnet’te çalışıyor, ana ağda henüz değil', '已在 BSC 测试网上线，主网尚未上线')}>
            <ProtectionStatus />
          </Disclosure>
        </div>
      </div>

      <div className="wrap max-w-[60rem] py-4">
        <div id="your-wallet" className="scroll-mt-24">
          <Block title={t('Your PQ Safe Wallet', 'PQ Safe Wallet’ın', '你的 PQ Safe Wallet')}>
            <KeysPanel className="mb-6" />
            {error && <p role="alert" className="mb-4 bg-madder p-4 font-semibold text-paper" data-testid="status-safe-error">{error}</p>}
            {busy && <p role="status" className="mb-4 bg-saffron p-4 font-semibold" data-testid="status-safe-busy">{t('Working. Confirm in your wallet if asked, then wait for the chain.', 'İşleniyor. İstenirse cüzdanında onayla, sonra zinciri bekle.', '正在处理。若钱包提示，请在其中确认，然后等待链上处理。')}</p>}
            {hidden ? <p>{t('Unlock your keys to see your wallet.', 'Cüzdanını görmek için anahtarlarının kilidini aç.', '解锁密钥以查看钱包。')}</p>
              : !record ? <CreateSafe busy={busy} onCreate={create} />
                : recovering ? (
                  <div className="space-y-4" data-testid="card-recovery">
                    <p className="max-w-[60ch]">{t(`Your new key ${code(hashOfKey(safeKeys(record.seed).publicKey))} is ready. Back it up, send the public key to your guardian, then come back after the waiting period.`, `Yeni anahtarın ${code(hashOfKey(safeKeys(record.seed).publicKey))} hazır. Yedekle, açık anahtarı vasine gönder, bekleme süresinden sonra geri dön.`, `你的新密钥 ${code(hashOfKey(safeKeys(record.seed).publicKey))} 已准备就绪。请备份，并将公钥发送给你的守护人，然后等待期结束后再返回。`)}</p>
                    <button type="button" className="btn btn-line" onClick={() => void navigator.clipboard.writeText(toBase64(safeKeys(record.seed).publicKey))} data-testid="button-copy-new-key">{t('Copy my new public key', 'Yeni açık anahtarımı kopyala', '复制我的新公钥')}</button>
                    <label className="block font-bold">{t('Lost wallet’s address', 'Kurtarılacak cüzdanın adresi', '待恢复钱包的地址')}<input className="field mono mt-1 !text-sm" placeholder="0x…" value={attach} onChange={(e) => { setAttach(e.target.value); setFound(null); setSure(false); }} data-testid="input-attach" /></label>
                    <div className="flex flex-wrap gap-3">
                      <button type="button" className="btn btn-ink" disabled={busy} onClick={reviewWallet} data-testid="button-attach">{t('Check the recovered wallet', 'Kurtarılan cüzdanı kontrol et', '检查恢复的钱包')}</button>
                      <button type="button" className="btn btn-line" disabled={busy || !isAddress(attach.trim())} onClick={completeRecovery} data-testid="button-complete-recovery">{t('Waiting period over: complete it', 'Süre doldu: tamamla', '等待期已结束：完成恢复')}</button>
                      <button type="button" className="link min-h-11" onClick={forget}>{t('Cancel recovery', 'Kurtarmadan vazgeç', '取消恢复')}</button>
                    </div>
                    {found && (
                      <div className="space-y-3 border-2 border-ink bg-saffron p-4" data-testid="card-confirm-attach">
                        <p className="display text-xl">{t('Is this your original wallet?', 'Bu senin asıl cüzdanın mı?', '这是你的原始钱包吗？')}</p>
                        <dl className="space-y-2">
                          <div><dt className="font-bold">{t('Contract address', 'Sözleşme adresi', '合约地址')}</dt><dd className="mono break-all text-sm" data-testid="text-attach-address">{found.address}</dd></div>
                          <div><dt className="font-bold">{t('Balance on BSC Testnet', 'BSC Testnet bakiyesi', 'BSC 测试网余额')}</dt><dd className="mono" data-testid="text-attach-balance">{formatEther(found.balance)} tBNB</dd></div>
                        </dl>
                        <p className="font-semibold">{t('Warning: anyone can create a wallet that uses your public key. Compare every character of this address with your own record of your original PQ Safe Wallet. Never accept an address someone else sent you: money you put into their wallet may be lost.', 'Uyarı: açık anahtarını kullanan bir cüzdanı herkes oluşturabilir. Bu adresi, asıl PQ Safe Wallet adresine dair kendi kaydınla karakter karakter karşılaştır. Başkasının gönderdiği adresi asla kabul etme: onun cüzdanına koyduğun para kaybolabilir.', '警告：任何人都可以创建一个使用你公钥的钱包。请将此地址的每个字符都与你自己记录的原始 PQ Safe Wallet 地址进行比对。切勿接受他人发给你的地址：存入对方钱包的资产可能会丢失。')}</p>
                        <label className="flex min-h-11 items-start gap-2 font-bold"><input type="checkbox" className="mt-1 size-5 shrink-0" checked={sure} onChange={(e) => setSure(e.target.checked)} data-testid="checkbox-confirm-attach" />{t('I checked: this is exactly my original wallet address.', 'Kontrol ettim: bu tam olarak benim asıl cüzdan adresim.', '我已确认：这与我的原始钱包地址完全一致。')}</label>
                        <div className="flex flex-wrap gap-3">
                          <button type="button" className="btn btn-ink" disabled={busy || !sure} onClick={attachWallet} data-testid="button-confirm-attach">{t('Use this wallet', 'Bu cüzdanı kullan', '使用此钱包')}</button>
                          <button type="button" className="btn btn-line" onClick={() => setFound(null)} data-testid="button-cancel-attach">{t('Not mine', 'Benim değil', '不是我的')}</button>
                        </div>
                      </div>
                    )}
                  </div>
                ) : !record.address ? (
                  <div>
                    <p>{t('Your keys are saved. The contract is not confirmed yet.', 'Anahtarların kayıtlı. Sözleşme henüz onaylanmadı.', '密钥已保存。合约尚未确认。')}</p>
                    <button type="button" className="btn btn-ink mt-3" disabled={busy} onClick={() => deploy(record)} data-testid="button-safe-resume">{record.deployTx ? t('Check the deployment', 'Kurulumu kontrol et', '检查部署情况') : t('Deploy the contract', 'Sözleşmeyi kur', '部署合约')}</button>
                    <button type="button" className="link ml-4 min-h-11" onClick={forget}>{t('Start over', 'Baştan başla', '重新开始')}</button>
                  </div>
                ) : !state ? <p role="status">{t('Reading your wallet from BSC Testnet…', 'Cüzdan BSC Testnet’ten okunuyor…', '正在从 BSC 测试网读取你的钱包…')}</p>
                  : !state.genuine ? <p role="alert" className="bg-madder p-4 font-semibold text-paper">{t('The contract at this address is not the published PQ Safe Wallet. Send nothing to it.', 'Bu adresteki sözleşme yayımlanan PQ Safe Wallet değil. Hiçbir şey gönderme.', '此地址上的合约不是已发布的 PQ Safe Wallet。请勿向其发送任何资产。')}</p>
                    : <Dashboard key={record.address} record={record} state={state} busy={busy} run={run} refresh={refresh} onForget={forget} />}
            {!hidden && !record?.address && <p className="mt-4 text-sm"><a className="link" href={TESTNET.faucet} target="_blank" rel="noopener noreferrer">{t('Get free test BNB', 'Ücretsiz test BNB’si al', '获取免费测试 BNB')}</a></p>}
          </Block>
        </div>

        <div className="mt-6 space-y-3">
          <Disclosure testId="details-quickstart" title={t('Quick start and faucet guide', 'Hızlı başlangıç ve faucet rehberi', '快速入门和水龙头指南')}>
            <QuickStart />
          </Disclosure>
          <Disclosure testId="details-recovery" title={t('Guardian tools and relayer balance', 'Vasi araçları ve aktarıcı bakiyesi', '守护人工具和中继器余额')} hint={t('Help a friend recover, or check the free-gas service.', 'Bir arkadaşının kurtarmasına yardım et ya da ücretsiz gas servisini kontrol et.', '帮助朋友恢复钱包，或检查免 Gas 服务。')}>
            <p className="text-sm">{t('A guardian is someone you trust who can help you get back in after a waiting period. The relayer pays gas for you on testnet.', 'Vasi, bekleme süresinin ardından cüzdanına yeniden erişmene yardım edebilen güvendiğin kişidir. Aktarıcı, testnette gas ücretini senin yerine öder.', '守护人是你信任的人，可以在等待期结束后帮助你重新获得访问权限。中继器会在测试网上替你支付 Gas。')}</p>
            <RelayerBalance />
            <GuardianDesk own={record?.address ? record : null} />
          </Disclosure>
          <ExtensionCard />
        </div>
      </div>
    </>
  );
}
