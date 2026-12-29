// Guard agent: watches a classical address and prepares the sweep into the PQ Safe Wallet. It holds no key
// for that address, so the sweep is signed by the user's own wallet.
import { useCallback, useEffect, useState } from 'react';
import { formatEther, getAddress } from 'ethers';
import { ArrowUpRight, Siren } from 'lucide-react';
import { reader, retryStale, type Studio } from '@/components/studio/shared';
import { useLang } from '@/lib/i18n';
import { TESTNET, confirm } from '@/lib/onchain/account';
import { testnetSigner } from '@/lib/onchain/signer';
import { agentKeyHash, paymentViolation, readSession, relayAgentPayment, signAgentPayment, simulatePayment, type Session, type SessionAgent } from '@/lib/onchain/session';
import { EVM_NETWORKS, httpRpc } from '@/lib/pqa/exposure';
import { submit } from '@/lib/safe-relay';
import { bnb, short, useExplain } from '@/lib/safe-ui';

interface Watch { nonce: number; balance: bigint; mainnet: number | null; at: Date }
const MAINNET = EVM_NETWORKS.find((n) => n.id === 'bsc')!;

export function GuardPanel({ studio, agent, session, reload, onSeen }: { studio: Studio; agent: SessionAgent; session: Session; reload: () => Promise<void>; onSeen: (nonce: number) => void }) {
  const { t } = useLang();
  const explain = useExplain();
  const { record, mode, busy, run } = studio;
  const account = record.address!;
  const watched = agent.watched!;
  const [watch, setWatch] = useState<Watch | null>(null);
  const [simulated, setSimulated] = useState(false);
  const [plan, setPlan] = useState<{ value: bigint; gasLimit: bigint; gasPrice: bigint } | null>(null);
  const [result, setResult] = useState<{ hash?: string; error?: string } | null>(null);

  const check = useCallback(async () => {
    try {
      const [nonce, balance, mainnet] = await Promise.all([
        reader.getTransactionCount(watched), reader.getBalance(watched),
        httpRpc(MAINNET.rpc, 'eth_getTransactionCount', [watched, 'latest']).then((x) => Number(x), () => null),
      ]);
      setWatch({ nonce, balance, mainnet, at: new Date() });
    } catch {
      // The next poll tries again.
    }
  }, [watched]);
  useEffect(() => {
    void check();
    const timer = window.setInterval(() => void check(), 30_000);
    return () => window.clearInterval(timer);
  }, [check]);

  const moved = !!watch && watch.nonce > (agent.baseline ?? 0);
  const alert = moved || simulated;

  // What the sweep would send: the whole testnet balance, less its own gas.
  useEffect(() => {
    if (!alert || !watch) return setPlan(null);
    let current = true;
    void (async () => {
      const gasPrice = (await reader.getFeeData()).gasPrice ?? 1_000_000_000n;
      const gas = await reader.estimateGas({ from: watched, to: account, value: watch.balance > 0n ? 1n : 0n }).catch(() => 30_000n);
      const gasLimit = (gas * 12n) / 10n;
      const value = watch.balance - gasLimit * gasPrice;
      if (current) setPlan({ value: value > 0n ? value : 0n, gasLimit, gasPrice });
    })().catch(() => {});
    return () => { current = false; };
  }, [alert, watch, watched, account]);

  const sweep = () => run(async () => {
    setResult(null);
    const signer = await testnetSigner();
    if (getAddress(await signer.getAddress()) !== watched) return setResult({ error: t(`Switch your wallet to the watched account ${short(watched)}.`, `Cüzdanında izlenen hesaba (${short(watched)}) geç.`, `请将钱包切换到正在监控的账户 ${short(watched)}。`) });
    if (!plan?.value) return setResult({ error: t('Nothing left to sweep after gas.', 'Gas’tan sonra süpürülecek bakiye kalmıyor.', '扣除 Gas 后没有可扫转的余额。') });
    const tx = await signer.sendTransaction({ to: account, value: plan.value, gasLimit: plan.gasLimit, gasPrice: plan.gasPrice });
    await confirm(reader, tx.hash);
    setResult({ hash: tx.hash });
    await check();
    await studio.refresh();
  });

  const evacuate = () => run(async () => {
    setResult(null);
    const keyHash = agentKeyHash(agent.seed);
    try {
      let refused: string | null = null;
      let value = 0n;
      const hash = await retryStale(async () => {
        const fresh = await readSession(reader, account, keyHash);
        const block = await reader.getBlock('latest');
        value = [fresh.perTx, studio.state.limit].reduce((a, b) => (a < b ? a : b));
        const signed = signAgentPayment(account, agent.seed, fresh.nonce, block!.timestamp, agent.targets[0], value);
        // Asked first, so that testing the move cannot earn a strike by accident.
        refused = await simulatePayment(reader, account, signed, studio.state.version);
        if (refused) return null;
        return submit(mode, { account, action: 'agent', target: agent.targets[0], value: value.toString() }, signed, (s) => relayAgentPayment(s, account, signed, studio.state.version));
      });
      if (!hash) {
        setResult({ error: t(`The contract would refuse it (${refused}). Nothing was sent.`, `Sözleşme reddederdi (${refused}). Hiçbir şey gönderilmedi.`, `合约会拒绝此操作（${refused}）。未发送任何内容。`) });
      } else {
        await confirm(reader, hash);
        const violation = await paymentViolation(reader, account, hash, keyHash, { target: agent.targets[0], value });
        setResult(violation ? { error: t(`Not paid: recorded as a strike (${violation}).`, `Ödenmedi: ihlal olarak kaydedildi (${violation}).`, `未付款：已记录一次违规记次（${violation}）。`) } : { hash });
      }
    } catch (e) {
      setResult({ error: explain(e) });
    }
    await reload();
    await studio.refresh();
  });

  return (
    <section className="space-y-3" data-testid="section-guard">
      <h4 className="font-bold">{t('Watching your classical address', 'Klasik adresin izleniyor', '正在监控你的经典地址')}</h4>
      <p className="mono break-all text-sm">{watched}</p>
      <p className="text-sm" data-testid="text-guard-watch">
        {watch
          ? t(`BSC Testnet: ${watch.nonce} sent, ${bnb(watch.balance)}. BNB mainnet: ${watch.mainnet === null ? 'no answer' : `${watch.mainnet} sent`}. ${(watch.mainnet ?? 0) + watch.nonce > 0 ? 'Its public key is exposed.' : 'No exposure seen.'} Checked ${watch.at.toLocaleTimeString()}.`,
            `BSC Testnet: ${watch.nonce} gönderim, ${bnb(watch.balance)}. BNB ana ağ: ${watch.mainnet === null ? 'yanıt yok' : `${watch.mainnet} gönderim`}. ${(watch.mainnet ?? 0) + watch.nonce > 0 ? 'Açık anahtarı görünüyor.' : 'Açığa çıkma görülmedi.'} Kontrol: ${watch.at.toLocaleTimeString()}.`,
            `BSC 测试网：已发送 ${watch.nonce} 笔，余额 ${bnb(watch.balance)}。BNB 主网：${watch.mainnet === null ? '无响应' : `已发送 ${watch.mainnet} 笔`}。${(watch.mainnet ?? 0) + watch.nonce > 0 ? '其公钥已暴露。' : '未发现暴露。'}检查时间：${watch.at.toLocaleTimeString('zh-CN')}。`)
          : t('Checking…', 'Kontrol ediliyor…', '正在检查…')}
      </p>
      <p className="text-sm text-muted-foreground">{t('It checks every 30 seconds while this page is open; there is no background server. It cannot move anything from this address: only that address’s own wallet can.', 'Bu sayfa açıkken 30 saniyede bir kontrol eder; arka planda çalışan bir sunucu yoktur. Bu adresten hiçbir şey taşıyamaz: bunu yalnızca o adresin kendi cüzdanı yapabilir.', '此页面打开期间每 30 秒检查一次；没有后台服务器。它无法从此地址转移任何资金：只有该地址自己的钱包可以做到。')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn btn-line" onClick={() => void check()}>{t('Check now', 'Şimdi kontrol et', '立即检查')}</button>
        <button type="button" className="btn btn-line" onClick={() => setSimulated((s) => !s)} data-testid="button-simulate-alert"><Siren className="size-5" />{simulated ? t('End the simulation', 'Simülasyonu bitir', '结束模拟') : t('Simulate an alert', 'Alarm simülasyonu', '模拟警报')}</button>
      </div>

      {alert && (
        <div role="alert" className="border-2 border-ink bg-saffron p-4" data-testid="card-guard-alert">
          <p className="display text-xl">{moved ? t('Outgoing activity detected', 'Giden işlem tespit edildi', '检测到转出活动') : t('SIMULATION: outgoing activity', 'SİMÜLASYON: giden işlem', '模拟：转出活动')}</p>
          <p className="mt-2 text-sm" data-testid="text-sweep-plan">
            {plan ? t(`Prepared sweep: ${formatEther(plan.value)} tBNB to your PQ Safe Wallet ${short(account)}.`, `Hazır süpürme: ${formatEther(plan.value)} tBNB, PQ Safe Wallet’ına (${short(account)}).`, `已准备好扫转：${formatEther(plan.value)} tBNB，将转入你的 PQ Safe Wallet（${short(account)}）。`) : t('Preparing the sweep…', 'Süpürme hazırlanıyor…', '正在准备扫转…')}
          </p>
          <p className="mt-1 text-sm">{t('Signing sends a real testnet transaction from the watched account. If someone else has its key, they can race you.', 'İmzalarsan izlenen hesaptan gerçek bir testnet işlemi gönderilir. Anahtarı başkasındaysa seninle yarışabilir.', '签名会从受监控账户发送一笔真实的测试网交易。如果其他人持有该账户的密钥，他们可能会与你竞速。')}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="btn btn-ink" disabled={busy || !plan?.value} onClick={sweep} data-testid="button-sweep">{t('Sign the sweep in my wallet', 'Süpürmeyi cüzdanımda imzala', '在我的钱包中签署扫转')}</button>
            {moved && !simulated && <button type="button" className="link min-h-11" onClick={() => onSeen(watch!.nonce)}>{t('That was me', 'O bendim', '那是我本人操作的')}</button>}
          </div>
        </div>
      )}

      {session.active && studio.state.now < session.expiresAt && (
        <div>
          <p className="text-sm">{t(`Emergency rule on chain: the Guard may move money from your PQ Safe Wallet only to ${short(agent.targets[0])}, within its caps.`, `Zincirdeki acil kural: Guard, PQ Safe Wallet’ından yalnızca ${short(agent.targets[0])} adresine ve sınırları içinde para taşıyabilir.`, `链上紧急规则：Guard 只能将 PQ Safe Wallet 中的资金转移到 ${short(agent.targets[0])}，且不得超过其限额。`)}</p>
          <button type="button" className="btn btn-line mt-2" disabled={busy} onClick={evacuate} data-testid="button-evacuate">{t('Test the emergency move (real, one payment)', 'Acil taşımayı dene (gerçek, tek ödeme)', '测试紧急转移（真实交易，单笔付款）')}</button>
        </div>
      )}
      {result?.hash && <a className="link mono inline-flex items-center gap-1 text-sm" href={`${TESTNET.explorer}/tx/${result.hash}`} target="_blank" rel="noopener noreferrer" data-testid="link-guard-tx">{t('Confirmed', 'Onaylandı', '已确认')} {short(result.hash)}<ArrowUpRight className="size-4" /></a>}
      {result?.error && <p role="alert" className="bg-madder p-3 text-sm font-semibold text-paper" data-testid="status-guard-error">{result.error}</p>}
    </section>
  );
}
