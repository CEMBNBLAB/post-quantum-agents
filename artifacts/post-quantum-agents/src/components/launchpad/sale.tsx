// The featured demo sale on BSC testnet: a sealed bid, then reveal, close and refund.
import { useEffect, useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { formatEther, getAddress, isAddress, parseEther, ZeroAddress } from 'ethers';
import { ShieldCheck } from 'lucide-react';
import { Contract } from 'ethers';
import { CapBar, Stepper } from '@/components/launchpad/status';
import { Explorer, TimeLeft } from '@/components/mua-shared';
import { Field } from '@/components/field';
import { launchKeys, VerifyLink, type Signed } from '@/components/launchpad/shared';
import { browserLocale, useLang } from '@/lib/i18n';
import { keystore, useKeys } from '@/lib/keys';
import { TESTNET, confirm, testnetProvider } from '@/lib/onchain/account';
import { REVEAL_WINDOW, bidDigest, claimRefund, commitBid, commitmentOf, finalizeLaunch, newSalt, readLaunch, revealBid, signBid } from '@/lib/onchain/launchpad';
import { LAUNCHPAD } from '@/lib/onchain/launchpad-deployment';
import { selectedSigner } from '@/lib/onchain/signer';
import { useWalletConnect } from '@/lib/wallet-connect';

const reader = testnetProvider();
const { address: PAD, featured: ID } = LAUNCHPAD;
const bidName = (bidder: string) => `launch:${PAD}:${ID}:${bidder}`;

export function Sale() {
  const { t, lang } = useLang();
  const { unlock } = useKeys();
  const { address: connected, isPqSafe, openConnectModal } = useWalletConnect();
  // Bids are sent by an EVM wallet; a PQ Safe connection cannot call the contract.
  const bidder = isPqSafe ? null : connected;
  const [form, setForm] = useState({ amount: '0.0005', recipient: '' });
  const [signed, setSigned] = useState<(Signed & { commitment: string; submitted: boolean }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tx, setTx] = useState<string | null>(null);
  const query = useQuery({ queryKey: ['launch', PAD, ID, bidder], queryFn: () => readLaunch(reader, PAD, ID, bidder), refetchInterval: 15_000, placeholderData: keepPreviousData });
  const sale = query.data;
  // The contract checked the vault when the sale was created; these are its members as they stand.
  const vault = useQuery({
    queryKey: ['launch-vault', sale?.treasury], enabled: !!sale,
    queryFn: async () => {
      const c = new Contract(sale!.treasury, ['function threshold() view returns (uint256)', 'function members() view returns (bytes32[])'], reader);
      return `${await c.getFunction('threshold')()}/${(await c.getFunction('members')()).length}`;
    },
  });
  // Nothing of one wallet's bid is left on screen for the next.
  useEffect(() => {
    setSigned(null);
    setTx(null);
    setError(null);
    setForm((f) => ({ ...f, recipient: bidder ?? '' }));
  }, [bidder]);
  const phase = !sale ? null : sale.finalized ? 'done' : sale.now < sale.endTime ? 'open' : sale.now < sale.endTime + REVEAL_WINDOW ? 'reveal' : 'close';

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      const code = (e as Error).message;
      if (code === 'NO_WALLET') openConnectModal();
      setError(code === 'NO_WALLET' ? t('Connect a standard wallet first.', 'Önce standart bir cüzdan bağla.', '请先连接标准钱包。')
        : code === 'OTHER_ACCOUNT' ? t('Your wallet’s active account differs from the one shown. Switch accounts and retry.', 'Cüzdanındaki etkin hesap burada gösterilenden farklı. Hesap değiştirip yeniden dene.', '钱包当前账户与此处显示的账户不同。请切换账户后重试。')
        : t('That did not go through. Check your wallet, its tBNB balance and the network, then try again.', 'İşlem tamamlanmadı. Cüzdanını, tBNB bakiyeni ve ağı kontrol edip yeniden dene.', '交易未能完成。请检查钱包、tBNB 余额和网络，然后重试。'));
    } finally {
      setBusy(false);
    }
  };

  const transact = async (hash: string) => {
    setTx(hash);
    await confirm(reader, hash);
    await query.refetch();
  };

  /** With `submit` false nothing is sent and no wallet is needed: the signature can still be checked. */
  const commit = (submit: boolean) => (e?: FormEvent) => {
    e?.preventDefault();
    if (!sale) return;
    let amount = 0n;
    try {
      amount = parseEther(form.amount.trim().replace(',', '.'));
    } catch {
      // Handled below.
    }
    if (amount <= 0n || amount > sale.maxPerWallet) return setError(t(`Bid more than zero and at most ${formatEther(sale.maxPerWallet)} tBNB.`, `Sıfırdan büyük, en fazla ${formatEther(sale.maxPerWallet)} tBNB teklif ver.`, `出价须大于零，且不超过 ${formatEther(sale.maxPerWallet)} tBNB。`));
    if (submit && !bidder) return openConnectModal();
    if (submit && !isAddress(form.recipient.trim())) return setError(t('Enter the address refunds should go to.', 'İadelerin gideceği adresi gir.', '输入接收退款的地址。'));
    void run(async () => {
      if (!(await unlock())) return;
      const signer = submit ? await selectedSigner() : null;
      const from = signer ? await signer.getAddress() : ZeroAddress;
      const recipient = submit ? getAddress(form.recipient.trim()) : ZeroAddress;
      const keys = await launchKeys();
      const salt = newSalt();
      const commitment = commitmentOf(PAD, ID, from, amount, salt);
      const digest = bidDigest(PAD, ID, from, commitment, recipient);
      const { signature, proof } = signBid(keys.secretKey, keys.publicKey, digest, recipient);
      setSigned({ publicKey: keys.publicKey, digest, signature, commitment, submitted: false });
      if (!signer) return;
      // The amount and salt are saved, encrypted, before anything is paid: the reveal needs both.
      await keystore.set(bidName(from), JSON.stringify({ amount: amount.toString(), salt }));
      await transact(await commitBid(signer, PAD, ID, commitment, proof, sale.maxPerWallet));
      setSigned((s) => s && { ...s, submitted: true });
    });
  };

  const reveal = () => run(async () => {
    if (!(await unlock())) return;
    const saved = keystore.get(bidName(bidder!));
    if (!saved) return setError(t('This browser does not hold that bid’s salt. Import the backup you made. Without it, the whole deposit can be refunded after the sale closes.', 'Bu teklifin gizli değeri bu tarayıcıda yok. Aldığın yedeği içe aktar. Yoksa satış kapandıktan sonra depozitonun tamamı iade alınabilir.', '此浏览器中没有该笔出价的盐值。请导入你创建的备份。没有备份的话，销售结束后可以退回全部存款。'));
    const { amount, salt } = JSON.parse(saved) as { amount: string; salt: string };
    await transact(await revealBid(await selectedSigner(), PAD, ID, BigInt(amount), salt));
  });

  const date = (s: number) => new Date(s * 1000).toLocaleString(browserLocale(lang));
  // While another wallet's answer is still on screen, it is not this wallet's bid.
  const mine = bidder && !query.isPlaceholderData ? sale?.bid : null;

  return (
    <div className="border-2 border-ink bg-card" data-testid="card-featured-launch">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-ink bg-rose p-5">
        <h3 className="display text-2xl">{t('Demo Token (DEMO): a test sale', 'Demo Token (DEMO): deneme satışı', '演示代币（DEMO）：测试销售')}</h3>
        <span className="mono border-2 border-ink px-2 py-1 text-xs font-bold">BSC Testnet</span>
      </div>
      <div className="space-y-5 p-5">
        <p className="text-sm">{t('A demonstration with test money. No token is issued, and the demo treasury’s keys are held by this project.', 'Test parasıyla bir gösterim. Token dağıtılmaz; demo hazinenin anahtarları bu projededir.', '使用测试资金进行演示。不会发行代币，演示金库的密钥由本项目持有。')}</p>
        {!sale ? (
          <p role="status">{query.isError ? t('BSC Testnet did not answer. Retrying…', 'BSC Testnet yanıt vermedi. Yeniden deneniyor…', 'BSC 测试网 未响应。正在重试…') : t('Reading the sale from BSC testnet…', 'Satış BSC testnetinden okunuyor…', '正在从 BSC 测试网读取销售数据…')}</p>
        ) : (
          <div className="space-y-4">
            <Stepper phase={sale.now < sale.startTime ? 'soon' : phase === 'open' ? 'commit' : phase === 'reveal' ? 'reveal' : phase === 'close' ? 'settle' : 'done'} />
            <CapBar soft={sale.softCap} hard={sale.hardCap} raised={sale.revealedTotal} ceiling={BigInt(sale.bidders) * sale.maxPerWallet} />
            <p className="text-sm">{t('Pale: deposits escrowed, the most that could count. Striped: bids revealed so far.', 'Açık renk: yatırılan depozitolar, sayılabilecek en fazla tutar. Çizgili: şu ana kadar açıklanan teklifler.', '浅色：已托管的存款，即最多可能计入的金额。条纹：截至目前已揭示的出价。')}</p>
            <div className="flex flex-wrap items-center gap-3 border-2 border-teal p-3" data-testid="badge-mua">
              <ShieldCheck className="size-6 text-teal" aria-hidden="true" />
              <p className="font-bold">{t(`${vault.data ?? 'M/N'} Mua treasury, required by the contract`, `${vault.data ?? 'M/N'} Mua hazinesi, sözleşme zorunlu kılar`, `${vault.data ?? 'M/N'} Mua 金库，合约要求`)}</p>
              <Explorer path="address" value={sale.treasury} />
            </div>
            <dl className="grid gap-3 sm:grid-cols-4">
              {[
                [t('Same deposit for all', 'Herkes için aynı depozito', '所有人存入相同金额'), `${formatEther(sale.maxPerWallet)} tBNB`],
                [t('Sealed bids', 'Gizli teklif', '密封出价'), String(sale.bidders)],
                [t('Bidding closes', 'Teklif kapanışı', '出价截止'), date(sale.endTime)],
                [t('Reveal until', 'Açıklama için son', '揭示截止'), date(sale.endTime + REVEAL_WINDOW)],
              ].map(([k, v]) => <div key={k}><dt className="text-sm text-muted-foreground">{k}</dt><dd className="mono text-sm font-semibold">{v}</dd></div>)}
            </dl>
          </div>
        )}
        <p className="text-sm">{t('Launchpad contract:', 'Lansman sözleşmesi:', '发射台合约：')} <Explorer path="address" value={PAD} /></p>
        {phase === 'open' && <p className="text-sm"><TimeLeft seconds={sale!.endTime - sale!.now} /></p>}
        {error && <p role="alert" className="bg-madder p-3 font-semibold text-paper" data-testid="status-launch-error">{error}</p>}

        {isPqSafe && <p className="bg-rose p-3 text-sm font-semibold">{t('PQ Safe Wallet cannot call contracts, so it cannot bid. Connect a standard wallet.', 'PQ Safe Wallet sözleşme çağıramaz, teklif veremez. Standart bir cüzdan bağla.', 'PQ Safe Wallet 无法调用合约，因此不能出价。请连接标准钱包。')}</p>}
        {!bidder && <button type="button" className="btn btn-line" onClick={openConnectModal} data-testid="button-launch-connect">{t('Connect wallet (to bid or claim)', 'Cüzdan bağla (teklif ya da iade için)', '连接钱包（用于出价或领取退款）')}</button>}

        {mine ? (
          <div className="border-2 border-ink p-4" data-testid="card-my-bid">
            <p className="font-bold">{t('Your sealed bid is on chain.', 'Gizli teklifin zincirde.', '你的密封出价已上链。')}</p>
            <p className="mono break-all text-xs">{mine.commitment}</p>
            <p className="mt-2 text-sm">{t('Refunds go to', 'İadeler şuraya gider:', '退款接收地址')} <span className="mono break-all">{mine.recipient}</span></p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {phase === 'open' && <p className="text-sm">{t(`Come back after ${date(sale!.endTime)} to reveal it, within 3 days. Back up your keys below.`, `Açıklamak için ${date(sale!.endTime)} sonrasında, 3 gün içinde geri gel. Aşağıdan anahtar yedeğini al.`, `请在 ${date(sale!.endTime)} 之后回来揭示，并在 3 天内完成。请在下方备份密钥。`)}</p>}
              {phase === 'reveal' && (mine.amount === 0n ? <button type="button" className="btn btn-ink" disabled={busy} onClick={reveal}>{t('Reveal my bid', 'Teklifimi açıkla', '揭示我的出价')}</button> : <p>{t('Revealed.', 'Açıklandı.', '已揭示。')} <span className="mono">{formatEther(mine.amount)} tBNB</span></p>)}
              {phase === 'close' && <button type="button" className="btn btn-ink" disabled={busy} onClick={() => run(async () => transact(await finalizeLaunch(await selectedSigner(), PAD, ID)))}>{t('Close the sale', 'Satışı kapat', '结束销售')}</button>}
              {phase === 'done' && (mine.refunded ? <p>{t('Refunded.', 'İade edildi.', '已退款。')}</p> : <button type="button" className="btn btn-ink" disabled={busy} onClick={() => run(async () => transact(await claimRefund(await selectedSigner(), PAD, ID, bidder!)))}>{t('Claim refund', 'İadeyi al', '领取退款')}</button>)}
            </div>
          </div>
        ) : phase === 'open' ? (
          <form onSubmit={commit(true)} noValidate className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
              <Field id="s-amount" label={t('Your bid (tBNB, sealed)', 'Teklifin (tBNB, gizli)', '你的出价（tBNB，密封）')}><input id="s-amount" className="field mono" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} data-testid="input-launch-amount" /></Field>
              <Field id="s-to" label={t('Refunds go to', 'İadeler şuraya gitsin', '退款接收地址')} hint={t('Signed into your bid and fixed. It can be your PQ Safe Wallet.', 'Teklifine imzayla bağlanır, değişmez. PQ Safe Wallet’ın olabilir.', '此地址通过签名绑定到你的出价，之后无法更改。可以使用你的 PQ Safe Wallet。')}><input id="s-to" className="field mono !text-sm" spellCheck={false} placeholder="0x…" value={form.recipient} onChange={(e) => setForm({ ...form, recipient: e.target.value })} data-testid="input-launch-recipient" /></Field>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" className="btn btn-ink" disabled={busy || !sale} data-testid="button-launch-commit">{busy ? t('Working…', 'İşleniyor…', '处理中…') : t('Sign with ML-DSA-65 and commit', 'ML-DSA-65 ile imzala ve taahhüt et', '使用 ML-DSA-65 签名并提交')}</button>
              <button type="button" className="link min-h-11" disabled={busy || !sale} onClick={() => commit(false)()} data-testid="button-launch-sample">{bidder ? t('Only sign a sample (nothing is sent)', 'Yalnızca örnek imzala (gönderilmez)', '仅签署示例（不会发送任何内容）') : t('No wallet? Sign a sample (nothing is sent)', 'Cüzdan yok mu? Örnek imzala (gönderilmez)', '没有钱包？签署示例（不会发送任何内容）')}</button>
            </div>
          </form>
        ) : null}

        {signed && (
          <div className="border-2 border-ink p-4" data-testid="card-bid-proof">
            <p className="font-bold">{signed.submitted ? t('Committed on BSC testnet.', 'BSC testnetine taahhüt edildi.', '已提交至 BSC 测试网。') : t('Signed in your browser. Not on chain.', 'Tarayıcında imzalandı. Zincirde değil.', '已在浏览器中签名。未上链。')}</p>
            <p className="mt-2 text-sm">{t('Commitment (reveals nothing about the amount):', 'Taahhüt (tutar hakkında bir şey söylemez):', '承诺（不会泄露金额）：')}</p>
            <p className="mono break-all text-xs">{signed.commitment}</p>
            <p className="my-2 text-sm">{t(`ML-DSA-65 signature: ${signed.signature.length} bytes.`, `ML-DSA-65 imzası: ${signed.signature.length} bayt.`, `ML-DSA-65 签名：${signed.signature.length} 字节。`)}</p>
            <VerifyLink signed={signed} />
          </div>
        )}
        {tx && <p className="text-sm">{t('Transaction:', 'İşlem:', '交易：')} <a className="link mono" href={`${TESTNET.explorer}/tx/${tx}`} target="_blank" rel="noopener noreferrer">{tx.slice(0, 10)}…</a></p>}
      </div>
    </div>
  );
}
